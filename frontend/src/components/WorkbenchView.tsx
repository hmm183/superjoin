import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  FileText,
  Loader2,
  Network,
  Send,
  Sparkles,
} from 'lucide-react';
import { bboxArrayToHint, STARTER_DOCUMENTS } from '../lib/corpusCatalog';
import type { CanonicalFact, DocumentRecord, ParserDisagreement } from '../types';
import { EditorialMarkdown } from './EditorialMarkdown';
import {
  PdfCanvasViewer,
  type BoundingBoxHint,
  type OcrBlock,
} from './PdfCanvasViewer';

interface WorkbenchViewProps {
  documents: DocumentRecord[];
  selectedDocIds: string[];
  facts: CanonicalFact[];
  disagreements: ParserDisagreement[];
  selectedDocId: string;
  selectedPage: number;
  onSelectDoc: (docId: string, page?: number) => void;
  onSelectPage: (page: number) => void;
  onInspectFactInGraph: (factId: string) => void;
}

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  documents,
  selectedDocIds,
  facts,
  disagreements,
  selectedDocId,
  selectedPage,
  onSelectDoc,
  onSelectPage,
  onInspectFactInGraph,
}) => {
  // Default to Ask Page first, then Collisions, then Facts
  const [inspectorTab, setInspectorTab] = useState<'ask' | 'collisions' | 'facts'>('ask');
  const [activeHighlight, setActiveHighlight] = useState<{
    bbox: BoundingBoxHint;
    label: string;
  } | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<OcrBlock | null>(null);

  const [pageQuestion, setPageQuestion] = useState('');
  const [pageAnswer, setPageAnswer] = useState<string | null>(null);
  const [askingPage, setAskingPage] = useState(false);

  const showMultiDocSidebar = selectedDocIds.length > 1;
  const sidebarDocs = useMemo(
    () => documents.filter((d) => selectedDocIds.includes(d.document_id)),
    [documents, selectedDocIds],
  );

  const activeDocRecord = useMemo(
    () => documents.find((d) => d.document_id === selectedDocId),
    [documents, selectedDocId],
  );
  const activeStarterMeta = useMemo(
    () => STARTER_DOCUMENTS.find((d) => d.id === selectedDocId),
    [selectedDocId],
  );

  const docFacts = useMemo(
    () => facts.filter((f) => f.provenance.document_id === selectedDocId),
    [facts, selectedDocId],
  );

  // Strictly scoped to the currently inspected PDF only
  const docDisagreements = useMemo(
    () => disagreements.filter((d) => d.document_id === selectedDocId),
    [disagreements, selectedDocId],
  );

  const handleAskActivePage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pageQuestion.trim() || askingPage) return;
    setAskingPage(true);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(selectedDocId)}/page/${selectedPage}/ask`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: pageQuestion.trim() }),
        },
      );
      const data = await res.json();
      setPageAnswer(data.answer || 'No grounded passage found.');
      if (data.highlight_bbox) {
        setActiveHighlight({
          bbox: data.highlight_bbox,
          label: pageQuestion.trim(),
        });
      }
    } catch (err) {
      setPageAnswer(err instanceof Error ? err.message : 'Page Q&A failed');
    } finally {
      setAskingPage(false);
    }
  };

  return (
    <div className={`workbench-grid ${showMultiDocSidebar ? '' : 'no-sidebar'}`}>
      {/* Conditional Sidebar: ONLY appears when multiple PDFs are selected in Chat */}
      {showMultiDocSidebar && (
        <aside className="wb-left-pane" aria-label="Selected PDFs">
          <div className="wb-corpus-head">
            <span className="scope-title">Selected PDFs ({sidebarDocs.length})</span>
          </div>
          <div className="wb-doc-list">
            {sidebarDocs.map((doc) => {
              const isSelected = doc.document_id === selectedDocId;
              return (
                <button
                  key={doc.document_id}
                  type="button"
                  className={`wb-doc-item ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    const meta = STARTER_DOCUMENTS.find((s) => s.id === doc.document_id);
                    setActiveHighlight(null);
                    setPageAnswer(null);
                    onSelectDoc(doc.document_id, meta?.targetPages[0] || 1);
                  }}
                >
                  <div className="wb-doc-row-top">
                    <FileText
                      size={14}
                      style={{
                        color: isSelected ? 'var(--accent-primary)' : 'var(--ink-muted)',
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    />
                    <span className="wb-doc-name">{doc.title || doc.filename}</span>
                  </div>
                  <div className="wb-doc-meta">
                    <span className="mono-num">
                      {doc.total_pages}p / {doc.extracted_facts_count} claims
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* CENTER PANE: Client pdf.js Rasterizer Stage */}
      <main className="wb-center-pane">
        <div className="wb-stage-header">
          <div>
            <h1 className="wb-stage-title">
              {activeDocRecord?.title || activeStarterMeta?.title || selectedDocId}
            </h1>
            <span className="mono-num" style={{ color: 'var(--ink-muted)' }}>
              {selectedDocId} — Page {selectedPage} of {activeDocRecord?.total_pages || 1}
            </span>
          </div>

          {activeStarterMeta && (
            <div className="anchor-pills">
              <span className="muted-caption">Key pages:</span>
              {activeStarterMeta.targetPages.map((pg) => (
                <button
                  key={pg}
                  type="button"
                  className={`page-chip ${selectedPage === pg ? 'active' : ''}`}
                  onClick={() => {
                    setActiveHighlight(null);
                    setPageAnswer(null);
                    onSelectPage(pg);
                  }}
                >
                  P.{pg}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="wb-viewer-wrap">
          <PdfCanvasViewer
            documentId={selectedDocId}
            pageNumber={selectedPage}
            totalPages={activeDocRecord?.total_pages || 1}
            onPageChange={(next) => {
              setActiveHighlight(null);
              setPageAnswer(null);
              onSelectPage(next);
            }}
            highlightBbox={activeHighlight?.bbox || null}
            highlightLabel={activeHighlight?.label || null}
            onSelectBlock={setSelectedBlock}
          />
        </div>
      </main>

      {/* THIRD COLUMN: Ask Page (1st) -> Collisions (2nd, selected PDF only) -> Facts (3rd) */}
      <aside className="wb-right-pane" aria-label="PDF Inspector">
        <div className="segmented-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === 'ask'}
            className={`seg-btn ${inspectorTab === 'ask' ? 'active' : ''}`}
            onClick={() => setInspectorTab('ask')}
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>Ask Page</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === 'collisions'}
            className={`seg-btn ${inspectorTab === 'collisions' ? 'active' : ''}`}
            onClick={() => setInspectorTab('collisions')}
          >
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Collisions ({docDisagreements.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === 'facts'}
            className={`seg-btn ${inspectorTab === 'facts' ? 'active' : ''}`}
            onClick={() => setInspectorTab('facts')}
          >
            <Cpu size={13} aria-hidden="true" />
            <span>Facts ({docFacts.length + (activeStarterMeta?.facts.length || 0)})</span>
          </button>
        </div>

        <div className="wb-inspector-scroll">
          {inspectorTab === 'ask' && (
            <div className="inspector-stack">
              <p className="muted-caption" style={{ margin: 0 }}>
                Ask about numbers, sections, or tables on Page {selectedPage} of{' '}
                <strong>{activeDocRecord?.title || selectedDocId}</strong>.
              </p>
              <form className="page-ask-form" onSubmit={handleAskActivePage}>
                <label htmlFor="page-qa-textarea" className="sr-only">
                  Ask a question about page {selectedPage}
                </label>
                <textarea
                  id="page-qa-textarea"
                  rows={3}
                  className="text-area-sm"
                  placeholder={`Ask about page ${selectedPage}…`}
                  value={pageQuestion}
                  onChange={(e) => setPageQuestion(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn-primary-sm"
                  disabled={askingPage || !pageQuestion.trim()}
                >
                  {askingPage ? (
                    <Loader2 size={14} className="spin" aria-hidden="true" />
                  ) : (
                    <Send size={14} aria-hidden="true" />
                  )}
                  <span>Ask Page {selectedPage}</span>
                </button>
              </form>
              {pageAnswer && (
                <div className="panel-card page-answer-card">
                  <div className="page-answer-head">
                    <span className="mono-badge">Page {selectedPage} Answer</span>
                  </div>
                  <EditorialMarkdown
                    text={pageAnswer}
                    onJump={(docId, pg) => onSelectDoc(docId, pg)}
                  />
                </div>
              )}
            </div>
          )}

          {inspectorTab === 'collisions' && (
            <div className="inspector-stack">
              {docDisagreements.length === 0 ? (
                <div className="empty-rail-note">
                  No parser or OCR collisions detected in this PDF.
                </div>
              ) : (
                docDisagreements.map((d) => {
                  const boxHint = bboxArrayToHint(d.parser_a_bbox || d.parser_b_bbox);
                  return (
                    <div key={d.conflict_id} className="collision-card">
                      <div className="fact-row-head">
                        <span className="status-pill amber">{d.disagreement_type}</span>
                        <button
                          type="button"
                          className="page-chip"
                          onClick={() => {
                            onSelectPage(d.page_number);
                            if (boxHint) {
                              setActiveHighlight({
                                bbox: boxHint,
                                label: `${d.parser_a_value} vs ${d.parser_b_value}`,
                              });
                            }
                          }}
                        >
                          P.{d.page_number}
                        </button>
                      </div>
                      <strong style={{ fontSize: '13px', color: 'var(--ink-primary)' }}>
                        {d.cell_or_region}
                      </strong>
                      <div className="parser-diff-pair">
                        <div>
                          <span className="muted-caption">{d.parser_a_name}</span>
                          <p className="mono-num" style={{ color: 'var(--accent-emerald)' }}>
                            {d.parser_a_value}
                          </p>
                        </div>
                        <div>
                          <span className="muted-caption">{d.parser_b_name}</span>
                          <p className="mono-num" style={{ color: 'var(--accent-rose)' }}>
                            {d.parser_b_value}
                          </p>
                        </div>
                      </div>
                      {d.adjudicated_value && (
                        <p className="muted-caption">
                          Adjudicated ({d.adjudicated_by || 'classifier'}):{' '}
                          <strong>{d.adjudicated_value}</strong>
                        </p>
                      )}
                      {d.adjudication_explanation && (
                        <p className="muted-caption">{d.adjudication_explanation}</p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {inspectorTab === 'facts' && (
            <div className="inspector-stack">
              {selectedBlock && (
                <div className="inspector-highlight-card">
                  <span className="mono-badge">
                    Selected block ({selectedBlock.source || 'pdf'})
                  </span>
                  <p style={{ margin: 0, fontSize: '12.5px' }}>{selectedBlock.text}</p>
                </div>
              )}

              {activeStarterMeta && activeStarterMeta.facts.length > 0 && (
                <div className="inspector-section">
                  <span className="scope-title">Key Anchors</span>
                  {activeStarterMeta.facts.map((anchor) => (
                    <button
                      key={anchor.id}
                      type="button"
                      className="fact-row-btn"
                      onClick={() => {
                        onSelectPage(anchor.page);
                        setActiveHighlight({ bbox: anchor.bbox, label: anchor.val });
                      }}
                    >
                      <div className="fact-row-head">
                        <strong>{anchor.label}</strong>
                        <span className="mono-badge">P.{anchor.page}</span>
                      </div>
                      <span className="fact-row-val">{anchor.val}</span>
                      <span className="muted-caption">{anchor.cell}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="inspector-section">
                <span className="scope-title">Extracted Claims ({docFacts.length})</span>
                {docFacts.length === 0 ? (
                  <div className="empty-rail-note">
                    No numeric claims indexed for this PDF yet.
                  </div>
                ) : (
                  docFacts.map((f) => {
                    const boxHint = bboxArrayToHint(f.provenance.bounding_box);
                    return (
                      <div key={f.fact_id} className="fact-item-card">
                        <div className="fact-row-head">
                          <strong>
                            {f.subject.canonical_name} — {f.predicate.name}
                          </strong>
                          <button
                            type="button"
                            className="page-chip"
                            onClick={() => {
                              onSelectPage(f.provenance.page_number);
                              if (boxHint) {
                                setActiveHighlight({
                                  bbox: boxHint,
                                  label: f.value.raw_text,
                                });
                              }
                            }}
                          >
                            P.{f.provenance.page_number}
                          </button>
                        </div>
                        <div className="fact-value-line">
                          <span className="mono-num" style={{ color: 'var(--accent-emerald)' }}>
                            {f.value.raw_text} ({f.value.normalized_value} {f.value.unit})
                          </span>
                          {f.temporal.reference_period && (
                            <span className="mono-num"> {f.temporal.reference_period}</span>
                          )}
                        </div>
                        {f.provenance.raw_snippet && (
                          <p className="muted-caption">{f.provenance.raw_snippet}</p>
                        )}
                        <button
                          type="button"
                          className="btn-ghost-xs"
                          onClick={() => onInspectFactInGraph(f.fact_id)}
                        >
                          <Network size={11} aria-hidden="true" />
                          <span>Inspect in Evidence Graph</span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
