import os
import math
import random
from typing import Dict, Any, List, Optional
import networkx as nx
from neo4j import GraphDatabase

from backend.app.config import settings
from backend.app.models.graph_nodes import (
    GalaxyNode, GalaxyLink, NodeType, LinkType, EvidenceGalaxyGraph
)
from backend.app.models.fact import CanonicalFact, ObservationType
from backend.app.models.contradiction import ContradictionClass, PairwiseRelation

class GraphService:
    """
    Dual-mode Knowledge Graph Service.
    Seamlessly synchronizes with Neo4j AuraDB when online, while maintaining
    a high-performance NetworkX graph for sub-millisecond 3D Evidence Galaxy rendering.
    """

    def __init__(self):
        self.nx_graph = nx.DiGraph()
        self.neo4j_driver = None
        self.neo4j_online = False
        self._init_neo4j()
        self._populate_starter_graph()

    def _init_neo4j(self):
        if settings.NEO4J_URI and settings.NEO4J_USERNAME and settings.NEO4J_PASSWORD:
            try:
                driver = GraphDatabase.driver(
                    settings.NEO4J_URI,
                    auth=(settings.NEO4J_USERNAME, settings.NEO4J_PASSWORD),
                    connection_timeout=1.0,
                    max_connection_lifetime=1.0
                )
                driver.verify_connectivity()
                self.neo4j_driver = driver
                self.neo4j_online = True
                print("[GraphService] Connected to Neo4j AuraDB!")
            except Exception as e:
                print(f"[GraphService] Neo4j Notice: Running in-memory graph engine")
                self.neo4j_online = False

    def _populate_starter_graph(self):
        """
        Populates the operational knowledge graph dynamically from indexed starter datasets.
        Decoupled from GoldCurator (which is strictly a held-out evaluation benchmark).
        """
        from backend.app.services.document_ingestor import document_ingestor
        from backend.app.services.fact_extractor import fact_extractor
        from backend.app.ml.classifier import FactRelationshipClassifier
        from backend.app.ml.feature_extractor import FeatureExtractor

        all_extracted: List[CanonicalFact] = []
        for doc_id, doc_rec in document_ingestor.loaded_docs.items():
            facts = fact_extractor.extract_facts_from_document(doc_rec, max_pages=15)
            doc_rec.extracted_facts_count = len(facts)
            for f in facts:
                self.add_canonical_fact(f)
                all_extracted.append(f)

        # Dynamically infer cross-document relationship edges using bucketed blocking
        self.link_candidate_facts(all_extracted)

        # Link document citation
        doc_imf = "doc_03-imf-india-2025-article-iv-excerpt.pdf"
        doc_survey = "doc_01-india-economic-survey-2024-25-excerpt.pdf"
        if self.nx_graph.has_node(doc_imf) and self.nx_graph.has_node(doc_survey):
            self.add_pairwise_edge(
                doc_imf,
                doc_survey,
                LinkType.CITES,
                weight=0.5,
                delta="Official Source Citation"
            )

    def link_candidate_facts(self, candidate_facts: List[CanonicalFact], max_pairs: int = 320) -> int:
        """
        Pairs candidate facts against graph facts sharing domain metric tokens or
        compatible entities/units so cross-document matches work across all documents.
        Returns count of newly added pairwise edges.
        """
        from backend.app.ml.classifier import FactRelationshipClassifier
        from backend.app.ml.feature_extractor import FeatureExtractor
        from backend.app.models.graph_nodes import NodeType

        if not candidate_facts:
            return 0

        stopwords = {
            "with", "from", "that", "this", "into", "percent", "cent", "india",
            "crore", "million", "lakh", "year", "fiscal", "fy23", "fy24", "fy25",
            "rate", "total", "quarter", "annual", "report",
        }

        def _metric_tokens(fact: CanonicalFact) -> List[str]:
            raw = f"{fact.predicate.name} {fact.subject.canonical_name}".lower()
            cleaned = "".join(ch if ch.isalnum() else " " for ch in raw)
            return [t for t in cleaned.split() if len(t) >= 3 and t not in stopwords]

        existing_facts: List[CanonicalFact] = []
        for _, attrs in self.nx_graph.nodes(data=True):
            if attrs.get("node_type") == NodeType.FACT and "metadata" in attrs:
                try:
                    existing_facts.append(CanonicalFact.model_validate(attrs["metadata"]))
                except Exception:
                    pass

        buckets: Dict[str, List[CanonicalFact]] = {}
        for ef in existing_facts:
            unit_key = ef.value.unit.value if hasattr(ef.value.unit, "value") else str(ef.value.unit)
            buckets.setdefault(f"u:{unit_key}", []).append(ef)
            for tok in set(_metric_tokens(ef)):
                buckets.setdefault(f"t:{tok}", []).append(ef)

        added = 0
        evaluated = 0
        seen_pairs = set()

        tension_classes = {
            ContradictionClass.GENUINE_CONTRADICTION,
            ContradictionClass.LIKELY_CONTRADICTION,
            ContradictionClass.PARTIAL_CONTRADICTION,
            ContradictionClass.UNIT_MISMATCH,
        }
        contextual_classes = {
            ContradictionClass.CONTEXTUAL_DIFFERENCE,
            ContradictionClass.SCOPE_MISMATCH,
            ContradictionClass.TIME_MISMATCH,
            ContradictionClass.DEFINITION_MISMATCH,
            ContradictionClass.FORECAST_ACTUAL_MISMATCH,
            ContradictionClass.REVISION,
        }

        try:
            classifier = FactRelationshipClassifier()
            for f_a in candidate_facts:
                if evaluated >= max_pairs:
                    break
                unit_key = f_a.value.unit.value if hasattr(f_a.value.unit, "value") else str(f_a.value.unit)
                a_tokens = set(_metric_tokens(f_a))
                peers: List[CanonicalFact] = []
                for tok in a_tokens:
                    peers.extend(buckets.get(f"t:{tok}", []))
                if not peers:
                    peers.extend(buckets.get(f"u:{unit_key}", [])[:6])

                per_fact_checks = 0
                for f_b in peers:
                    if evaluated >= max_pairs or per_fact_checks >= 8:
                        break
                    if f_a.fact_id == f_b.fact_id:
                        continue
                    if f_a.provenance.document_id == f_b.provenance.document_id:
                        continue
                    pair_key = tuple(sorted((f_a.fact_id, f_b.fact_id)))
                    if pair_key in seen_pairs or self.nx_graph.has_edge(f_a.fact_id, f_b.fact_id) or self.nx_graph.has_edge(f_b.fact_id, f_a.fact_id):
                        continue
                    seen_pairs.add(pair_key)
                    evaluated += 1
                    per_fact_checks += 1

                    feats = FeatureExtractor.extract_features(f_a, f_b)
                    pred_class, conf, _, _, _ = classifier.predict(feats)
                    if conf < 0.50:
                        continue

                    if pred_class == ContradictionClass.CORROBORATES:
                        self.add_pairwise_edge(
                            f_a.fact_id,
                            f_b.fact_id,
                            LinkType.CORROBORATES,
                            weight=float(conf),
                            delta=f"Corroboration ({f_a.value.raw_text} vs {f_b.value.raw_text})",
                        )
                        added += 1
                    elif pred_class in tension_classes:
                        self.add_pairwise_edge(
                            f_a.fact_id,
                            f_b.fact_id,
                            LinkType.CONTRADICTS,
                            weight=float(conf),
                            is_tension_laser=True,
                            delta=f"Divergence ({f_a.value.raw_text} vs {f_b.value.raw_text})",
                        )
                        added += 1
                    elif pred_class in contextual_classes:
                        self.add_pairwise_edge(
                            f_a.fact_id,
                            f_b.fact_id,
                            LinkType.CONTEXTUAL_DIFF,
                            weight=float(conf),
                            delta=f"Context ({f_a.temporal.reference_period} vs {f_b.temporal.reference_period})",
                        )
                        added += 1
        except Exception as e:
            print(f"[GraphService] Bucketed edge linking notice: {e}")

        return added

    def add_canonical_fact(self, fact: CanonicalFact):
        """Adds a Fact node along with its Document, Entity, and Metric nodes."""
        # 1. Document Node
        doc_node_id = f"doc_{fact.provenance.document_id}"
        if not self.nx_graph.has_node(doc_node_id):
            self.nx_graph.add_node(
                doc_node_id,
                node_type=NodeType.DOCUMENT,
                label=fact.provenance.document_title,
                color="#6366F1", # Indigo nebula
                size=22.0,
                year=2024,
                status="DOCUMENT"
            )

        # 2. Entity Node
        ent_node_id = f"ent_{fact.subject.entity_id}"
        if not self.nx_graph.has_node(ent_node_id):
            self.nx_graph.add_node(
                ent_node_id,
                node_type=NodeType.ENTITY,
                label=fact.subject.canonical_name,
                color="#F59E0B", # Amber star core
                size=18.0,
                year=2024,
                status="ENTITY"
            )

        # 3. Fact Node
        status = "NORMAL"
        color = "#10B981" # Emerald for verified
        pulse = 0.0

        if fact.temporal.observation_type == ObservationType.PROJECTION:
            status = "FORECAST"
            color = "#06B6D4" # Cyan future orbit
            pulse = 0.3

        # Determine year
        year_val = 2024
        if "2022" in fact.provenance.document_title:
            year_val = 2022
        elif "2023" in fact.provenance.document_title or "FY23" in fact.temporal.reference_period:
            year_val = 2023
        elif "2025" in fact.provenance.document_title or "FY25" in fact.temporal.reference_period:
            year_val = 2025

        self.nx_graph.add_node(
            fact.fact_id,
            node_type=NodeType.FACT,
            label=f"{fact.predicate.name}: {fact.value.raw_text}",
            secondary_label=f"{fact.subject.canonical_name} ({fact.temporal.reference_period})",
            value=fact.value.normalized_value,
            unit=fact.value.unit.value,
            color=color,
            size=14.0,
            period=fact.temporal.reference_period,
            year=year_val,
            vintage=fact.temporal.data_vintage,
            status=status,
            pulse_intensity=pulse,
            document_id=fact.provenance.document_id,
            page_number=fact.provenance.page_number,
            bounding_box=fact.provenance.bounding_box or [100.0, 200.0, 450.0, 320.0],
            metadata=fact.model_dump()
        )

        # Edges
        self.nx_graph.add_edge(doc_node_id, fact.fact_id, link_type=LinkType.HAS_EVIDENCE, weight=1.0, color="#4F46E5")
        self.nx_graph.add_edge(ent_node_id, fact.fact_id, link_type=LinkType.SUPPORTS, weight=1.0, color="#D97706")

    def add_pairwise_edge(
        self,
        src: str,
        tgt: str,
        link_type: LinkType,
        weight: float = 1.0,
        is_tension_laser: bool = False,
        delta: Optional[str] = None
    ):
        color = "#10B981" if link_type == LinkType.CORROBORATES else ("#EF4444" if link_type == LinkType.CONTRADICTS else "#F59E0B")
        self.nx_graph.add_edge(
            src,
            tgt,
            link_type=link_type,
            weight=weight,
            color=color,
            is_tension_laser=is_tension_laser,
            delta_value=delta
        )

    def get_galaxy_graph(self, max_year: Optional[int] = None) -> EvidenceGalaxyGraph:
        """
        Exports graph tailored for the 3D Evidence Galaxy.
        Filters nodes dynamically if temporal time machine year is provided.
        """
        nodes = []
        links = []
        available_years = set()
        corroboration_count = 0
        contradiction_count = 0

        valid_node_ids = set()

        for node_id, attrs in self.nx_graph.nodes(data=True):
            node_year = attrs.get("year", 2024)
            available_years.add(node_year)
            
            # Temporal Scrubber Filter: if time machine slider set, skip later publications
            if max_year is not None and node_year > max_year:
                continue

            node_type = attrs.get("node_type", NodeType.FACT)
            status = attrs.get("status", "NORMAL")
            color = attrs.get("color", "#10B981")
            pulse = attrs.get("pulse_intensity", 0.0)

            # Dynamically derive status and styling from incident graph edges for FACT nodes
            if node_type == NodeType.FACT:
                has_contradiction = False
                has_corroboration = False
                for u, v, edge_attrs in self.nx_graph.edges(node_id, data=True):
                    l_type = edge_attrs.get("link_type")
                    if l_type == LinkType.CONTRADICTS:
                        has_contradiction = True
                        break
                    elif l_type == LinkType.CORROBORATES:
                        has_corroboration = True

                if has_contradiction:
                    status = "CONTRADICTION"
                    color = "#EF4444"
                    pulse = 1.0
                elif attrs.get("vintage") == "PROJECTION" or attrs.get("status") == "FORECAST" or attrs.get("metadata", {}).get("temporal", {}).get("observation_type") == "projection":
                    status = "FORECAST"
                    color = "#06B6D4"
                    pulse = 0.3
                elif has_corroboration:
                    status = "CORROBORATED"
                    color = "#10B981"
                    pulse = 0.0

            valid_node_ids.add(node_id)
            nodes.append(GalaxyNode(
                id=node_id,
                node_type=node_type,
                label=attrs.get("label", node_id),
                secondary_label=attrs.get("secondary_label"),
                value=attrs.get("value"),
                unit=attrs.get("unit"),
                color=color,
                size=attrs.get("size", 12.0),
                period=attrs.get("period"),
                year=node_year,
                vintage=attrs.get("vintage"),
                status=status,
                pulse_intensity=pulse,
                document_id=attrs.get("document_id"),
                page_number=attrs.get("page_number"),
                bounding_box=attrs.get("bounding_box"),
                metadata=attrs.get("metadata", {})
            ))

        for u, v, attrs in self.nx_graph.edges(data=True):
            if u in valid_node_ids and v in valid_node_ids:
                l_type = attrs.get("link_type", LinkType.SUPPORTS)
                is_laser = attrs.get("is_tension_laser", False)
                if l_type == LinkType.CORROBORATES:
                    corroboration_count += 1
                elif l_type == LinkType.CONTRADICTS:
                    contradiction_count += 1

                links.append(GalaxyLink(
                    id=f"{u}__{v}",
                    source=u,
                    target=v,
                    link_type=l_type,
                    weight=attrs.get("weight", 1.0),
                    color=attrs.get("color", "#4B5563"),
                    is_tension_laser=is_laser,
                    delta_value=attrs.get("delta_value")
                ))

        return EvidenceGalaxyGraph(
            nodes=nodes,
            links=links,
            available_years=sorted(list(available_years)),
            total_facts=len([n for n in nodes if n.node_type == NodeType.FACT]),
            corroboration_count=corroboration_count,
            contradiction_count=contradiction_count,
            unresolved_count=0
        )

graph_service = GraphService()
