import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Clock,
  ExternalLink,
  GitCompareArrows,
  Loader2,
  Maximize2,
  Play,
  Square,
} from 'lucide-react';
import type {
  CanonicalFact,
  EvidenceGalaxyGraph,
  GalaxyLink,
  GalaxyNode,
  PairwiseRelation,
} from '../types';
import { bboxArrayToHint } from '../lib/corpusCatalog';
import type { BoundingBoxHint } from './PdfCanvasViewer';

interface EvidenceGraphViewProps {
  graphData: EvidenceGalaxyGraph;
  facts: CanonicalFact[];
  selectedDocIds: string[];
  selectedYear: number | null;
  onYearChange: (year: number | null) => void;
  factAId: string;
  factBId: string;
  onSelectPair: (factAId: string, factBId: string) => void;
  onOpenProof: (
    docId: string,
    page: number,
    title?: string,
    quote?: string,
    bbox?: BoundingBoxHint | null,
  ) => void;
}

export const EvidenceGraphView: React.FC<EvidenceGraphViewProps> = ({
  graphData,
  facts,
  selectedDocIds,
  selectedYear,
  onYearChange,
  factAId,
  factBId,
  onSelectPair,
  onOpenProof,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitGraphRef = useRef<() => void>(() => {});
  const onSelectPairRef = useRef(onSelectPair);

  useEffect(() => {
    onSelectPairRef.current = onSelectPair;
  }, [onSelectPair]);

  const [statusFilter, setStatusFilter] = useState<'all' | 'contradictions' | 'corroborated'>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<GalaxyNode | null>(null);
  const [isPlayingTimeline, setIsPlayingTimeline] = useState(false);

  const [comparison, setComparison] = useState<PairwiseRelation | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const scopedBaseGraph = useMemo(() => {
    if (selectedDocIds.length === 0) return graphData;

    const selectedSet = new Set(selectedDocIds);
    const primaryNodeIds = new Set<string>();
    graphData.nodes.forEach((n) => {
      const isSelectedDoc =
        n.node_type === 'DOCUMENT' && selectedDocIds.some((id) => n.id === `doc_${id}`);
      const belongsToSelectedDoc = Boolean(n.document_id && selectedSet.has(n.document_id));
      if (isSelectedDoc || belongsToSelectedDoc) {
        primaryNodeIds.add(n.id);
      }
    });

    // Keep all edges attached to the selected document(s), including cross-document
    // contradiction/corroboration links so contradictions on 1 selected PDF still appear cleanly!
    const keptLinks = graphData.links.filter((l) => {
      const s = typeof l.source === 'string' ? l.source : l.source?.id;
      const t = typeof l.target === 'string' ? l.target : l.target?.id;
      return Boolean(s && t && (primaryNodeIds.has(s) || primaryNodeIds.has(t)));
    });

    const keptNodeIds = new Set(primaryNodeIds);
    keptLinks.forEach((l) => {
      keptNodeIds.add(typeof l.source === 'string' ? l.source : l.source.id);
      keptNodeIds.add(typeof l.target === 'string' ? l.target : l.target.id);
    });

    const keptNodes = graphData.nodes.filter((n) => keptNodeIds.has(n.id));
    const safeLinks = keptLinks.filter((l) => {
      const s = typeof l.source === 'string' ? l.source : l.source?.id;
      const t = typeof l.target === 'string' ? l.target : l.target?.id;
      return Boolean(s && t && keptNodeIds.has(s) && keptNodeIds.has(t));
    });

    const factCount = keptNodes.filter((n) => n.node_type === 'FACT').length;
    const corCount = safeLinks.filter((l) => l.link_type.includes('CORROBORAT')).length;
    const conCount = safeLinks.filter(
      (l) => l.is_tension_laser || l.link_type.includes('CONTRADICT'),
    ).length;

    return {
      ...graphData,
      nodes: keptNodes,
      links: safeLinks,
      total_facts: factCount,
      corroboration_count: corCount,
      contradiction_count: conCount,
    };
  }, [graphData, selectedDocIds]);

  const scopedFacts = useMemo(() => {
    if (selectedDocIds.length === 0) return facts;
    const visibleFactIds = new Set(
      scopedBaseGraph.nodes.filter((n) => n.node_type === 'FACT').map((n) => n.id),
    );
    return facts.filter(
      (f) => selectedDocIds.includes(f.provenance.document_id) || visibleFactIds.has(f.fact_id),
    );
  }, [facts, selectedDocIds, scopedBaseGraph.nodes]);

  const factMap = useMemo(() => {
    const map = new Map<string, CanonicalFact>();
    scopedFacts.forEach((f) => map.set(f.fact_id, f));
    return map;
  }, [scopedFacts]);

  // Cross-fact comparison links extracted cleanly for 1-click Forensic Diff
  const detectedPairs = useMemo(() => {
    const factIds = new Set(scopedFacts.map((f) => f.fact_id));
    return scopedBaseGraph.links
      .filter((lnk) => {
        const s = typeof lnk.source === 'string' ? lnk.source : lnk.source?.id;
        const t = typeof lnk.target === 'string' ? lnk.target : lnk.target?.id;
        return s && t && factIds.has(s) && factIds.has(t);
      })
      .map((lnk) => {
        const s = typeof lnk.source === 'string' ? lnk.source : (lnk.source.id as string);
        const t = typeof lnk.target === 'string' ? lnk.target : (lnk.target.id as string);
        const fA = factMap.get(s);
        const fB = factMap.get(t);
        return {
          id: lnk.id,
          sourceId: s,
          targetId: t,
          linkType: lnk.link_type,
          isTension: lnk.is_tension_laser,
          delta: lnk.delta_value,
          title: `${fA?.subject.canonical_name || s} — ${fA?.predicate.name || ''}`,
          pairSummary: `${fA?.value.raw_text || s} vs ${fB?.value.raw_text || t}`,
        };
      });
  }, [scopedBaseGraph.links, scopedFacts, factMap]);

  const filteredGraph = useMemo(() => {
    if (statusFilter === 'all') return scopedBaseGraph;
    const matchLink = (l: GalaxyLink) =>
      statusFilter === 'contradictions'
        ? l.is_tension_laser || l.link_type.includes('CONTRADICT') || l.link_type.includes('MISMATCH')
        : l.link_type.includes('CORROBORAT');

    const matchingLinks = scopedBaseGraph.links.filter(matchLink);
    const activeIds = new Set<string>();
    matchingLinks.forEach((l) => {
      activeIds.add(typeof l.source === 'string' ? l.source : l.source.id);
      activeIds.add(typeof l.target === 'string' ? l.target : l.target.id);
    });
    const keptNodes = scopedBaseGraph.nodes.filter(
      (n) =>
        activeIds.has(n.id) ||
        (statusFilter === 'contradictions' ? n.status === 'CONTRADICTION' : n.status === 'CORROBORATED'),
    );
    const keptNodeIds = new Set(keptNodes.map((n) => n.id));
    // Strictly close links against keptNodes so D3 forceLink never throws on missing node IDs!
    const safeLinks = matchingLinks.filter((l) => {
      const s = typeof l.source === 'string' ? l.source : l.source.id;
      const t = typeof l.target === 'string' ? l.target : l.target.id;
      return keptNodeIds.has(s) && keptNodeIds.has(t);
    });
    return {
      ...scopedBaseGraph,
      nodes: keptNodes,
      links: safeLinks,
    };
  }, [scopedBaseGraph, statusFilter]);

  const effectiveFactAId = factMap.has(factAId)
    ? factAId
    : detectedPairs[0]?.sourceId || scopedFacts[0]?.fact_id || '';
  const effectiveFactBId = factMap.has(factBId)
    ? factBId
    : detectedPairs[0]?.targetId || scopedFacts[1]?.fact_id || scopedFacts[0]?.fact_id || '';

  // Auto-compare active pair via API
  useEffect(() => {
    if (!effectiveFactAId || !effectiveFactBId) return;
    let cancelled = false;
    const runCompare = async () => {
      setComparing(true);
      setCompareError(null);
      try {
        const res = await fetch('/api/facts/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fact_a_id: effectiveFactAId, fact_b_id: effectiveFactBId }),
        });
        if (!res.ok) throw new Error(`Comparison HTTP ${res.status}`);
        const data = (await res.json()) as PairwiseRelation;
        if (!cancelled) setComparison(data);
      } catch (err) {
        if (!cancelled) {
          setCompareError(err instanceof Error ? err.message : 'Comparison failed');
        }
      } finally {
        if (!cancelled) setComparing(false);
      }
    };
    void runCompare();
    return () => {
      cancelled = true;
    };
  }, [effectiveFactAId, effectiveFactBId]);

  // Timeline animation loop
  useEffect(() => {
    if (!isPlayingTimeline || graphData.available_years.length === 0) return;
    const years = [...graphData.available_years].sort((a, b) => a - b);
    const id = window.setInterval(() => {
      const nextYear =
        selectedYear === null || selectedYear >= years[years.length - 1]
          ? years[0]
          : selectedYear + 1;
      onYearChange(nextYear);
    }, 2000);
    return () => window.clearInterval(id);
  }, [isPlayingTimeline, selectedYear, graphData.available_years, onYearChange]);

  // Render D3 force-directed graph
  useEffect(() => {
    if (!svgRef.current || !containerRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();
    if (filteredGraph.nodes.length === 0) return;

    const width = containerRef.current.clientWidth || 920;
    const height = containerRef.current.clientHeight || 680;

    const g = svg.append('g');
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.25, 3.6])
      .on('zoom', (event) => {
        g.attr('transform', event.transform);
      });
    svg.call(zoom);

    // Subtle Architectural Paper Grid
    const grid = g.append('g').attr('opacity', 0.45);
    for (let x = -width; x < width * 2; x += 80) {
      grid
        .append('line')
        .attr('x1', x)
        .attr('y1', -height)
        .attr('x2', x)
        .attr('y2', height * 2)
        .attr('stroke', '#E2DDD3')
        .attr('stroke-width', 0.8);
    }
    for (let y = -height; y < height * 2; y += 80) {
      grid
        .append('line')
        .attr('x1', -width)
        .attr('y1', y)
        .attr('x2', width * 2)
        .attr('y2', y)
        .attr('stroke', '#E2DDD3')
        .attr('stroke-width', 0.8);
    }

    const nodes: GalaxyNode[] = filteredGraph.nodes.map((d) => ({ ...d }));
    const nodeIdSet = new Set(nodes.map((n) => n.id));
    const links: GalaxyLink[] = filteredGraph.links
      .map((d) => ({ ...d }))
      .filter((l) => {
        const s = typeof l.source === 'string' ? l.source : (l.source as GalaxyNode)?.id;
        const t = typeof l.target === 'string' ? l.target : (l.target as GalaxyNode)?.id;
        return Boolean(s && t && nodeIdSet.has(s) && nodeIdSet.has(t));
      });

    const simulation = d3
      .forceSimulation<GalaxyNode>(nodes)
      .force(
        'link',
        d3
          .forceLink<GalaxyNode, GalaxyLink>(links)
          .id((d) => d.id)
          .distance(195),
      )
      .force('charge', d3.forceManyBody().strength(-720))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force(
        'x',
        d3
          .forceX<GalaxyNode>((d) => {
            const isCorporate =
              d.id.includes('delhivery') ||
              d.id.includes('dlhv') ||
              (d.label || '').toLowerCase().includes('delhivery');
            return isCorporate ? width * 0.24 : width * 0.76;
          })
          .strength(0.18),
      )
      .force('y', d3.forceY<GalaxyNode>(height / 2).strength(0.16))
      .force(
        'collision',
        d3.forceCollide<GalaxyNode>().radius((d) => (d.size || 10) + 46),
      );

    const factIdSet = new Set(scopedFacts.map((f) => f.fact_id));

    const link = g
      .append('g')
      .selectAll<SVGLineElement, GalaxyLink>('line')
      .data(links)
      .enter()
      .append('line')
      .attr('stroke', (d) => (d.is_tension_laser ? '#F43F5E' : d.color || '#22C55E'))
      .attr('stroke-width', (d) => (d.is_tension_laser ? 2.6 : 1.4))
      .attr('stroke-opacity', (d) => (d.is_tension_laser ? 0.92 : 0.45))
      .attr('stroke-dasharray', (d) => (d.is_tension_laser ? '5,4' : 'none'))
      .style('cursor', 'pointer')
      .on('click', (_, d) => {
        const s = typeof d.source === 'string' ? d.source : (d.source as GalaxyNode).id;
        const t = typeof d.target === 'string' ? d.target : (d.target as GalaxyNode).id;
        if (factIdSet.has(s) && factIdSet.has(t)) {
          onSelectPairRef.current(s, t);
        }
      });

    const node = g
      .append('g')
      .selectAll<SVGGElement, GalaxyNode>('g')
      .data(nodes)
      .enter()
      .append('g')
      .style('cursor', 'pointer')
      .call(
        d3
          .drag<SVGGElement, GalaxyNode>()
          .on('start', (event, d) => {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on('drag', (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on('end', (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            d.fx = null;
            d.fy = null;
          }),
      )
      .on('click', (_, d) => {
        setSelectedNodeId(d.id);
        if (factIdSet.has(d.id)) {
          // Find a neighbor link if any to auto-populate the forensic diff
          const paired = links.find((l) => {
            const s = typeof l.source === 'string' ? l.source : (l.source as GalaxyNode).id;
            const t = typeof l.target === 'string' ? l.target : (l.target as GalaxyNode).id;
            return (s === d.id && factIdSet.has(t)) || (t === d.id && factIdSet.has(s));
          });
          if (paired) {
            const s = typeof paired.source === 'string' ? paired.source : (paired.source as GalaxyNode).id;
            const t = typeof paired.target === 'string' ? paired.target : (paired.target as GalaxyNode).id;
            onSelectPairRef.current(s, t);
          }
        }
      })
      .on('mouseenter', (_, d) => setHoveredNode(d))
      .on('mouseleave', () => setHoveredNode(null));

    node
      .filter((d) => d.id === selectedNodeId || d.id === effectiveFactAId || d.id === effectiveFactBId)
      .append('circle')
      .attr('r', (d) => d.size + 7)
      .attr('fill', 'none')
      .attr('stroke', '#1E40AF')
      .attr('stroke-width', 2)
      .attr('stroke-dasharray', '3,3');

    node
      .filter((d) => d.status === 'CONTRADICTION')
      .append('circle')
      .attr('r', (d) => d.size + 5)
      .attr('fill', 'none')
      .attr('stroke', '#9F1239')
      .attr('stroke-width', 1.6);

    node
      .append('circle')
      .attr('r', (d) => d.size)
      .attr('fill', (d) => d.color)
      .attr('stroke', '#FFFFFF')
      .attr('stroke-width', 1.8);

    node
      .append('text')
      .text((d) => d.label)
      .attr('font-size', (d) => (d.node_type === 'DOCUMENT' ? '11.5px' : '10.5px'))
      .attr('font-family', 'Inter, sans-serif')
      .attr('font-weight', (d) => (d.node_type === 'DOCUMENT' ? '700' : '500'))
      .attr('fill', '#15171A')
      .attr('dy', (d) => d.size + 14)
      .attr('text-anchor', 'middle');

    simulation.on('tick', () => {
      link
        .attr('x1', (d) => (d.source as GalaxyNode).x || 0)
        .attr('y1', (d) => (d.source as GalaxyNode).y || 0)
        .attr('x2', (d) => (d.target as GalaxyNode).x || 0)
        .attr('y2', (d) => (d.target as GalaxyNode).y || 0);
      node.attr('transform', (d) => `translate(${d.x || 0}, ${d.y || 0})`);
    });

    const fitToViewport = (animated = true) => {
      if (nodes.length === 0) return;
      const minX = d3.min(nodes, (d) => d.x) ?? 0;
      const maxX = d3.max(nodes, (d) => d.x) ?? width;
      const minY = d3.min(nodes, (d) => d.y) ?? 0;
      const maxY = d3.max(nodes, (d) => d.y) ?? height;
      const gw = Math.max(120, maxX - minX + 180);
      const gh = Math.max(120, maxY - minY + 180);
      const scale = Math.min(1.05, Math.max(0.35, Math.min((width * 0.9) / gw, (height * 0.88) / gh)));
      const tx = width / 2 - ((minX + maxX) / 2) * scale;
      const ty = height / 2 - ((minY + maxY) / 2) * scale;
      const t = d3.zoomIdentity.translate(tx, ty).scale(scale);
      if (animated) {
        svg.transition().duration(500).call(zoom.transform, t);
      } else {
        svg.call(zoom.transform, t);
      }
    };

    fitGraphRef.current = () => fitToViewport(true);
    for (let i = 0; i < 36; i++) simulation.tick();
    fitToViewport(false);

    return () => {
      simulation.stop();
    };
  }, [filteredGraph, selectedNodeId, effectiveFactAId, effectiveFactBId, scopedFacts]);

  const factA = factMap.get(effectiveFactAId);
  const factB = factMap.get(effectiveFactBId);

  return (
    <div className="graph-workspace">
      {/* Left / Main D3 Constellation Canvas */}
      <div ref={containerRef} className="graph-stage">
        <svg ref={svgRef} className="graph-svg" />

        {filteredGraph.nodes.length === 0 && (
          <div className="graph-empty-overlay">
            <strong>No matching edges for this filter</strong>
            <p className="muted-caption" style={{ margin: 0 }}>
              Switch to All Edges or select additional documents in Ask &amp; Report.
            </p>
            <button
              type="button"
              className="btn-primary-sm"
              onClick={() => setStatusFilter('all')}
            >
              Show All Edges
            </button>
          </div>
        )}

        {/* Top HUD Strip */}
        <div className="graph-hud-top">
          <div className="hud-metrics-pill">
            <span>
              Facts <strong className="mono-num">{scopedBaseGraph.total_facts}</strong>
            </span>
            <span className="sep">|</span>
            <span style={{ color: 'var(--accent-emerald)' }}>
              Corroborated <strong className="mono-num">{scopedBaseGraph.corroboration_count}</strong>
            </span>
            <span className="sep">|</span>
            <span style={{ color: 'var(--accent-rose)' }}>
              Contradictions <strong className="mono-num">{scopedBaseGraph.contradiction_count}</strong>
            </span>
            {selectedDocIds.length > 0 && (
              <>
                <span className="sep">|</span>
                <span style={{ color: 'var(--accent-primary)' }}>
                  Scoped ({selectedDocIds.length} doc{selectedDocIds.length > 1 ? 's' : ''})
                </span>
              </>
            )}
          </div>

          <div className="hud-filter-group">
            {(
              [
                { id: 'all', label: 'All Edges' },
                { id: 'contradictions', label: 'Contradictions' },
                { id: 'corroborated', label: 'Corroborated' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                className={`btn-toggle-sm ${statusFilter === f.id ? 'active' : ''}`}
                onClick={() => setStatusFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
            <button type="button" className="btn-accent-sm" onClick={() => fitGraphRef.current()}>
              <Maximize2 size={12} />
              <span>Fit</span>
            </button>
          </div>
        </div>

        {/* Hover Node Tooltip */}
        {hoveredNode && (
          <div className="graph-hover-card">
            <div className="fact-row-head">
              <span className="mono-badge">{hoveredNode.node_type}</span>
              {hoveredNode.status === 'CONTRADICTION' && (
                <span className="status-pill rose">CLASH</span>
              )}
            </div>
            <strong>{hoveredNode.label}</strong>
            {hoveredNode.secondary_label && (
              <p className="muted-caption">{hoveredNode.secondary_label}</p>
            )}
            <span className="mono-num" style={{ color: 'var(--ink-muted)' }}>
              {hoveredNode.document_id} {hoveredNode.page_number ? `· P.${hoveredNode.page_number}` : ''}
            </span>
          </div>
        )}

        {/* Bottom Timeline Filter Bar */}
        <div className="graph-timeline-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Clock size={13} style={{ color: 'var(--ink-muted)' }} />
            <span className="muted-caption">Timeline</span>
          </div>
          <button
            type="button"
            className={`page-chip ${selectedYear === null ? 'active' : ''}`}
            onClick={() => onYearChange(null)}
          >
            All Years
          </button>
          {graphData.available_years.map((yr) => (
            <button
              key={yr}
              type="button"
              className={`page-chip ${selectedYear === yr ? 'active' : ''}`}
              onClick={() => onYearChange(yr)}
            >
              {yr}
            </button>
          ))}
          <button
            type="button"
            className="btn-ghost-xs"
            onClick={() => setIsPlayingTimeline((v) => !v)}
            title="Step through filing years"
          >
            {isPlayingTimeline ? <Square size={11} /> : <Play size={11} />}
            <span>{isPlayingTimeline ? 'Stop' : 'Play'}</span>
          </button>
        </div>
      </div>

      {/* Right Persistent Forensic Diff Sidebar */}
      <aside className="graph-diff-sidebar">
        <div className="diff-sidebar-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <GitCompareArrows size={16} style={{ color: 'var(--accent-cyan)' }} />
            <h3>Pairwise Forensic Diff</h3>
          </div>
          <span className="muted-caption">
            Click any graph node/edge or select a pair below to inspect causal hypotheses.
          </span>
        </div>

        {/* Detected Cross-Doc Edge Quick-Pick */}
        {detectedPairs.length > 0 && (
          <div className="diff-edges-strip">
            <span className="cmdk-section-label">
              Detected Cross-Document Edges ({detectedPairs.length})
            </span>
            <div className="diff-edges-scroll">
              {detectedPairs.slice(0, 12).map((p) => {
                const isSelected =
                  (p.sourceId === effectiveFactAId && p.targetId === effectiveFactBId) ||
                  (p.sourceId === effectiveFactBId && p.targetId === effectiveFactAId);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`edge-quick-btn ${isSelected ? 'active' : ''}`}
                    onClick={() => onSelectPair(p.sourceId, p.targetId)}
                  >
                    <div className="fact-row-head">
                      <span className={`status-pill ${p.isTension ? 'rose' : 'emerald'}`}>
                        {p.linkType}
                      </span>
                      {p.delta && <span className="mono-num">{p.delta}</span>}
                    </div>
                    <strong>{p.title}</strong>
                    <span className="muted-caption">{p.pairSummary}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Manual Pair Pickers */}
        <div className="manual-pair-pickers">
          <div>
            <label htmlFor="graph-fact-a" className="muted-caption">
              Fact A
            </label>
            <select
              id="graph-fact-a"
              className="select-sm"
              value={effectiveFactAId}
              onChange={(e) => onSelectPair(e.target.value, effectiveFactBId)}
            >
              {scopedFacts.map((f) => (
                <option key={f.fact_id} value={f.fact_id}>
                  {f.subject.canonical_name} — {f.predicate.name} ({f.value.raw_text})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="graph-fact-b" className="muted-caption">
              Fact B
            </label>
            <select
              id="graph-fact-b"
              className="select-sm"
              value={effectiveFactBId}
              onChange={(e) => onSelectPair(effectiveFactAId, e.target.value)}
            >
              {scopedFacts.map((f) => (
                <option key={f.fact_id} value={f.fact_id}>
                  {f.subject.canonical_name} — {f.predicate.name} ({f.value.raw_text})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Comparison Verdict & Proof Links */}
        <div className="diff-report-scroll">
          {scopedFacts.length < 2 ? (
            <div className="empty-rail-note">
              Fewer than two numeric claims are indexed for the selected document scope. Select an additional PDF in Ask &amp; Report to run pairwise cross-checks.
            </div>
          ) : comparing ? (
            <div className="empty-rail-note">
              <Loader2 size={15} className="spin" /> Running feature-space classifier...
            </div>
          ) : compareError ? (
            <div className="error-banner">{compareError}</div>
          ) : comparison ? (
            <div className="inspector-stack">
              <div className="verdict-card">
                <div className="fact-row-head">
                  <span
                    className={`status-pill ${
                      comparison.classification.includes('CONTRADICT') ||
                      comparison.classification.includes('MISMATCH')
                        ? 'rose'
                        : 'emerald'
                    }`}
                  >
                    {comparison.classification}
                  </span>
                  <span className="mono-num">
                    {Math.round(comparison.confidence * 100)}% confidence
                  </span>
                </div>

                {/* Fact A & B Proof Cards */}
                <div className="pair-proof-grid">
                  {factA && (
                    <div className="proof-mini-card">
                      <span className="mono-badge">Source A</span>
                      <strong>{factA.value.raw_text}</strong>
                      <span className="muted-caption">
                        {factA.provenance.document_id} · {factA.temporal.reference_period}
                      </span>
                      <button
                        type="button"
                        className="btn-accent-xs"
                        onClick={() =>
                          onOpenProof(
                            factA.provenance.document_id,
                            factA.provenance.page_number,
                            factA.provenance.document_title,
                            factA.provenance.raw_snippet,
                            bboxArrayToHint(factA.provenance.bounding_box),
                          )
                        }
                      >
                        <span>Open P.{factA.provenance.page_number}</span>
                        <ExternalLink size={11} />
                      </button>
                    </div>
                  )}

                  {factB && (
                    <div className="proof-mini-card">
                      <span className="mono-badge">Source B</span>
                      <strong>{factB.value.raw_text}</strong>
                      <span className="muted-caption">
                        {factB.provenance.document_id} · {factB.temporal.reference_period}
                      </span>
                      <button
                        type="button"
                        className="btn-accent-xs"
                        onClick={() =>
                          onOpenProof(
                            factB.provenance.document_id,
                            factB.provenance.page_number,
                            factB.provenance.document_title,
                            factB.provenance.raw_snippet,
                            bboxArrayToHint(factB.provenance.bounding_box),
                          )
                        }
                      >
                        <span>Open P.{factB.provenance.page_number}</span>
                        <ExternalLink size={11} />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Hypotheses */}
              {comparison.hypotheses.length > 0 && (
                <div className="inspector-section">
                  <span className="cmdk-section-label">Competing Hypotheses</span>
                  {comparison.hypotheses.map((h) => (
                    <div key={h.hypothesis_id} className={`hypo-card ${h.is_primary ? 'primary' : ''}`}>
                      <div className="fact-row-head">
                        <strong>{h.title}</strong>
                        <span className="mono-num">{Math.round(h.probability * 100)}%</span>
                      </div>
                      <p className="muted-caption">{h.description}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Counterfactuals */}
              {comparison.what_would_change_my_mind.length > 0 && (
                <div className="inspector-section">
                  <span className="cmdk-section-label">What Would Change This Verdict</span>
                  {comparison.what_would_change_my_mind.map((c) => (
                    <div key={c.criterion_id} className="counterfactual-card">
                      <span className="mono-badge">{c.status}</span>
                      <p>{c.condition_description}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
};
