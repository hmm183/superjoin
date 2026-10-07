import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  FileText,
  FlaskConical,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { CanonicalFact, DocumentRecord, ParserDisagreement } from '../types';
import { BENCHMARK_CASES, bboxArrayToHint, type BenchmarkCase } from '../lib/corpusCatalog';
import type { BoundingBoxHint } from './PdfCanvasViewer';

export type WorkspaceTab = 'verify' | 'workbench' | 'graph' | 'lab';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  documents: DocumentRecord[];
  facts: CanonicalFact[];
  disagreements: ParserDisagreement[];
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenProof: (
    docId: string,
    page: number,
    title?: string,
    quote?: string,
    bbox?: BoundingBoxHint | null,
  ) => void;
  onRunBenchmarkCase: (bench: BenchmarkCase) => void;
  onInspectFact: (factId: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  documents,
  facts,
  disagreements,
  onNavigateTab,
  onOpenProof,
  onRunBenchmarkCase,
  onInspectFact,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchStr = (s?: string) => !q || (s || '').toLowerCase().includes(q);

    return {
      cases: BENCHMARK_CASES.filter(
        (c) => matchStr(c.title) || matchStr(c.query) || matchStr(c.expectedRelation),
      ),
      docs: documents
        .filter((d) => matchStr(d.title) || matchStr(d.filename) || matchStr(d.dataset_group))
        .slice(0, 6),
      disagreements: disagreements
        .filter(
          (d) =>
            matchStr(d.cell_or_region) ||
            matchStr(d.disagreement_type) ||
            matchStr(d.parser_a_value) ||
            matchStr(d.parser_b_value) ||
            matchStr(d.document_id),
        )
        .slice(0, 4),
      facts: facts
        .filter(
          (f) =>
            matchStr(f.subject.canonical_name) ||
            matchStr(f.predicate.name) ||
            matchStr(f.value.raw_text) ||
            matchStr(f.provenance.raw_snippet) ||
            matchStr(f.provenance.document_id),
        )
        .slice(0, 6),
    };
  }, [query, documents, disagreements, facts]);

  if (!open) return null;

  return (
    <div className="cmdk-backdrop" onClick={onClose}>
      <div
        className="cmdk-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Command Palette"
      >
        <div className="cmdk-input-row">
          <Search size={16} style={{ color: 'var(--ink-muted)' }} />
          <input
            type="text"
            autoFocus
            className="cmdk-input"
            placeholder="Jump to filing, extracted claim, OCR clash, benchmark case, or workspace..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
          />
          <button type="button" className="btn-ghost-sm" onClick={onClose} title="Close (Esc)">
            <X size={14} />
          </button>
        </div>

        <div className="cmdk-results">
          <div className="cmdk-section">
            <span className="cmdk-section-label">Workspaces</span>
            <div className="cmdk-quick-row">
              {(
                [
                  { id: 'verify', label: 'Verify & Ask' },
                  { id: 'workbench', label: 'Document Workbench' },
                  { id: 'graph', label: 'Evidence Graph' },
                  { id: 'lab', label: 'Model Lab & Worker' },
                ] as const
              ).map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  className="cmdk-pill"
                  onClick={() => {
                    onNavigateTab(ws.id);
                    onClose();
                  }}
                >
                  <Compass size={12} />
                  <span>{ws.label}</span>
                </button>
              ))}
            </div>
          </div>

          {filtered.cases.length > 0 && (
            <div className="cmdk-section">
              <span className="cmdk-section-label">Forensic Benchmark Cases</span>
              {filtered.cases.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="cmdk-item"
                  onClick={() => {
                    onRunBenchmarkCase(c);
                    onClose();
                  }}
                >
                  <Sparkles size={14} style={{ color: 'var(--accent-cyan)', flexShrink: 0 }} />
                  <div className="cmdk-item-body">
                    <strong>{c.title}</strong>
                    <span>{c.expectedRelation}</span>
                  </div>
                  <span className="mono-badge">{c.tag}</span>
                </button>
              ))}
            </div>
          )}

          {filtered.disagreements.length > 0 && (
            <div className="cmdk-section">
              <span className="cmdk-section-label">Parser & OCR Collisions</span>
              {filtered.disagreements.map((d) => (
                <button
                  key={d.conflict_id}
                  type="button"
                  className="cmdk-item"
                  onClick={() => {
                    onOpenProof(
                      d.document_id,
                      d.page_number,
                      d.document_id,
                      `${d.cell_or_region}: ${d.parser_a_value} vs ${d.parser_b_value}`,
                      bboxArrayToHint(d.parser_a_bbox || d.parser_b_bbox),
                    );
                    onClose();
                  }}
                >
                  <AlertTriangle size={14} style={{ color: 'var(--accent-amber)', flexShrink: 0 }} />
                  <div className="cmdk-item-body">
                    <strong>
                      {d.cell_or_region} ({d.disagreement_type})
                    </strong>
                    <span>
                      {d.parser_a_value} vs {d.parser_b_value}
                    </span>
                  </div>
                  <span className="mono-badge">P.{d.page_number}</span>
                </button>
              ))}
            </div>
          )}

          {filtered.docs.length > 0 && (
            <div className="cmdk-section">
              <span className="cmdk-section-label">Corpus Documents</span>
              {filtered.docs.map((doc) => (
                <button
                  key={doc.document_id}
                  type="button"
                  className="cmdk-item"
                  onClick={() => {
                    onOpenProof(doc.document_id, 1, doc.title || doc.filename);
                    onClose();
                  }}
                >
                  <FileText size={14} style={{ color: 'var(--accent-emerald)', flexShrink: 0 }} />
                  <div className="cmdk-item-body">
                    <strong>{doc.title || doc.filename}</strong>
                    <span>
                      {doc.dataset_group} · {doc.total_pages} pages · {doc.extracted_facts_count}{' '}
                      facts
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {filtered.facts.length > 0 && (
            <div className="cmdk-section">
              <span className="cmdk-section-label">Extracted Canonical Claims</span>
              {filtered.facts.map((f) => (
                <button
                  key={f.fact_id}
                  type="button"
                  className="cmdk-item"
                  onClick={() => {
                    onInspectFact(f.fact_id);
                    onClose();
                  }}
                >
                  <FlaskConical size={14} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                  <div className="cmdk-item-body">
                    <strong>
                      {f.subject.canonical_name} · {f.predicate.name} = {f.value.raw_text}
                    </strong>
                    <span>
                      {f.provenance.document_id} · Page {f.provenance.page_number}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
