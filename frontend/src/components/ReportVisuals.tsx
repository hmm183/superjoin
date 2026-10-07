import React, { useState } from 'react';
import {
  BarChart3,
  ExternalLink,
  GitCompareArrows,
  LineChart,
  PieChart,
} from 'lucide-react';

export interface ReportKpi {
  label: string;
  value: string;
  unit?: string;
  note?: string;
  doc_id?: string;
  page_number?: number;
}

export interface ChartPoint {
  label: string;
  value: number;
  source?: string;
  doc_id?: string;
  page_number?: number;
  period?: string;
  color?: string;
}

export interface ReportChartSpec {
  chart_id: string;
  title: string;
  subtitle?: string;
  recommended_type: 'bar' | 'line' | 'donut' | 'comparison';
  unit?: string;
  points: ChartPoint[];
}

interface ReportVisualsProps {
  kpis: ReportKpi[];
  charts: ReportChartSpec[];
  onOpenCitationDoc?: (docId: string, page: number) => void;
  compact?: boolean;
}

const STUDIO_PALETTE = ['#4F46E5', '#0D9488', '#D97706', '#7C3AED', '#2563EB', '#475569'];

const SingleInteractiveChart: React.FC<{
  chart: ReportChartSpec;
  onOpenCitationDoc?: (docId: string, page: number) => void;
  compact?: boolean;
}> = ({ chart, onOpenCitationDoc, compact = false }) => {
  const [mode, setMode] = useState<'bar' | 'line' | 'donut' | 'comparison'>(
    chart.recommended_type || 'bar',
  );
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points = chart.points || [];
  if (points.length === 0) return null;

  const maxAbs = Math.max(...points.map((p) => Math.abs(p.value)), 1);
  const minVal = Math.min(...points.map((p) => p.value), 0);
  const maxVal = Math.max(...points.map((p) => p.value), 1);
  const span = Math.max(maxVal - minVal, 1);

  return (
    <div className={`chart-sheet ${compact ? 'compact' : ''}`}>
      <div className="chart-sheet-head">
        <div>
          <h4 className="chart-title">{chart.title}</h4>
          {!compact && chart.subtitle && <span className="muted-caption">{chart.subtitle}</span>}
        </div>

        <div className="chart-mode-tabs" role="tablist" aria-label="Chart Type">
          <button
            type="button"
            className={`chart-mode-btn ${mode === 'bar' ? 'active' : ''}`}
            onClick={() => setMode('bar')}
          >
            <BarChart3 size={12} aria-hidden="true" />
            <span>Bar</span>
          </button>
          <button
            type="button"
            className={`chart-mode-btn ${mode === 'line' ? 'active' : ''}`}
            onClick={() => setMode('line')}
          >
            <LineChart size={12} aria-hidden="true" />
            <span>Trend</span>
          </button>
          <button
            type="button"
            className={`chart-mode-btn ${mode === 'donut' ? 'active' : ''}`}
            onClick={() => setMode('donut')}
          >
            <PieChart size={12} aria-hidden="true" />
            <span>Pie</span>
          </button>
          {points.length >= 2 && (
            <button
              type="button"
              className={`chart-mode-btn ${mode === 'comparison' ? 'active' : ''}`}
              onClick={() => setMode('comparison')}
            >
              <GitCompareArrows size={12} aria-hidden="true" />
              <span>Delta</span>
            </button>
          )}
        </div>
      </div>

      {mode === 'bar' && (
        <div className="svg-chart-wrap">
          <svg viewBox="0 0 640 230" className="svg-chart" role="img" aria-label={chart.title}>
            {[0.25, 0.5, 0.75, 1].map((frac) => {
              const y = 185 - frac * 145;
              const tickVal = (maxAbs * frac).toFixed(maxAbs >= 100 ? 0 : 1);
              return (
                <g key={frac}>
                  <line x1={48} y1={y} x2={624} y2={y} stroke="#E4E7EC" strokeDasharray="3,3" />
                  <text
                    x={42}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#667085"
                  >
                    {tickVal}
                  </text>
                </g>
              );
            })}
            <line x1={48} y1={185} x2={624} y2={185} stroke="#CFD5DF" />

            {points.map((pt, idx) => {
              const slotW = (624 - 64) / points.length;
              const barW = Math.min(54, slotW * 0.54);
              const x = 64 + idx * slotW + (slotW - barW) / 2;
              const barH = Math.max(8, (Math.abs(pt.value) / maxAbs) * 140);
              const y = 185 - barH;
              const color = STUDIO_PALETTE[idx % STUDIO_PALETTE.length];
              const isHover = hoveredIdx === idx;
              return (
                <g
                  key={idx}
                  style={{ cursor: pt.doc_id ? 'pointer' : 'default' }}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => {
                    if (pt.doc_id && pt.page_number && onOpenCitationDoc) {
                      onOpenCitationDoc(pt.doc_id, pt.page_number);
                    }
                  }}
                >
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={4}
                    fill={color}
                    opacity={hoveredIdx === null || isHover ? 0.92 : 0.45}
                  />
                  <text
                    x={x + barW / 2}
                    y={y - 6}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#101828"
                  >
                    {pt.value}
                    {chart.unit ? ` ${chart.unit}` : ''}
                  </text>
                  <text x={x + barW / 2} y={204} textAnchor="middle" fontSize="10.5" fill="#475467">
                    {pt.label.length > 16 ? `${pt.label.slice(0, 15)}…` : pt.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {mode === 'line' && (
        <div className="svg-chart-wrap">
          <svg viewBox="0 0 640 230" className="svg-chart" role="img" aria-label={chart.title}>
            <defs>
              <linearGradient
                id={`area-${chart.chart_id}-${compact ? 'c' : 'f'}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor="#4F46E5" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            {[0, 0.33, 0.66, 1].map((frac) => {
              const y = 185 - frac * 140;
              const tickVal = (minVal + span * frac).toFixed(span >= 50 ? 0 : 1);
              return (
                <g key={frac}>
                  <line x1={52} y1={y} x2={616} y2={y} stroke="#E4E7EC" strokeDasharray="3,3" />
                  <text
                    x={44}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#667085"
                  >
                    {tickVal}
                  </text>
                </g>
              );
            })}

            {(() => {
              const coords = points.map((pt, i) => {
                const x =
                  points.length === 1
                    ? 330
                    : 84 + (i * (600 - 84)) / Math.max(1, points.length - 1);
                const y = 185 - ((pt.value - minVal) / span) * 140;
                return { x, y, pt, i };
              });
              const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
              const areaPath =
                coords.length > 1
                  ? `${linePath} L ${coords[coords.length - 1].x} 185 L ${coords[0].x} 185 Z`
                  : '';

              return (
                <>
                  {areaPath && (
                    <path d={areaPath} fill={`url(#area-${chart.chart_id}-${compact ? 'c' : 'f'})`} />
                  )}
                  {coords.length > 1 && (
                    <path d={linePath} fill="none" stroke="#4F46E5" strokeWidth="2.4" />
                  )}
                  {coords.map(({ x, y, pt, i }) => (
                    <g
                      key={i}
                      onMouseEnter={() => setHoveredIdx(i)}
                      onMouseLeave={() => setHoveredIdx(null)}
                    >
                      <circle cx={x} cy={y} r={5} fill="#FFFFFF" stroke="#4F46E5" strokeWidth="2.4" />
                      <text
                        x={x}
                        y={y - 11}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                        fill="#101828"
                      >
                        {pt.value}
                      </text>
                      <text x={x} y={205} textAnchor="middle" fontSize="10.5" fill="#475467">
                        {pt.label.length > 15 ? `${pt.label.slice(0, 14)}…` : pt.label}
                      </text>
                    </g>
                  ))}
                </>
              );
            })()}
          </svg>
        </div>
      )}

      {mode === 'donut' && (
        <div className="donut-layout">
          {(() => {
            const total = Math.max(
              points.reduce((acc, p) => acc + Math.max(0.01, Math.abs(p.value)), 0),
              0.01,
            );
            const r = 64;
            const c = 2 * Math.PI * r;
            let offsetAcc = 0;

            return (
              <>
                <svg viewBox="0 0 180 180" className="donut-svg" role="img" aria-label={chart.title}>
                  <circle cx={90} cy={90} r={r} fill="none" stroke="#EEF0F4" strokeWidth={24} />
                  {points.map((pt, idx) => {
                    const segLen = (Math.max(0.01, Math.abs(pt.value)) / total) * c;
                    const dashArray = `${segLen} ${c - segLen}`;
                    const dashOffset = -offsetAcc;
                    offsetAcc += segLen;
                    const color = STUDIO_PALETTE[idx % STUDIO_PALETTE.length];
                    return (
                      <circle
                        key={idx}
                        cx={90}
                        cy={90}
                        r={r}
                        fill="none"
                        stroke={color}
                        strokeWidth={24}
                        strokeDasharray={dashArray}
                        strokeDashoffset={dashOffset}
                        transform="rotate(-90 90 90)"
                      />
                    );
                  })}
                  <text
                    x={90}
                    y={87}
                    textAnchor="middle"
                    fontSize="16"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#101828"
                  >
                    {points.length}
                  </text>
                  <text x={90} y={104} textAnchor="middle" fontSize="10" fill="#667085">
                    items
                  </text>
                </svg>

                <div className="donut-legend">
                  {points.map((pt, idx) => {
                    const sharePct = (Math.max(0.01, Math.abs(pt.value)) / total) * 100;
                    const color = STUDIO_PALETTE[idx % STUDIO_PALETTE.length];
                    return (
                      <div key={idx} className="donut-legend-row">
                        <span className="legend-dot" style={{ background: color }} />
                        <span className="legend-lbl">{pt.label}</span>
                        <strong className="mono-num">
                          {pt.value} {chart.unit || ''} ({sharePct.toFixed(0)}%)
                        </strong>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {mode === 'comparison' && points.length >= 2 && (
        <div className="delta-bridge-grid">
          {(() => {
            const a = points[0];
            const b = points[1];
            const diff = b.value - a.value;
            const pct = a.value !== 0 ? (diff / Math.abs(a.value)) * 100 : 0;
            return (
              <>
                <div className="delta-card">
                  <span className="muted-caption">{a.source || 'Source A'}</span>
                  <strong className="delta-label">{a.label}</strong>
                  <span className="delta-num">
                    {a.value} {chart.unit || ''}
                  </span>
                </div>
                <div className="delta-mid-arrow">
                  <span className="delta-pill">
                    {diff >= 0 ? `+${diff.toFixed(2)}` : diff.toFixed(2)} {chart.unit || ''}
                  </span>
                  <span className="muted-caption">
                    {pct >= 0 ? `+${pct.toFixed(1)}%` : `${pct.toFixed(1)}%`} variance
                  </span>
                </div>
                <div className="delta-card">
                  <span className="muted-caption">{b.source || 'Source B'}</span>
                  <strong className="delta-label">{b.label}</strong>
                  <span className="delta-num">
                    {b.value} {chart.unit || ''}
                  </span>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {hoveredIdx !== null && points[hoveredIdx] && (
        <div className="chart-hover-footer">
          <span>
            <strong>{points[hoveredIdx].label}</strong>: {points[hoveredIdx].value}{' '}
            {chart.unit || ''}
          </span>
          {points[hoveredIdx].source && (
            <button
              type="button"
              className="link-inline-btn"
              onClick={() => {
                const p = points[hoveredIdx];
                if (p.doc_id && p.page_number && onOpenCitationDoc) {
                  onOpenCitationDoc(p.doc_id, p.page_number);
                }
              }}
            >
              <span>{points[hoveredIdx].source}</span>
              {points[hoveredIdx].doc_id && <ExternalLink size={11} aria-hidden="true" />}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const ReportVisuals: React.FC<ReportVisualsProps> = ({
  kpis,
  charts,
  onOpenCitationDoc,
  compact = false,
}) => {
  if (kpis.length === 0 && charts.length === 0) return null;

  return (
    <div className={`report-visuals-stack ${compact ? 'compact' : ''}`}>
      {!compact && kpis.length > 0 && (
        <div className="kpi-callout-grid">
          {kpis.map((kpi, idx) => (
            <div key={idx} className="kpi-paper-card">
              <span className="kpi-paper-label">{kpi.label}</span>
              <strong className="kpi-paper-value">{kpi.value}</strong>
              <div className="kpi-paper-foot">
                <span className="muted-caption">{kpi.note || kpi.unit || ''}</span>
                {kpi.doc_id && kpi.page_number && onOpenCitationDoc && (
                  <button
                    type="button"
                    className="cite-micro-btn"
                    onClick={() => onOpenCitationDoc(kpi.doc_id!, kpi.page_number!)}
                  >
                    P.{kpi.page_number}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {charts.map((chart, idx) => (
        <SingleInteractiveChart
          key={`${chart.chart_id || idx}:${chart.recommended_type}`}
          chart={chart}
          onOpenCitationDoc={onOpenCitationDoc}
          compact={compact}
        />
      ))}
    </div>
  );
};
