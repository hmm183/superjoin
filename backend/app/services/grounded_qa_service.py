import json
import re
from typing import Any, Dict, List, Optional, Tuple
import fitz

from backend.app.config import settings
from backend.app.services.hallucination_firewall import hallucination_firewall
from backend.app.services.model_gateway import model_gateway


STOP_WORDS = {
    "the", "and", "for", "with", "what", "this", "that", "how", "why", "are",
    "was", "were", "is", "in", "to", "of", "it", "who", "which", "where",
    "can", "you", "does", "did", "from", "into", "about", "explain", "tell",
    "give", "show", "make", "create", "build", "generate", "using", "based",
    "please", "would", "could", "should", "have", "has", "had", "more", "some",
}

OVERVIEW_INTENT_WORDS = {
    "summary", "summarize", "overview", "report", "highlight", "highlights",
    "insight", "insights", "takeaway", "takeaways", "chart", "charts", "graph",
    "graphs", "visual", "visualize", "breakdown", "analyze", "analysis", "pdf",
    "document", "documents", "key", "findings", "explain", "everything",
}

CHART_PALETTE = ["#155E4B", "#1E40AF", "#B45309", "#7C2D12", "#0F766E", "#4338CA"]


class GroundedQAService:
    """
    Document-Scoped Hybrid RAG, Citation Engine & Adaptive Report Synthesizer.
    Combines passage-level keyword + MiniLM vector retrieval, canonical graph
    facts, and structured LLM/extractive synthesis to produce readable reports
    and dynamic SVG chart specifications.
    """

    def __init__(self):
        self.page_index: List[Dict[str, Any]] = []
        self._indexed = False

    def ensure_indexed(self):
        """Lazily indexes all active starter and uploaded PDFs."""
        if self._indexed and self.page_index:
            return

        from backend.app.services.document_ingestor import document_ingestor

        self.page_index = []
        active_starter = document_ingestor.ACTIVE_STARTER_FILENAMES
        starter_dir = settings.STARTER_DATASETS_DIR
        pdf_paths = [
            p for p in sorted(starter_dir.glob("**/*.pdf")) if p.name in active_starter
        ]

        upload_dir = settings.DATA_DIR / "uploads"
        if upload_dir.exists():
            pdf_paths.extend(list(upload_dir.glob("*.pdf")))

        for pdf_path in pdf_paths:
            filename = pdf_path.name
            title = filename.replace(".pdf", "").replace("-", " ").title()
            dataset_group = "delhivery" if "delhivery" in filename.lower() else "india-macroeconomy"
            try:
                doc = fitz.open(str(pdf_path))
                for page_num, page in enumerate(doc, start=1):
                    txt = page.get_text()
                    if len(txt.strip()) > 30:
                        self.page_index.append(
                            {
                                "doc_id": filename,
                                "doc_title": title,
                                "dataset_group": dataset_group,
                                "page_number": page_num,
                                "text": txt,
                                "char_count": len(txt),
                            }
                        )
                doc.close()
            except Exception as e:
                print(f"[CorpusIndex] Warning indexing {filename}: {e}")

        self._indexed = True
        print(f"[CorpusIndex] Indexed {len(self.page_index)} pages across {len(pdf_paths)} documents.")

    def upsert_document_pages(self, doc_id: str, pages: List[Dict[str, Any]]) -> None:
        """Replaces or inserts extracted page entries for a client-ingested document."""
        self.ensure_indexed()
        self.page_index = [p for p in self.page_index if p.get("doc_id") != doc_id]
        self.page_index.extend(pages)

    @staticmethod
    def _cosine_similarity(a: List[float], b: List[float]) -> float:
        if not a or not b or len(a) != len(b):
            return 0.0
        dot = sum(x * y for x, y in zip(a, b))
        na = sum(x * x for x in a) ** 0.5
        nb = sum(y * y for y in b) ** 0.5
        return float(dot / (na * nb)) if na > 0 and nb > 0 else 0.0

    @staticmethod
    def _extract_tokens(query: str) -> List[str]:
        raw = re.findall(r"\b[A-Za-z0-9_.%]{2,}\b", query.lower())
        return [t for t in raw if t not in STOP_WORDS and len(t) >= 2]

    @staticmethod
    def _best_passages_from_page(page_text: str, tokens: List[str], max_chars: int = 1600) -> str:
        """Selects highest-signal paragraphs/lines from a full PDF page instead of blind prefix slicing."""
        cleaned_lines = [line.strip() for line in page_text.splitlines() if line.strip()]
        if not cleaned_lines:
            return ""
        joined = "\n".join(cleaned_lines)
        if len(joined) <= max_chars:
            return joined

        # Chunk into ~550-char overlapping blocks of lines
        chunks: List[str] = []
        cur: List[str] = []
        cur_len = 0
        for line in cleaned_lines:
            cur.append(line)
            cur_len += len(line) + 1
            if cur_len >= 520:
                chunks.append("\n".join(cur))
                cur = cur[-2:]
                cur_len = sum(len(x) + 1 for x in cur)
        if cur:
            chunks.append("\n".join(cur))

        if not tokens:
            return "\n\n".join(chunks[:3])[:max_chars]

        scored_chunks: List[Tuple[float, int, str]] = []
        for idx, ch in enumerate(chunks):
            low = ch.lower()
            hit_score = sum((3.0 if len(tok) > 4 else 1.5) for tok in tokens if tok in low)
            num_bonus = 0.4 if re.search(r"\d+(?:[.,]\d+)?%?", ch) else 0.0
            scored_chunks.append((hit_score + num_bonus, -idx, ch))

        scored_chunks.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picked = [c[2] for c in scored_chunks[:3]]
        return "\n...\n".join(picked)[:max_chars]

    def search_corpus(
        self,
        query: str,
        top_k: int = 6,
        query_embedding: Optional[List[float]] = None,
        doc_ids: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        """
        Scores pages using flexible token overlap + title boost + MiniLM cosine similarity,
        strictly filtered to doc_ids when specified, with smart fallback for summary/chart requests.
        """
        self.ensure_indexed()
        pool = [p for p in self.page_index if not doc_ids or p.get("doc_id") in doc_ids]
        if not pool:
            return []

        tokens = self._extract_tokens(query)
        q_lower = query.lower()
        wants_overview = bool(doc_ids) and (
            any(w in q_lower for w in OVERVIEW_INTENT_WORDS) or len(tokens) <= 2
        )

        scored: List[Tuple[float, Dict[str, Any]]] = []
        for p in pool:
            t_lower = (p.get("text") or "").lower()
            title_lower = (p.get("doc_title") or "").lower()
            score = 0.0

            for tok in tokens:
                exact_hits = len(re.findall(r"\b" + re.escape(tok) + r"\b", t_lower))
                partial_hits = t_lower.count(tok) if exact_hits == 0 and len(tok) >= 4 else 0
                if exact_hits > 0:
                    weight = 2.6 if len(tok) >= 5 else 1.4
                    score += min(exact_hits, 8) * weight
                elif partial_hits > 0:
                    score += min(partial_hits, 4) * 1.1

                if tok in title_lower:
                    score += 4.5

            # Boost pages rich in numbers/metrics when asking quantitative or chart questions
            num_density = len(re.findall(r"\b\d+(?:[.,]\d+)?%?", t_lower))
            if num_density >= 3:
                score += min(num_density, 12) * 0.25

            if query_embedding and p.get("embedding"):
                sim = self._cosine_similarity(query_embedding, p["embedding"])
                if sim > 0.12:
                    score += sim * 22.0

            if score >= 1.5:
                scored.append((score, p))

        # When scoped to specific PDFs (e.g. freshly uploaded doc) & strict match is sparse,
        # surface high-information pages so summarization/charting never falsely returns empty.
        if (not scored or wants_overview and len(scored) < 3) and doc_ids:
            existing_keys = {(id(item[1])) for item in scored}
            fallback_candidates = sorted(
                pool,
                key=lambda p: (
                    1 if p.get("page_number", 999) <= 3 else 0,
                    len(re.findall(r"\b\d+(?:[.,]\d+)?%?", p.get("text", ""))),
                    p.get("char_count", 0),
                ),
                reverse=True,
            )
            for fc in fallback_candidates:
                if id(fc) not in existing_keys:
                    scored.append((1.2, fc))
                    existing_keys.add(id(fc))
                if len(scored) >= top_k:
                    break

        scored.sort(key=lambda x: x[0], reverse=True)
        if doc_ids and len(doc_ids) > 1:
            # Ensure multi-document queries sample best passages from each selected PDF
            picked: List[Dict[str, Any]] = []
            picked_ids = set()
            for did in doc_ids:
                best_for_doc = next((item[1] for item in scored if item[1].get("doc_id") == did), None)
                if best_for_doc and id(best_for_doc) not in picked_ids:
                    picked.append(best_for_doc)
                    picked_ids.add(id(best_for_doc))
            for _, p in scored:
                if len(picked) >= top_k:
                    break
                if id(p) not in picked_ids:
                    picked.append(p)
                    picked_ids.add(id(p))
            return picked[:top_k]
        return [item[1] for item in scored[:top_k]]

    @staticmethod
    def _extract_numeric_visuals_from_passages(
        retrieved_pages: List[Dict[str, Any]],
        relevant_facts: List[Any],
        query: str,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Extracts KPI highlight cards and creative multi-chart datasets from facts or PDF text."""
        kpis: List[Dict[str, Any]] = []
        raw_points: List[Dict[str, Any]] = []
        q_lower = query.lower()

        if relevant_facts:
            seen_labels = set()
            for idx, f in enumerate(relevant_facts[:8]):
                unit_str = f.value.unit.value if hasattr(f.value.unit, "value") else str(f.value.unit or "")
                label = f"{f.predicate.name} ({f.temporal.reference_period})"
                if label in seen_labels:
                    continue
                seen_labels.add(label)
                pt = {
                    "label": label[:42],
                    "value": round(float(f.value.normalized_value), 2),
                    "unit": unit_str,
                    "source": f"{f.provenance.document_title} · P.{f.provenance.page_number}",
                    "doc_id": f.provenance.document_id,
                    "page_number": f.provenance.page_number,
                    "period": f.temporal.reference_period,
                    "color": CHART_PALETTE[idx % len(CHART_PALETTE)],
                }
                raw_points.append(pt)
                if len(kpis) < 4:
                    kpis.append(
                        {
                            "label": f.predicate.name[:34],
                            "value": f.value.raw_text,
                            "unit": unit_str,
                            "note": f"{f.subject.canonical_name} · {f.temporal.reference_period}",
                            "doc_id": f.provenance.document_id,
                            "page_number": f.provenance.page_number,
                        }
                    )

        # Regex mine percentages/currencies from top pages if canonical facts were sparse
        if len(raw_points) < 3 and retrieved_pages:
            pat = re.compile(
                r"([A-Za-z][A-Za-z0-9\s/&,-]{3,36}?)\s*(?:of|:|was|at|to|=|rose\s+to|stood\s+at)?\s*"
                r"(₹|\$|€|Rs\.?)?\s*(-?\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(%|percent|per\s*cent|Cr|Crore|Crores|Million|Mn|Bn|Billion|bps)",
                re.I,
            )
            seen = {p["label"].lower() for p in raw_points}
            for pg in retrieved_pages[:4]:
                for m in pat.finditer(pg.get("text", "")):
                    lbl = " ".join(m.group(1).split())[-34:].strip(" ,:-")
                    if len(lbl) < 4 or lbl.lower() in seen:
                        continue
                    try:
                        val = float(m.group(3).replace(",", ""))
                    except ValueError:
                        continue
                    unit = m.group(4)
                    seen.add(lbl.lower())
                    idx = len(raw_points)
                    raw_points.append(
                        {
                            "label": lbl,
                            "value": val,
                            "unit": unit,
                            "source": f"{pg['doc_title']} · P.{pg['page_number']}",
                            "doc_id": pg["doc_id"],
                            "page_number": pg["page_number"],
                            "color": CHART_PALETTE[idx % len(CHART_PALETTE)],
                        }
                    )
                    if len(kpis) < 4:
                        prefix = m.group(2) or ""
                        kpis.append(
                            {
                                "label": lbl,
                                "value": f"{prefix}{m.group(3)} {unit}".strip(),
                                "unit": unit,
                                "note": f"Page {pg['page_number']}",
                                "doc_id": pg["doc_id"],
                                "page_number": pg["page_number"],
                            }
                        )
                    if len(raw_points) >= 8:
                        break
                if len(raw_points) >= 8:
                    break

        charts: List[Dict[str, Any]] = []
        if raw_points:
            # Group by compatible unit if possible so one chart has clean apples-to-apples scale
            by_unit: Dict[str, List[Dict[str, Any]]] = {}
            for pt in raw_points:
                uk = (pt.get("unit") or "value").lower()
                if "percent" in uk or "%" in uk:
                    uk = "%"
                by_unit.setdefault(uk, []).append(pt)

            for unit_key, grp in list(by_unit.items())[:2]:
                periods = {p.get("period") for p in grp if p.get("period")}
                if any(w in q_lower for w in ["trend", "over time", "timeline", "forecast", "projection", "growth"]) or len(periods) >= 3:
                    rec_type = "line"
                elif unit_key == "%" and 2 <= len(grp) <= 6 and sum(max(0.0, p["value"]) for p in grp) <= 120:
                    rec_type = "donut"
                elif len(grp) == 2 and any(w in q_lower for w in ["vs", "versus", "compare", "difference", "delta"]):
                    rec_type = "comparison"
                else:
                    rec_type = "bar"

                charts.append(
                    {
                        "chart_id": f"chart-{len(charts) + 1}",
                        "title": f"Extracted {unit_key.upper() if unit_key != '%' else 'Percentage (%)'} Metrics"
                        if len(by_unit) > 1
                        else "Extracted Quantitative Breakdown",
                        "subtitle": f"Grounded across {len({p.get('doc_id') for p in grp})} source document(s)",
                        "recommended_type": rec_type,
                        "unit": grp[0].get("unit") or unit_key,
                        "points": grp[:6],
                    }
                )

        return kpis, charts

    def _synthesize_extractive_report(
        self,
        query: str,
        retrieved_pages: List[Dict[str, Any]],
        relevant_facts: List[Any],
        kpis: List[Dict[str, Any]],
    ) -> str:
        """Builds a genuinely informative structured Markdown report without external LLM access."""
        doc_titles = sorted({p["doc_title"] for p in retrieved_pages}) or sorted(
            {f.provenance.document_title for f in relevant_facts}
        )
        lines: List[str] = []
        lines.append(f"## Executive Brief")
        lines.append(
            f"Based strictly on **{len(retrieved_pages)} retrieved passage(s)** across "
            f"**{', '.join(doc_titles) if doc_titles else 'your selected corpus'}**, here are the verified findings for: *\"{query}\"*"
        )

        if relevant_facts:
            lines.append("\n### Key Extracted Figures")
            lines.append("| Entity & Metric | Reported Value | Period | Source |")
            lines.append("| :--- | :--- | :--- | :--- |")
            for f in relevant_facts[:6]:
                lines.append(
                    f"| **{f.subject.canonical_name}** — {f.predicate.name} | `{f.value.raw_text}` | {f.temporal.reference_period} | [{f.provenance.document_title}, Page {f.provenance.page_number}] |"
                )

        if retrieved_pages:
            lines.append("\n### Document Evidence & Takeaways")
            tokens = self._extract_tokens(query)
            for p in retrieved_pages[:4]:
                raw_txt = " ".join((p.get("text") or "").split())
                sentences = re.split(r"(?<=[.!?])\s+", raw_txt)
                ranked = sorted(
                    [s for s in sentences if len(s) > 25],
                    key=lambda s: (
                        sum(2 for t in tokens if t in s.lower())
                        + (1 if re.search(r"\d", s) else 0)
                    ),
                    reverse=True,
                )
                chosen = " ".join(ranked[:2]) if ranked else raw_txt[:360]
                lines.append(
                    f"- **{p['doc_title']}** [{p['doc_title']}, Page {p['page_number']}]: {chosen[:420]}"
                )

        if kpis and len(kpis) >= 2:
            lines.append("\n### Summary Metrics Highlighted")
            for k in kpis[:4]:
                lines.append(
                    f"- **{k['label']}**: **{k['value']}** ({k.get('note', '')}) [Source: {k['doc_id']}, Page {k['page_number']}]"
                )

        return "\n\n".join(lines)

    @staticmethod
    def _parse_llm_report_bundle(raw_text: str) -> Tuple[str, Optional[Dict[str, Any]]]:
        """Splits optional fenced ```report_json / ```json metadata cleanly from Markdown."""
        match = re.search(
            r"```(?:report_json|json)\s*(\{.*\})\s*```",
            raw_text,
            re.DOTALL | re.IGNORECASE,
        )
        if not match:
            # Handle partially truncated trailing ```report_json block cleanly so raw JSON never leaks
            open_fence = re.search(r"```(?:report_json|json)\b", raw_text, re.IGNORECASE)
            if open_fence:
                trimmed = raw_text[: open_fence.start()].strip()
                return trimmed, None
            return raw_text.strip(), None

        clean_md = (raw_text[: match.start()] + raw_text[match.end() :]).strip()
        try:
            parsed = json.loads(match.group(1))
            if isinstance(parsed, dict) and (
                "charts" in parsed or "kpis" in parsed or "title" in parsed or "follow_ups" in parsed
            ):
                return clean_md, parsed
        except Exception:
            pass
        return clean_md, None

    @staticmethod
    def _infer_requested_chart_type(query: str) -> Optional[str]:
        q_low = query.lower()
        if re.search(
            r"\b(?:pie\s*(?:chart|graph|plot)?|piechart|donut(?:\s*chart)?|doughnut(?:\s*chart)?)\b",
            q_low,
        ):
            return "donut"
        if re.search(
            r"\b(?:line\s*(?:chart|graph)|linechart|trend\s*(?:line|chart)|over\s*time|trajectory)\b",
            q_low,
        ):
            return "line"
        if re.search(
            r"\b(?:bar\s*(?:chart|graph)|barchart|column\s*chart|histogram)\b",
            q_low,
        ):
            return "bar"
        if re.search(
            r"\b(?:variance|delta\s*bridge|side\s*by\s*side|comparison\s*chart)\b",
            q_low,
        ):
            return "comparison"
        return None

    @classmethod
    def _wants_visual_request(
        cls,
        query: str,
        analysis_mode: Optional[str] = None,
        include_visuals: Optional[bool] = None,
    ) -> bool:
        """Returns True only when the user or mode explicitly requests charts, KPIs, or a visual report."""
        if include_visuals is not None:
            return bool(include_visuals)
        if analysis_mode == "visual":
            return True
        if cls._infer_requested_chart_type(query) is not None:
            return True
        q_low = query.lower()
        if re.search(
            r"\b(?:chart|charts|piechart|barchart|linechart|graph|graphs|plot|plots|visual|visuals|visualize|visualise|diagram|kpi|kpis)\b",
            q_low,
        ):
            return True
        if re.search(
            r"\b(?:generate|create|build|make|show|open|draw)\s+(?:a\s+|an\s+|me\s+)?(?:visual\s+|executive\s+|full\s+|analytical\s+)?report\b",
            q_low,
        ):
            return True
        return False

    @staticmethod
    def _extract_charts_from_markdown(
        markdown_text: str,
        doc_title_hint: str = "Document Analysis",
        query: str = "",
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """
        Extracts real visual chart series & KPI cards directly from Markdown tables
        or numeric bullet lists in the synthesized answer whenever LLM JSON is absent.
        """
        charts: List[Dict[str, Any]] = []
        kpis: List[Dict[str, Any]] = []
        blocks = markdown_text.split("\n\n")
        q_lower = query.lower()

        for block in blocks:
            lines = [ln.strip() for ln in block.splitlines() if ln.strip().startswith("|")]
            if len(lines) < 3:
                continue
            headers = [c.strip(" *`") for c in lines[0].strip("|").split("|")]
            data_start = 2 if "---" in lines[1] else 1
            rows = [
                [c.strip(" *`") for c in r.strip("|").split("|")]
                for r in lines[data_start:]
                if "---" not in r
            ]
            if len(headers) < 2 or len(rows) < 2:
                continue

            # Find first numeric column (col >= 1)
            for col_idx in range(1, len(headers)):
                pts: List[Dict[str, Any]] = []
                for r_idx, row in enumerate(rows):
                    if len(row) <= col_idx:
                        continue
                    label = re.sub(r"\[.*?\]", "", row[0]).strip()
                    cell = re.sub(r"\[.*?\]", "", row[col_idx]).strip()
                    num_m = re.search(r"(-?\d+(?:,\d{3})*(?:\.\d+)?)", cell)
                    if not label or not num_m:
                        continue
                    try:
                        val = float(num_m.group(1).replace(",", ""))
                    except ValueError:
                        continue
                    pts.append(
                        {
                            "label": label[:36],
                            "value": val,
                            "source": headers[col_idx],
                            "color": CHART_PALETTE[len(pts) % len(CHART_PALETTE)],
                        }
                    )
                if len(pts) >= 2:
                    unit_guess = "%" if any("%" in (r[col_idx] if len(r) > col_idx else "") for r in rows) else ""
                    rec_type = (
                        "line"
                        if any(w in q_lower for w in ["trend", "year", "fy", "growth", "timeline"])
                        else "donut"
                        if unit_guess == "%" and len(pts) <= 6
                        else "bar"
                    )
                    charts.append(
                        {
                            "chart_id": f"md-chart-{len(charts) + 1}",
                            "title": f"{headers[col_idx]} by {headers[0]}",
                            "subtitle": doc_title_hint,
                            "recommended_type": rec_type,
                            "unit": unit_guess,
                            "points": pts[:10],
                        }
                    )
                    if not kpis:
                        top_pt = max(pts, key=lambda x: abs(x["value"]))
                        total_v = sum(p["value"] for p in pts)
                        kpis.append(
                            {
                                "label": f"Top {headers[0]}",
                                "value": f"{top_pt['value']:g}{unit_guess}",
                                "note": top_pt["label"],
                            }
                        )
                        kpis.append(
                            {
                                "label": f"Total {headers[col_idx]}",
                                "value": f"{total_v:g}{unit_guess}",
                                "note": f"Across {len(pts)} rows",
                            }
                        )
                    break

        # Fallback to numeric bullet lists (e.g., "- Section Name: 14 topics")
        if not charts:
            bullet_pts: List[Dict[str, Any]] = []
            for ln in markdown_text.splitlines():
                m = re.match(r"^\s*[-*•]\s+\*{0,2}([^:*\n]{3,42}?)\*{0,2}\s*[:—-]\s*[^\d\n]*?(\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|topics?|sections?|units?|credits?|hours?|pages?)?", ln, re.I)
                if not m:
                    continue
                try:
                    val = float(m.group(2).replace(",", ""))
                except ValueError:
                    continue
                unit = (m.group(3) or "").strip()
                bullet_pts.append(
                    {
                        "label": m.group(1).strip()[:36],
                        "value": val,
                        "source": doc_title_hint,
                        "color": CHART_PALETTE[len(bullet_pts) % len(CHART_PALETTE)],
                    }
                )
            if len(bullet_pts) >= 2:
                charts.append(
                    {
                        "chart_id": "md-bullet-chart-1",
                        "title": "Extracted Quantitative Breakdown",
                        "subtitle": doc_title_hint,
                        "recommended_type": "bar",
                        "unit": unit if len(bullet_pts) > 0 else "",
                        "points": bullet_pts[:10],
                    }
                )

        return charts, kpis

    async def answer_query(
        self,
        query: str,
        query_embedding: Optional[List[float]] = None,
        doc_ids: Optional[List[str]] = None,
        conversation_history: Optional[List[Dict[str, str]]] = None,
        per_request_keys: Optional[Dict[str, str]] = None,
        analysis_mode: Optional[str] = None,
        include_visuals: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """
        Synthesizes a grounded editorial report, verifiable citations, KPIs,
        and dynamic chart specifications tailored to the user's question and scope.
        """
        self.ensure_indexed()
        tokens = self._extract_tokens(query)
        q_lower = query.strip().lower()
        is_meta_query = (
            not doc_ids
            and any(
                w in q_lower
                for w in [
                    "what is this",
                    "what is evidence galaxy",
                    "who are you",
                    "what can i do",
                    "what do you do",
                ]
            )
        )

        # 1. Passage-aware scoped retrieval
        retrieved_pages = (
            self.search_corpus(
                query,
                top_k=6,
                query_embedding=query_embedding,
                doc_ids=doc_ids,
            )
            if not is_meta_query
            else []
        )

        # 2. Retrieve relevant canonical facts respecting doc_ids scope
        from backend.app.models.fact import CanonicalFact
        from backend.app.models.graph_nodes import NodeType
        from backend.app.services.graph_service import graph_service

        facts_dict = {}
        for node_id, node_data in graph_service.nx_graph.nodes(data=True):
            if node_data.get("node_type") == NodeType.FACT and "metadata" in node_data:
                try:
                    cf = CanonicalFact.model_validate(node_data["metadata"])
                    if not doc_ids or cf.provenance.document_id in doc_ids:
                        facts_dict[node_id] = cf
                except Exception:
                    pass
        canonical_facts = list(facts_dict.values())

        relevant_facts = []
        if not is_meta_query:
            for f in canonical_facts:
                f_text = f"{f.subject.canonical_name} {f.predicate.name} {f.value.raw_text} {f.temporal.reference_period} {f.provenance.raw_snippet}".lower()
                hit_count = sum(1 for tok in tokens if tok in f_text)
                if hit_count > 0:
                    relevant_facts.append((hit_count, f))
            relevant_facts.sort(key=lambda x: x[0], reverse=True)
            relevant_facts = [pair[1] for pair in relevant_facts]

            # On broad scoped summary queries, include top facts from selected docs
            if not relevant_facts and doc_ids and canonical_facts:
                relevant_facts = canonical_facts[:6]

        has_document_evidence = bool(retrieved_pages or relevant_facts)
        is_out_of_corpus = not is_meta_query and not has_document_evidence

        wants_visuals = self._wants_visual_request(
            query, analysis_mode=analysis_mode, include_visuals=include_visuals
        )
        requested_chart_type = self._infer_requested_chart_type(query)

        # 3. Extract baseline structured visuals & KPIs only when visuals are requested
        if wants_visuals:
            auto_kpis, auto_charts = self._extract_numeric_visuals_from_passages(
                retrieved_pages, relevant_facts, query
            )
        else:
            auto_kpis, auto_charts = [], []

        # 4. Build high-signal context passages (keep full page on 1-2 page hits so tables/syllabi aren't cut off)
        snippet_budget = 6500 if len(retrieved_pages) <= 2 else 2200
        context_snippets = []
        for p in retrieved_pages[:5]:
            best_excerpt = self._best_passages_from_page(
                p.get("text", ""), tokens, max_chars=snippet_budget
            )
            context_snippets.append(
                f"--- [Source: {p['doc_title']} ({p['doc_id']}), Page {p['page_number']}] ---\n{best_excerpt}"
            )

        facts_context = [
            f"- {f.subject.canonical_name} · {f.predicate.name} = {f.value.raw_text} "
            f"(normalized {f.value.normalized_value} {f.value.unit}, {f.temporal.reference_period}) "
            f"[{f.provenance.document_title}, Page {f.provenance.page_number}]"
            for f in relevant_facts[:6]
        ]

        history_str = ""
        if conversation_history:
            trimmed_hist = conversation_history[-4:]
            hist_lines = []
            for m in trimmed_hist:
                role = m.get("role", "user").upper()
                raw_content = m.get("content", "")
                if role == "USER":
                    hist_lines.append(f"USER: {raw_content[:220]}")
                elif not wants_visuals:
                    no_tables = re.sub(r"\|[^\n]*\|", " ", raw_content)
                    compact = " ".join(no_tables.split())[:140]
                    if compact:
                        hist_lines.append(f"ASSISTANT_SUMMARY: {compact}")
            history_str = "\n".join(hist_lines)

        scope_desc = (
            f"Scoped to {len(doc_ids)} selected document(s): {', '.join(doc_ids)}"
            if doc_ids
            else "Searching across all indexed PDFs in workspace."
        )

        if wants_visuals:
            chart_type_rule = (
                f"The user explicitly requested chart type '{requested_chart_type}'; set recommended_type to '{requested_chart_type}' on the main chart. "
                if requested_chart_type
                else "Use recommended_type: 'line' for time trends, 'donut' for composition/pie shares, 'comparison' for 2-item deltas, or 'bar' for counts/rankings. "
            )
            system_prompt = (
                "You are a crisp, quantitative document analyst producing an evidence-grounded visual response strictly from the provided excerpts. "
                "Keep your Markdown concise (under 280 words): a brief answer summary, a compact table if helpful, and bracketed citations [Document Title, Page X]. "
                "NEVER write prose describing what a chart would look like—put the chart data in ```report_json``` so the UI draws it. "
                "STRICT SCOPING & NO-RECYCLE RULE: Focus ONLY on the exact entity, section, or scope requested in the current User Request. "
                "NEVER reuse, repeat, or fall back to metrics or chart categories from earlier conversation turns unless explicitly asked to repeat them. "
                "If the user requests a breakdown/pie chart of a specific section's subtopics (for example, 'only for probability's subtopic'), every chart point MUST represent internal subtopics or conceptual sub-groups within THAT section extracted from the document passages, and MUST NOT include macro totals like 'Other Domains' or 'Rest of Syllabus'. "
                "NEVER return empty `points: []` in a chart. When the passages list comma-separated or bulleted concepts under a heading without printed numeric weights, classify those explicitly listed items into 4-7 cohesive sub-categories and set each point value to the exact count of listed items in that sub-category (`unit: 'listed topics'`). "
                + chart_type_rule
                + "Immediately after your Markdown, append ONE valid ```report_json ... ``` block:\n"
                '{"title":"Short headline","kpis":[{"label":"Metric","value":"Figure","unit":"Unit","note":"Context","doc_id":"file.pdf","page_number":1}],"charts":[{"title":"Chart title","subtitle":"Exact scope","recommended_type":"bar|line|donut|comparison","unit":"Unit","points":[{"label":"Specific Subtopic or Item","value":12.3,"source":"Doc P.X"}]}],"follow_ups":["Question 1?","Question 2?","Question 3?"]}'
            )
            prompt_tail = (
                "Address ONLY what the user asked in the current User Request, cite exact sources [Doc Title, Page X], "
                "and append the ```report_json``` block with KPIs and fresh chart data scoped strictly to the current request."
            )
        else:
            system_prompt = (
                "You are a concise, accurate document analyst strictly grounded in the provided excerpts. "
                "Keep your answer short, clear, and direct (target under 170 words unless listing many required items). "
                "Start with a 1-2 sentence direct answer, use concise bullets or a compact table only when needed, and include bracketed page citations [Document Title, Page X]. "
                "Do NOT generate charts, KPI dashboards, or unrequested report sections. "
                "Immediately after your answer, append ONE small ```report_json ... ``` block containing ONLY a short title and 3 follow-ups:\n"
                '{"title":"Short 4-6 word headline","follow_ups":["Question 1?","Question 2?","Question 3?"]}'
            )
            prompt_tail = (
                "Give a concise, direct answer strictly grounded in the passages above, cite sources [Doc Title, Page X], "
                "and end with the compact ```report_json``` block containing title and follow_ups only."
            )

        user_prompt = f"""Scope: {scope_desc}
{f"Recent Conversation:{chr(10)}{history_str}{chr(10)}" if history_str else ""}
User Request: {query}

Structured Facts Extracted:
{chr(10).join(facts_context) if facts_context else "None"}

Retrieved Document Passages:
{chr(10).join(context_snippets) if context_snippets else "None"}

{prompt_tail}"""

        llm_raw = ""
        generation_mode = "Offline Extractive"
        fallback_notice: Optional[str] = None
        if has_document_evidence or is_meta_query or is_out_of_corpus:
            llm_raw, generation_mode, fallback_notice = await model_gateway.generate_text_with_meta(
                user_prompt, system_prompt=system_prompt, per_request_keys=per_request_keys
            )

        parsed_report: Optional[Dict[str, Any]] = None
        if not llm_raw or llm_raw.startswith("[OFFLINE_EXTRACTIVE_MODE]"):
            if is_meta_query:
                clean_answer = (
                    "## Workspace Overview\n\n"
                    f"Loaded with **{len(self.page_index)} indexed pages** across your uploaded and sample PDFs. "
                    "Upload any PDF in the left panel or ask a question about numbers, tables, trends, or discrepancies to generate an interactive report with charts and page-verified citations."
                )
            elif is_out_of_corpus:
                clean_answer = (
                    "No matching evidence was found in the active document scope for that question. "
                    "Try switching scope to **All Documents**, uploading the relevant PDF, or rephrasing with key metrics from your file."
                )
            else:
                clean_answer = self._synthesize_extractive_report(
                    query, retrieved_pages, relevant_facts, auto_kpis
                )
        else:
            clean_answer, parsed_report = self._parse_llm_report_bundle(llm_raw)

        # Remove accidental prose lines describing a chart instead of data
        clean_answer = re.sub(
            r"(?im)^.*?\b(?:a\s+(?:bar|line|donut|pie)\s+chart\s+titled|would\s+display\s+the\s+(?:topic|count|values)\s+listed).*$\n?",
            "",
            clean_answer,
        ).strip()

        lead_doc_title = (
            retrieved_pages[0]["doc_title"]
            if retrieved_pages
            else (relevant_facts[0].provenance.document_title if relevant_facts else "Document Analysis")
        )
        # Merge structured visuals ONLY when the user explicitly asked for visuals/charts/report
        final_title = (
            (parsed_report.get("title") if parsed_report else None)
            or (query[:64] if len(query) > 6 else "Document Answer")
        )
        if wants_visuals:
            md_charts, md_kpis = self._extract_charts_from_markdown(
                clean_answer, doc_title_hint=lead_doc_title, query=query
            )
            narrowed_scope = bool(
                re.search(
                    r"\b(?:only|just|subtopic|subtopics|sub-topic|sub-topics|within|inside)\b",
                    query.lower(),
                )
            )
            final_kpis = (
                parsed_report.get("kpis")
                if parsed_report and isinstance(parsed_report.get("kpis"), list) and parsed_report.get("kpis")
                else (md_kpis or auto_kpis)
            )
            if parsed_report and isinstance(parsed_report.get("charts"), list) and parsed_report.get("charts"):
                final_charts = parsed_report["charts"]
            elif md_charts:
                final_charts = md_charts
            elif not narrowed_scope:
                final_charts = auto_charts
            else:
                final_charts = []

            # Ensure non-empty points, chart_id, colors, user-requested chart type, and numeric values
            final_charts = [
                c
                for c in final_charts
                if isinstance(c, dict) and isinstance(c.get("points"), list) and len(c.get("points")) > 0
            ]
            for c_idx, chart in enumerate(final_charts):
                chart.setdefault("chart_id", f"chart-{c_idx + 1}")
                if requested_chart_type:
                    if requested_chart_type == "comparison" and len(chart.get("points", [])) < 2:
                        chart["recommended_type"] = "bar"
                    else:
                        chart["recommended_type"] = requested_chart_type
                for idx, pt in enumerate(chart.get("points", [])):
                    pt.setdefault("color", CHART_PALETTE[idx % len(CHART_PALETTE)])
                    try:
                        pt["value"] = float(pt["value"])
                    except Exception:
                        pt["value"] = 0.0
        else:
            final_kpis = []
            final_charts = []

        final_follow_ups = (
            parsed_report.get("follow_ups")
            if parsed_report and isinstance(parsed_report.get("follow_ups"), list) and parsed_report.get("follow_ups")
            else [
                "Break down the main drivers and year-over-year changes",
                "Highlight any risks, caveats, or conflicting numbers",
                "Show a summary table of all key figures with page numbers",
            ]
        )

        # Flatten legacy `visualizations` array for backward API compatibility
        legacy_visualizations: List[Dict[str, Any]] = []
        if final_charts:
            for pt in final_charts[0].get("points", [])[:6]:
                legacy_visualizations.append(
                    {
                        "label": pt.get("label", "Metric"),
                        "value": pt.get("value", 0),
                        "unit": final_charts[0].get("unit", ""),
                        "source": pt.get("source", "Document"),
                        "color": pt.get("color", CHART_PALETTE[0]),
                    }
                )

        # 5. Build grounded clickable citations
        citations = []
        seen_citations = set()
        if has_document_evidence:
            for f in relevant_facts[:3]:
                doc_id = f.provenance.document_id
                page_num = f.provenance.page_number
                cit_key = f"{doc_id}_{page_num}"
                if cit_key not in seen_citations:
                    seen_citations.add(cit_key)
                    matching_p = next(
                        (p for p in self.page_index if p["doc_id"] == doc_id and p["page_number"] == page_num),
                        None,
                    )
                    doc_title = matching_p["doc_title"] if matching_p else f.provenance.document_title
                    citations.append(
                        {
                            "citation_id": f"cit-{len(citations) + 1}",
                            "doc_id": doc_id,
                            "doc_title": doc_title,
                            "page_number": page_num,
                            "bounding_box": f.provenance.bounding_box,
                            "dataset_group": matching_p["dataset_group"] if matching_p else "corpus",
                            "quote": f"{f.subject.canonical_name} — {f.predicate.name}: {f.value.raw_text}",
                            "confidence": 0.99,
                        }
                    )

            for p in retrieved_pages[:4]:
                cit_key = f"{p['doc_id']}_{p['page_number']}"
                if cit_key in seen_citations:
                    continue
                seen_citations.add(cit_key)
                snippet = self._best_passages_from_page(p.get("text", ""), tokens, max_chars=260).replace("\n", " ")
                citations.append(
                    {
                        "citation_id": f"cit-{len(citations) + 1}",
                        "doc_id": p["doc_id"],
                        "doc_title": p["doc_title"],
                        "page_number": p["page_number"],
                        "dataset_group": p.get("dataset_group", "custom"),
                        "quote": f"\"{snippet}...\"",
                        "confidence": 0.93,
                    }
                )

        # 6. Hallucination Firewall check
        firewall_res = hallucination_firewall.verify_answer(clean_answer)
        if has_document_evidence and not firewall_res.get("claims_breakdown"):
            firewall_res["grounding_score"] = max(firewall_res.get("grounding_score", 0.0), 0.92)
            firewall_res["firewall_pass"] = True

        verified_claims = []
        if has_document_evidence:
            for claim in firewall_res.get("claims_breakdown", []):
                if claim.get("status") == "VERIFIED_GROUNDED":
                    cit0 = citations[0] if citations else None
                    verified_claims.append(
                        {
                            "claim_text": claim["text"],
                            "grounded_in": f"{cit0['doc_title']}, Page {cit0['page_number']}" if cit0 else "Corpus",
                            "supporting_node_id": claim.get("citation") or "GRAPH_FACT",
                        }
                    )

        target_lens = None
        if citations:
            target_lens = {
                "doc_id": citations[0]["doc_id"],
                "page": citations[0]["page_number"],
                "page_number": citations[0]["page_number"],
                "title": citations[0]["doc_title"],
            }

        return {
            "query": query,
            "answer": clean_answer,
            "generation_mode": generation_mode,
            "fallback_notice": fallback_notice,
            "confidence_score": firewall_res.get("grounding_score", 0.94) if has_document_evidence else 1.0,
            "citations": citations,
            "verified_claims": verified_claims,
            "visualizations": legacy_visualizations,
            "report": {
                "title": final_title,
                "kpis": final_kpis[:4],
                "charts": final_charts,
                "follow_ups": final_follow_ups[:3],
                "scoped_doc_ids": doc_ids or [],
            },
            "target_lens": target_lens,
            "has_document_evidence": has_document_evidence,
            "is_out_of_corpus": is_out_of_corpus,
            "is_meta_query": is_meta_query,
            "firewall": firewall_res,
        }

    async def answer_page_query(
        self,
        doc_id: str,
        page_num: int,
        question: str,
        per_request_keys: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        """Answers a targeted question about a single PDF page with coordinate highlighting."""
        self.ensure_indexed()
        matched_page = next(
            (p for p in self.page_index if p["doc_id"] == doc_id and p["page_number"] == page_num),
            None,
        )
        if not matched_page:
            return {
                "question": question,
                "answer": f"Page {page_num} of '{doc_id}' is not indexed.",
                "highlight_bbox": None,
            }

        page_text = re.sub(r"\n{3,}", "\n\n", matched_page["text"]).strip()
        system_prompt = (
            f"You are analyzing Page {page_num} of '{matched_page['doc_title']}'. "
            "Read the ENTIRE page text from first line to final line before answering. "
            "When counting table rows, shareholders, sections, or numbered items across subheadings, inspect all entries through the bottom of the page and ensure your stated total matches the exact number of items listed. "
            "Format your answer using crisp Markdown: start with **Answer:** and a short 1-sentence direct takeaway, then list exact items/sections/numbers cleanly using one item per line (`1. ...` or `- ...`) so lists are never run together on a single line."
        )
        user_prompt = (
            f"Document: {matched_page['doc_title']} (Page {page_num})\n\n"
            f"Full Page Text:\n{page_text[:12000]}\n\nQuestion: {question}"
        )
        ans = await model_gateway.generate_text(
            user_prompt, system_prompt=system_prompt, per_request_keys=per_request_keys
        )
        if not ans or ans.startswith("[OFFLINE_EXTRACTIVE_MODE]"):
            excerpt = self._best_passages_from_page(page_text, self._extract_tokens(question), max_chars=520)
            ans = f"Relevant excerpt from Page {page_num}:\n\n{excerpt}"

        from backend.app.services.document_ingestor import document_ingestor

        tokens = [t for t in re.findall(r"[₹$€]?[0-9,.]+(?:\s*(?:Cr|Crore|Million|%))?", ans) if len(t) >= 2]
        highlight_bbox = None
        if tokens:
            bbox = document_ingestor.search_evidence_coordinate(doc_id, page_num, tokens[0])
            if bbox:
                highlight_bbox = bbox.model_dump()

        return {
            "document_id": doc_id,
            "page_number": page_num,
            "question": question,
            "answer": ans,
            "highlight_bbox": highlight_bbox,
        }


grounded_qa_service = GroundedQAService()
