import React, { useState } from 'react';
import { ArrowUpRight, FileText, Loader2, Send, X } from 'lucide-react';
import { PdfCanvasViewer, type BoundingBoxHint } from './PdfCanvasViewer';
import { STARTER_DOCUMENTS } from '../lib/corpusCatalog';

export interface ProofTarget {
  docId: string;
  page: number;
  title?: string;
  quote?: string;
  bbox?: BoundingBoxHint | null;
}

interface ProofDrawerProps {
  target: ProofTarget | null;
  totalPagesByDoc: Record<string, number>;
  onClose: () => void;
  onPageChange: (nextPage: number) => void;
  onOpenWorkbench: (docId: string, page: number) => void;
}

export const ProofDrawer: React.FC<ProofDrawerProps> = ({
  target,
  totalPagesByDoc,
  onClose,
  onPageChange,
  onOpenWorkbench,
}) => {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [qaBbox, setQaBbox] = useState<BoundingBoxHint | null>(null);
  const [asking, setAsking] = useState(false);

  if (!target) return null;

  const starterMeta = STARTER_DOCUMENTS.find((d) => d.id === target.docId);
  const docTitle = target.title || starterMeta?.title || target.docId;
  const totalPages = totalPagesByDoc[target.docId] || Math.max(target.page, 1);
  const effectiveBbox = qaBbox || target.bbox || null;

  const handleAskPage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || asking) return;
    setAsking(true);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(target.docId)}/page/${target.page}/ask`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: question.trim() }),
        },
      );
      const data = await res.json();
      setAnswer(data.answer || 'No answer returned.');
      if (data.highlight_bbox) {
        setQaBbox(data.highlight_bbox);
      }
    } catch (err) {
      setAnswer(err instanceof Error ? err.message : 'Page Q&A failed');
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="proof-drawer-backdrop" onClick={onClose}>
      <aside
        className="proof-drawer-panel"
        onClick={(e) => e.stopPropagation()}
        aria-label="Source Proof Drawer"
      >
        <div className="proof-drawer-header">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileText size={15} style={{ color: 'var(--accent-cyan)', flexShrink: 0 }} />
              <h3 className="proof-drawer-title">{docTitle}</h3>
            </div>
            <p className="proof-drawer-sub">
              {target.docId} · Page {target.page}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => {
                onOpenWorkbench(target.docId, target.page);
                onClose();
              }}
            >
              <span>Full Workbench</span>
              <ArrowUpRight size={13} />
            </button>
            <button type="button" className="btn-ghost-sm" onClick={onClose} title="Close drawer">
              <X size={15} />
            </button>
          </div>
        </div>

        {target.quote && (
          <div className="proof-quote-strip">
            <span className="mono-badge">Grounded Citation</span>
            <p>{target.quote}</p>
          </div>
        )}

        <div className="proof-drawer-canvas-wrap">
          <PdfCanvasViewer
            documentId={target.docId}
            pageNumber={target.page}
            totalPages={totalPages}
            onPageChange={(nextPage) => {
              setAnswer(null);
              setQaBbox(null);
              onPageChange(nextPage);
            }}
            highlightBbox={effectiveBbox}
            highlightLabel={target.quote}
            compact
          />
        </div>

        <form className="proof-qa-bar" onSubmit={handleAskPage}>
          <input
            type="text"
            className="text-input"
            placeholder={`Inspect page ${target.page} with grounded Q&A...`}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button type="submit" className="btn-primary-sm" disabled={asking || !question.trim()}>
            {asking ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
            <span>Verify Page</span>
          </button>
        </form>

        {answer && (
          <div className="proof-qa-answer">
            <span className="mono-badge" style={{ color: 'var(--accent-emerald)' }}>
              Page Answer
            </span>
            <p>{answer}</p>
          </div>
        )}
      </aside>
    </div>
  );
};
