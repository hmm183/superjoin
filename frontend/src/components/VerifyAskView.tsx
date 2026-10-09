import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart2,
  BarChart3,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  FolderOpen,
  History,
  KeyRound,
  Layers,
  Loader2,
  MessageSquare,
  Network,
  PanelRightOpen,
  Paperclip,
  Printer,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import { clientAi } from '../lib/clientAiClient';
import { runClientPdfIngestion, type IngestProgress } from '../lib/clientIngestPipeline';
import { deleteLocalPdfBytes } from '../lib/pdfStore';
import type { DocumentRecord } from '../types';
import type { WorkspaceTab } from './CommandPalette';
import { EditorialMarkdown } from './EditorialMarkdown';
import type { BoundingBoxHint } from './PdfCanvasViewer';
import type { UserApiKeys } from './ProviderSettingsModal';
import { ReportVisuals, type ReportChartSpec, type ReportKpi } from './ReportVisuals';

interface GroundedCitation {
  citation_id: string;
  doc_id: string;
  doc_title: string;
  page_number: number;
  bounding_box?: BoundingBoxHint | null;
  dataset_group?: string;
  quote: string;
  confidence: number;
}

export interface GroundedQueryResponse {
  query: string;
  answer: string;
  generation_mode?: string;
  fallback_notice?: string | null;
  confidence_score: number;
  citations: GroundedCitation[];
  report?: {
    title: string;
    kpis: ReportKpi[];
    charts: ReportChartSpec[];
    follow_ups: string[];
    scoped_doc_ids?: string[];
  };
  target_lens?: { doc_id: string; page: number } | null;
  has_document_evidence?: boolean;
  is_out_of_corpus?: boolean;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  response?: GroundedQueryResponse;
  scopedNames?: string[];
}

interface SavedChatSession {
  id: string;
  title: string;
  updatedAt: string;
  turns: ChatTurn[];
  docIds: string[];
}

interface SavedReportItem {
  id: string;
  title: string;
  savedAt: string;
  response: GroundedQueryResponse;
}

interface VerifyAskViewProps {
  documents: DocumentRecord[];
  selectedDocIds: string[];
  onChangeSelectedDocIds: (nextIds: string[]) => void;
  userKeys: UserApiKeys;
  privacyMode: boolean;
  onCorpusChanged: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
  onOpenProof: (
    docId: string,
    page: number,
    title?: string,
    quote?: string,
    bbox?: BoundingBoxHint | null,
  ) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onInspectCasePair: (queryOrKeyword: string, factA: string, factB: string) => void;
  onOpenSettings: () => void;
  pendingQuery?: string | null;
  onConsumePendingQuery?: () => void;
}

const SUGGESTED_QUESTIONS = [
  { label: 'Summarize key findings', icon: <FileText size={13} aria-hidden="true" />, prompt: 'Summarize the main sections and key takeaways concisely.' },
  { label: 'Compare financials', icon: <BarChart2 size={13} aria-hidden="true" />, prompt: 'Compare key financial figures in a concise table and bar chart.' },
  { label: 'Extract key metrics', icon: <FileSpreadsheet size={13} aria-hidden="true" />, prompt: 'Extract the key metrics, numbers, and dates concisely.' },
  { label: 'Identify risks', icon: <AlertTriangle size={13} aria-hidden="true" />, prompt: 'Identify key risks, warnings, caveats, or conflicting figures.' },
  { label: 'Generate a report', icon: <FileText size={13} aria-hidden="true" />, prompt: 'Generate an executive visual report with KPIs and comparison charts.' },
];

function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export const VerifyAskView: React.FC<VerifyAskViewProps> = ({
  documents,
  selectedDocIds,
  onChangeSelectedDocIds,
  userKeys,
  privacyMode,
  onCorpusChanged,
  onNotify,
  onOpenProof,
  onNavigateTab,
  onOpenSettings,
  pendingQuery,
  onConsumePendingQuery,
}) => {
  const fileInputId = useId();
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef(false);
  const storageSuffix = 'workspace';

  const [workspaceName, setWorkspaceName] = useState('Default Workspace');
  const [sidebarMode, setSidebarMode] = useState<'docs' | 'chats' | 'reports' | 'collections'>('docs');
  const [collectionFilter, setCollectionFilter] = useState<'all' | 'custom' | 'delhivery' | 'india-macroeconomy'>('all');
  const [uploadMenuOpen, setUploadMenuOpen] = useState(false);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);

  const [inputText, setInputText] = useState('');
  const [analysisMode, setAnalysisMode] = useState<'deep' | 'visual' | 'concise'>('deep');
  const [forceOcr, setForceOcr] = useState(false);

  const [ingestRunning, setIngestRunning] = useState(false);
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [activeReportTurnId, setActiveReportTurnId] = useState<string | null>(null);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [reportWidthPct, setReportWidthPct] = useState(54);
  const [asking, setAsking] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [browserQuota, setBrowserQuota] = useState<{ usage: number; quota: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      navigator.storage
        .estimate()
        .then((est) => {
          if (!cancelled && est.quota) {
            setBrowserQuota({
              usage: est.usage || 0,
              quota: est.quota,
            });
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [documents.length]);

  const [recentChats, setRecentChats] = useState<SavedChatSession[]>(() => {
    try {
      const raw = localStorage.getItem(`eg_chats_${storageSuffix}`);
      return raw ? (JSON.parse(raw) as SavedChatSession[]) : [];
    } catch {
      return [];
    }
  });

  const [savedReports, setSavedReports] = useState<SavedReportItem[]>(() => {
    try {
      const raw = localStorage.getItem(`eg_reports_${storageSuffix}`);
      return raw ? (JSON.parse(raw) as SavedReportItem[]) : [];
    } catch {
      return [];
    }
  });

  const customDocs = useMemo(() => documents.filter((d) => !d.is_system_protected), [documents]);
  const starterDocs = useMemo(() => documents.filter((d) => d.is_system_protected), [documents]);

  const visibleCustomDocs = useMemo(() => {
    if (collectionFilter === 'all' || collectionFilter === 'custom') return customDocs;
    return customDocs.filter((d) => d.dataset_group.includes(collectionFilter));
  }, [customDocs, collectionFilter]);

  const visibleStarterDocs = useMemo(() => {
    if (collectionFilter === 'custom') return [];
    if (collectionFilter === 'all') return starterDocs;
    return starterDocs.filter((d) => d.dataset_group.includes(collectionFilter));
  }, [starterDocs, collectionFilter]);

  const totalStorageBytes = useMemo(
    () => documents.reduce((acc, d) => acc + (d.file_size_bytes || 0), 0),
    [documents],
  );
  const quotaCapBytes = browserQuota?.quota || 1024 * 1024 * 1024;
  const usedDisplayBytes = totalStorageBytes + (browserQuota?.usage || 0);
  const storagePct = Math.min(100, Math.max(2, Math.round((usedDisplayBytes / quotaCapBytes) * 100)));

  const activeReportTurn = useMemo(() => {
    const assistantTurns = turns.filter((t) => t.role === 'assistant' && t.response);
    if (assistantTurns.length === 0) return null;
    return (
      assistantTurns.find((t) => t.id === activeReportTurnId) ||
      assistantTurns[assistantTurns.length - 1]
    );
  }, [turns, activeReportTurnId]);

  const toggleDocSelection = (docId: string) => {
    onChangeSelectedDocIds(
      selectedDocIds.includes(docId)
        ? selectedDocIds.filter((id) => id !== docId)
        : [...selectedDocIds, docId],
    );
  };

  const persistChatSession = useCallback(
    (updatedTurns: ChatTurn[], scope: string[]) => {
      if (updatedTurns.length === 0) return;
      const firstUser = updatedTurns.find((t) => t.role === 'user');
      const title = (firstUser?.text || 'Document Chat').slice(0, 48);
      const entry: SavedChatSession = {
        id: `chat_${Date.now()}`,
        title,
        updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        turns: updatedTurns,
        docIds: scope,
      };
      setRecentChats((prev) => {
        const next = [entry, ...prev.filter((c) => c.title !== title)].slice(0, 15);
        try {
          localStorage.setItem(`eg_chats_${storageSuffix}`, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [storageSuffix],
  );

  const sendChatPrompt = useCallback(
    async (rawPrompt: string, overrideDocIds?: string[]) => {
      const clean = rawPrompt.trim();
      if (!clean || asking) return;

      const effectiveQuery =
        analysisMode === 'visual' &&
        !/\b(?:chart|piechart|barchart|linechart|graph|plot|visual|diagram)\b/i.test(clean)
          ? `${clean} (Include clear comparison tables and charts.)`
          : analysisMode === 'concise' &&
              !/\b(?:chart|piechart|barchart|linechart|graph|plot|visual|diagram)\b/i.test(clean)
            ? `${clean} (Keep response short and crisp with key bullet highlights.)`
            : clean;

      const scopeIds = overrideDocIds !== undefined ? overrideDocIds : selectedDocIds;
      const scopedNames =
        scopeIds.length > 0
          ? scopeIds.map((id) => documents.find((d) => d.document_id === id)?.title || id)
          : ['All Loaded Documents'];

      const userTurn: ChatTurn = { id: `u_${Date.now()}`, role: 'user', text: clean, scopedNames };
      const prevTurns = turns;
      setTurns([...prevTurns, userTurn]);
      setInputText('');
      setAsking(true);
      setErrorMsg(null);

      let queryEmbedding: number[] | null = null;
      try {
        const aiStatus = await clientAi.probe();
        if (aiStatus.embedLoaded) {
          queryEmbedding = await clientAi.embedText(clean);
        }
      } catch {
        queryEmbedding = null;
      }

      const historyPayload = prevTurns.slice(-4).map((t) => ({ role: t.role, content: t.text }));

      try {
        const res = await fetch('/api/query/grounded', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: effectiveQuery,
            query_embedding: queryEmbedding,
            doc_ids: scopeIds.length > 0 ? scopeIds : null,
            conversation_history: historyPayload,
            api_keys: userKeys,
            analysis_mode: analysisMode,
            include_visuals: analysisMode === 'visual' ? true : undefined,
          }),
        });
        if (!res.ok) throw new Error(`Server returned HTTP ${res.status}.`);
        const data = (await res.json()) as GroundedQueryResponse;

        const botTurn: ChatTurn = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: data.answer,
          response: data,
        };
        const nextTurns = [...prevTurns, userTurn, botTurn];
        setTurns(nextTurns);
        setActiveReportTurnId(botTurn.id);
        persistChatSession(nextTurns, scopeIds);
        if (data.fallback_notice) {
          onNotify?.(data.fallback_notice);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? `${err.message} Check backend status and retry.` : 'Request failed.',
        );
      } finally {
        setAsking(false);
      }
    },
    [asking, analysisMode, selectedDocIds, documents, turns, userKeys, persistChatSession, onNotify],
  );

  const handleUploadFiles = async (files: FileList | File[]) => {
    const pdfs = Array.from(files).filter((f) => f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length === 0) {
      setErrorMsg('Please choose one or more `.pdf` files.');
      return;
    }
    setIngestRunning(true);
    setErrorMsg(null);
    const uploadedIds: string[] = [];

    try {
      for (const file of pdfs) {
        const res = await runClientPdfIngestion(file, {
          forceClientOcr: forceOcr,
          computeEmbeddings: false,
          onProgress: (p) => setIngestProgress(p),
        });
        uploadedIds.push(res.document.document_id);
        onNotify?.(`Indexed "${res.document.title}" (${res.document.total_pages} pages)`);
      }
      await onCorpusChanged();
      onChangeSelectedDocIds(uploadedIds);
      const firstTitle = pdfs[0].name.replace(/\.pdf$/i, '');
      void sendChatPrompt(
        pdfs.length > 1
          ? `Give a concise overview of the ${pdfs.length} uploaded PDFs and highlight key differences.`
          : `Give a brief overview of "${firstTitle}" and its main sections.`,
        uploadedIds,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setIngestRunning(false);
    }
  };

  const handleDeleteCustom = async (docId: string) => {
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, { method: 'DELETE' });
    if (res.ok) {
      await deleteLocalPdfBytes(docId);
      onChangeSelectedDocIds(selectedDocIds.filter((id) => id !== docId));
      await onCorpusChanged();
    }
  };

  const handleSaveCurrentReport = () => {
    if (!activeReportTurn?.response) return;
    const resp = activeReportTurn.response;
    const title = resp.report?.title || resp.query;
    const item: SavedReportItem = {
      id: `rep_${Date.now()}`,
      title,
      savedAt: new Date().toLocaleDateString([], { month: 'short', day: 'numeric' }),
      response: resp,
    };
    setSavedReports((prev) => {
      if (prev.some((r) => r.title === title)) return prev;
      const next = [item, ...prev].slice(0, 20);
      try {
        localStorage.setItem(`eg_reports_${storageSuffix}`, JSON.stringify(next));
      } catch {
        // ignore quota
      }
      return next;
    });
    onNotify?.(`Saved report "${title}"`);
  };

  const isCurrentReportSaved = Boolean(
    activeReportTurn?.response &&
      savedReports.some(
        (r) =>
          r.title === (activeReportTurn.response?.report?.title || activeReportTurn.response?.query),
      ),
  );

  useEffect(() => {
    if (!pendingQuery) return;
    const t = window.setTimeout(() => {
      onConsumePendingQuery?.();
      void sendChatPrompt(pendingQuery);
    }, 0);
    return () => window.clearTimeout(t);
  }, [pendingQuery, onConsumePendingQuery, sendChatPrompt]);

  const handleCopyMarkdown = () => {
    if (!activeReportTurn?.response) return;
    const r = activeReportTurn.response;
    void navigator.clipboard.writeText(`# ${r.report?.title || r.query}\n\n${r.answer}`);
    setCopiedReport(true);
    window.setTimeout(() => setCopiedReport(false), 1800);
  };

  return (
    <div className="studio-layout">
      <input
        id={fileInputId}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0 && !ingestRunning) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* LEFT SIDEBAR matching mockup */}
      <aside className="sources-sidebar">
        <div className="ws-selector-block">
          <label htmlFor="workspace-select" className="ws-label">
            Workspace
          </label>
          <select
            id="workspace-select"
            className="ws-select"
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
          >
            <option value="Default Workspace">Default Workspace</option>
            <option value="Financial Diligence">Financial Diligence</option>
            <option value="Research Archive">Research Archive</option>
          </select>
        </div>

        {/* Primary Add Documents split button */}
        <div className="add-docs-split">
          <label
            htmlFor={ingestRunning ? undefined : fileInputId}
            className={`add-docs-main-btn ${ingestRunning ? 'busy' : ''}`}
          >
            {ingestRunning ? (
              <Loader2 size={15} className="spin" aria-hidden="true" />
            ) : (
              <Upload size={15} aria-hidden="true" />
            )}
            <span>{ingestRunning ? 'Indexing PDFs…' : 'Add Documents'}</span>
          </label>
          <button
            type="button"
            className="add-docs-chevron-btn"
            aria-label="OCR upload options"
            onClick={() => setUploadMenuOpen((v) => !v)}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </div>

        {uploadMenuOpen && (
          <div className="upload-options-popover">
            <label className="check-row" htmlFor="sidebar-deep-ocr">
              <input
                id="sidebar-deep-ocr"
                type="checkbox"
                checked={forceOcr}
                onChange={(e) => setForceOcr(e.target.checked)}
                disabled={ingestRunning}
              />
              <span>Force TrOCR on every page (scanned PDFs)</span>
            </label>
          </div>
        )}

        {ingestProgress && ingestRunning && (
          <div className="ingest-status-box" role="status" aria-live="polite">
            <div className="fact-row-head">
              <strong>{ingestProgress.label}</strong>
              <span className="mono-num">{ingestProgress.percent}%</span>
            </div>
            <div className="prog-track">
              <div className="prog-fill" style={{ width: `${ingestProgress.percent}%` }} />
            </div>
            <span className="muted-caption">{ingestProgress.detail}</span>
          </div>
        )}

        {/* Sidebar Navigation Links */}
        <div className="sidebar-nav-list">
          <button
            type="button"
            className={`sidebar-nav-item ${sidebarMode === 'docs' ? 'active' : ''}`}
            onClick={() => setSidebarMode('docs')}
          >
            <FileText size={15} aria-hidden="true" />
            <span>My Documents</span>
            <span className="nav-count-pill">{documents.length}</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${sidebarMode === 'chats' ? 'active' : ''}`}
            onClick={() => setSidebarMode('chats')}
          >
            <History size={15} aria-hidden="true" />
            <span>Recent Chats</span>
            {recentChats.length > 0 && <span className="nav-count-pill">{recentChats.length}</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${sidebarMode === 'reports' ? 'active' : ''}`}
            onClick={() => setSidebarMode('reports')}
          >
            <Bookmark size={15} aria-hidden="true" />
            <span>Saved Reports</span>
            {savedReports.length > 0 && (
              <span className="nav-count-pill">{savedReports.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${sidebarMode === 'collections' ? 'active' : ''}`}
            onClick={() => setSidebarMode('collections')}
          >
            <Layers size={15} aria-hidden="true" />
            <span>Collections</span>
            <ChevronRight size={14} style={{ marginLeft: 'auto', opacity: 0.6 }} aria-hidden="true" />
          </button>
        </div>

        {/* Dynamic Sidebar Body */}
        <div className="sources-list-scroll">
          {sidebarMode === 'chats' ? (
            <div className="doc-group-block">
              <span className="doc-group-label">Recent Chats</span>
              {recentChats.length === 0 ? (
                <p className="muted-caption">Ask any question to save conversations here.</p>
              ) : (
                recentChats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="saved-entry-btn"
                    onClick={() => {
                      setTurns(c.turns);
                      onChangeSelectedDocIds(c.docIds);
                      const lastBot = [...c.turns].reverse().find((t) => t.role === 'assistant');
                      setActiveReportTurnId(lastBot?.id || null);
                    }}
                  >
                    <strong>{c.title}</strong>
                    <span className="muted-caption">{c.updatedAt}</span>
                  </button>
                ))
              )}
            </div>
          ) : sidebarMode === 'reports' ? (
            <div className="doc-group-block">
              <span className="doc-group-label">Saved Reports</span>
              {savedReports.length === 0 ? (
                <p className="muted-caption">
                  Click Save Report inside any visual report to bookmark it.
                </p>
              ) : (
                savedReports.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="saved-entry-btn"
                    onClick={() => {
                      const uTurn: ChatTurn = { id: `ru_${r.id}`, role: 'user', text: r.response.query };
                      const aTurn: ChatTurn = {
                        id: `ra_${r.id}`,
                        role: 'assistant',
                        text: r.response.answer,
                        response: r.response,
                      };
                      setTurns([uTurn, aTurn]);
                      setActiveReportTurnId(aTurn.id);
                      setIsReportOpen(true);
                    }}
                  >
                    <strong>{r.title}</strong>
                    <span className="muted-caption">Saved {r.savedAt}</span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <>
              {sidebarMode === 'collections' && (
                <div className="collection-filter-row">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'custom', label: 'Uploads' },
                      { id: 'delhivery', label: 'Delhivery' },
                      { id: 'india-macroeconomy', label: 'Macro' },
                    ] as const
                  ).map((col) => (
                    <button
                      key={col.id}
                      type="button"
                      className={`col-chip ${collectionFilter === col.id ? 'active' : ''}`}
                      onClick={() => setCollectionFilter(col.id)}
                    >
                      {col.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="doc-group-block">
                <div className="scope-header">
                  <span className="doc-group-label">Documents ({visibleCustomDocs.length})</span>
                  {selectedDocIds.length > 0 && (
                    <button
                      type="button"
                      className="link-inline-btn"
                      onClick={() => onChangeSelectedDocIds([])}
                    >
                      All
                    </button>
                  )}
                </div>
                {visibleCustomDocs.length === 0 ? (
                  <p className="muted-caption" style={{ margin: '2px 0 6px' }}>
                    Upload a PDF to index it locally.
                  </p>
                ) : (
                  visibleCustomDocs.map((d) => {
                    const checked = selectedDocIds.includes(d.document_id);
                    return (
                      <div key={d.document_id} className={`source-item ${checked ? 'checked' : ''}`}>
                        <label className="source-check-area">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDocSelection(d.document_id)}
                          />
                          <div className="doc-entry-meta">
                            <span className="source-name" title={d.filename}>
                              {d.filename}
                            </span>
                            <span className="doc-subline">
                              {d.total_pages} pages · {formatFileSize(d.file_size_bytes)}{' '}
                              <span className="indexed-badge">Indexed</span>
                            </span>
                          </div>
                        </label>
                        <div className="source-actions">
                          <button
                            type="button"
                            className="icon-btn-subtle"
                            onClick={() => onOpenProof(d.document_id, 1, d.title || d.filename)}
                            aria-label={`Preview ${d.filename}`}
                          >
                            <FolderOpen size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn-subtle danger"
                            onClick={() => void handleDeleteCustom(d.document_id)}
                            aria-label={`Remove ${d.filename}`}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {visibleStarterDocs.length > 0 && (
                <div className="doc-group-block">
                  <span className="doc-group-label">
                    Sample Library ({visibleStarterDocs.length})
                  </span>
                  {visibleStarterDocs.map((d) => {
                    const checked = selectedDocIds.includes(d.document_id);
                    return (
                      <div key={d.document_id} className={`source-item compact ${checked ? 'checked' : ''}`}>
                        <label className="source-check-area">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDocSelection(d.document_id)}
                          />
                          <FileText size={13} style={{ color: '#DC2626', flexShrink: 0 }} aria-hidden="true" />
                          <span className="source-name" title={d.filename}>
                            {d.title || d.filename}
                          </span>
                        </label>
                        <button
                          type="button"
                          className="icon-btn-subtle"
                          onClick={() => onOpenProof(d.document_id, 1, d.title || d.filename)}
                          aria-label={`Inspect ${d.title || d.filename}`}
                        >
                          <ExternalLink size={12} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Browser & Corpus Storage Card */}
        <div
          className="workspace-usage-card"
          title="Includes uploaded PDFs & ONNX models in IndexedDB plus sample PDFs on disk"
        >
          <div className="fact-row-head">
            <span style={{ fontSize: '12px', fontWeight: 500 }}>Browser &amp; Corpus Storage</span>
            <span className="mono-num" style={{ color: 'var(--ink-muted)' }}>
              {formatFileSize(usedDisplayBytes)} / {formatFileSize(quotaCapBytes)}
            </span>
          </div>
          <div className="prog-track">
            <div className="prog-fill indigo" style={{ width: `${storagePct}%` }} />
          </div>
        </div>
      </aside>

      {/* MAIN STAGE */}
      {turns.length === 0 ? (
        <section className="welcome-stage">
          <div className="welcome-container">
            {/* Atmospheric Indigo-Lavender Hero Header */}
            <div className="hero-banner">
              <div className="hero-banner-copy">
                <span className="hero-pill">
                  <Sparkles size={12} aria-hidden="true" />
                  <span>Document Intelligence Platform</span>
                </span>
                <h1 className="welcome-headline">
                  Ask your <span className="headline-gradient">documents</span> anything.
                </h1>
                <p className="welcome-copy">
                  Search, analyze, compare and generate evidence-backed reports from your PDFs.
                </p>
              </div>

              {/* Clean Graphic Visual Tile Group */}
              <svg
                width="210"
                height="120"
                viewBox="0 0 210 120"
                fill="none"
                aria-hidden="true"
                className="hero-illustration"
              >
                <rect x="65" y="10" width="76" height="96" rx="10" fill="#FFFFFF" stroke="#E0E7FF" />
                <rect x="108" y="18" width="24" height="14" rx="4" fill="#EEF2FF" />
                <text x="120" y="28" textAnchor="middle" fontSize="8" fontWeight="700" fill="#4F46E5">
                  PDF
                </text>
                <rect x="77" y="42" width="52" height="5" rx="2.5" fill="#C7D2FE" />
                <rect x="77" y="53" width="44" height="5" rx="2.5" fill="#E2E8F0" />
                <rect x="77" y="64" width="48" height="5" rx="2.5" fill="#E2E8F0" />
                <rect x="14" y="48" width="56" height="54" rx="9" fill="#FFFFFF" stroke="#E0E7FF" />
                <rect x="26" y="78" width="7" height="14" rx="2" fill="#818CF8" />
                <rect x="37" y="68" width="7" height="24" rx="2" fill="#6366F1" />
                <rect x="48" y="62" width="7" height="30" rx="2" fill="#4F46E5" />
                <rect x="136" y="34" width="60" height="50" rx="9" fill="#FFFFFF" stroke="#E0E7FF" />
                <path
                  d="M146 69 L158 58 L169 63 L184 47"
                  stroke="#4F46E5"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="184" cy="47" r="3" fill="#4F46E5" />
              </svg>
            </div>

            {/* Dashed Multi-PDF Upload Box */}
            <label
              htmlFor={ingestRunning ? undefined : fileInputId}
              className="hero-dropzone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files?.length && !ingestRunning) {
                  void handleUploadFiles(e.dataTransfer.files);
                }
              }}
            >
              <div className="drop-icon-circle">
                <UploadCloud size={22} aria-hidden="true" />
              </div>
              <strong>Drop PDF files here or click to upload</strong>
              <span>Supports multiple files · PDF (text or scanned) · Processed locally in browser</span>
              <span className="hero-upload-pill">
                <Upload size={13} aria-hidden="true" />
                <span>Upload PDFs</span>
              </span>
            </label>

            {/* Elevated Ask Composer Card matching mockup */}
            <form
              className="composer-card"
              onSubmit={(e) => {
                e.preventDefault();
                void sendChatPrompt(inputText);
              }}
            >
              <div className="composer-card-head">
                <div className="composer-brand-row">
                  <Sparkles size={15} style={{ color: '#4F46E5' }} aria-hidden="true" />
                  <strong>Ask Evidence Galaxy</strong>
                </div>

                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="scope-selector-pill"
                    onClick={() => setScopeMenuOpen((v) => !v)}
                  >
                    <FileText size={12} aria-hidden="true" />
                    <span>
                      {selectedDocIds.length === 0
                        ? `All ${documents.length} documents`
                        : `${selectedDocIds.length} document${selectedDocIds.length > 1 ? 's' : ''} selected`}
                    </span>
                    <ChevronDown size={12} aria-hidden="true" />
                  </button>

                  {scopeMenuOpen && (
                    <div className="scope-dropdown-popover">
                      <div className="fact-row-head" style={{ marginBottom: '6px' }}>
                        <strong style={{ fontSize: '12px' }}>Select PDF Scope</strong>
                        <button
                          type="button"
                          className="link-inline-btn"
                          onClick={() => {
                            onChangeSelectedDocIds([]);
                            setScopeMenuOpen(false);
                          }}
                        >
                          Use all
                        </button>
                      </div>
                      <div className="scope-dropdown-list">
                        {documents.map((d) => (
                          <label key={d.document_id} className="check-row">
                            <input
                              type="checkbox"
                              checked={selectedDocIds.includes(d.document_id)}
                              onChange={() => toggleDocSelection(d.document_id)}
                            />
                            <span className="source-name">{d.title || d.filename}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <label htmlFor="hero-chat-input" className="sr-only">
                Ask a question across your documents
              </label>
              <textarea
                id="hero-chat-input"
                rows={2}
                className="composer-textarea"
                placeholder="Ask a question across your documents…"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendChatPrompt(inputText);
                  }
                }}
              />

              <div className="composer-toolbar">
                <div className="composer-left-tools">
                  <label
                    htmlFor={fileInputId}
                    className="icon-btn-subtle"
                    title="Attach PDF"
                    aria-label="Attach PDF"
                  >
                    <Paperclip size={15} aria-hidden="true" />
                  </label>
                  <button
                    type="button"
                    className="icon-btn-subtle"
                    title="Switch to Visual Chart mode"
                    aria-label="Visual chart mode"
                    onClick={() => setAnalysisMode('visual')}
                  >
                    <BarChart3 size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn-subtle"
                    title="API Key & Model Settings"
                    aria-label="Model Settings"
                    onClick={onOpenSettings}
                  >
                    <SlidersHorizontal size={15} aria-hidden="true" />
                  </button>
                </div>

                <div className="composer-right-tools">
                  <select
                    aria-label="Analysis depth"
                    className="analysis-mode-select"
                    value={analysisMode}
                    onChange={(e) => setAnalysisMode(e.target.value as 'deep' | 'visual' | 'concise')}
                  >
                    <option value="deep">Deep analysis</option>
                    <option value="visual">Visual report</option>
                    <option value="concise">Executive summary</option>
                  </select>

                  <button
                    type="submit"
                    className="ask-submit-btn"
                    disabled={asking || !inputText.trim()}
                  >
                    {asking ? (
                      <Loader2 size={14} className="spin" aria-hidden="true" />
                    ) : (
                      <Send size={14} aria-hidden="true" />
                    )}
                    <span>Ask</span>
                  </button>
                </div>
              </div>
            </form>

            {errorMsg && (
              <div className="error-banner" role="alert">
                {errorMsg}
              </div>
            )}

            {/* Suggested questions pills */}
            <div className="suggested-block">
              <div className="suggested-heading">
                <Zap size={13} style={{ color: '#6366F1' }} aria-hidden="true" />
                <span>Suggested questions</span>
              </div>
              <div className="starter-chips-row">
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    className="starter-chip"
                    onClick={() => void sendChatPrompt(q.prompt)}
                  >
                    {q.icon}
                    <span>{q.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Bottom 4 Feature Quick-Cards matching mockup */}
            <div className="feature-cards-grid">
              <button
                type="button"
                className="feature-tile-card blue"
                onClick={() => onNavigateTab('workbench')}
              >
                <span className="tile-icon blue">
                  <FileText size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Document Analysis</strong>
                  <span>Search and extract evidence from your PDFs</span>
                </div>
              </button>

              <button
                type="button"
                className="feature-tile-card purple"
                onClick={() =>
                  void sendChatPrompt(
                    'Generate an illustrated visual report with KPIs and comparison charts.',
                  )
                }
              >
                <span className="tile-icon purple">
                  <BarChart3 size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Visual Reports</strong>
                  <span>Generate charts and comparisons</span>
                </div>
              </button>

              <button
                type="button"
                className="feature-tile-card emerald"
                onClick={() => onNavigateTab('graph')}
              >
                <span className="tile-icon emerald">
                  <Network size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Evidence Graph</strong>
                  <span>Map claims, sources and relationships</span>
                </div>
              </button>

              <button
                type="button"
                className="feature-tile-card amber"
                onClick={() => onNavigateTab('lab')}
              >
                <span className="tile-icon amber">
                  <FlaskConical size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Model Management</strong>
                  <span>Configure and manage AI models &amp; API keys</span>
                </div>
              </button>
            </div>
          </div>
        </section>
      ) : (
        /* INLINE CHAT (DEFAULT) OR ON-DEMAND RESIZABLE SPLIT REPORT PANEL */
        <div
          ref={splitContainerRef}
          className={`chat-report-split ${isReportOpen && activeReportTurn?.response ? 'with-report' : 'inline-only'}`}
          style={
            isReportOpen && activeReportTurn?.response
              ? { gridTemplateColumns: `minmax(290px, 1fr) 8px minmax(340px, ${reportWidthPct}%)` }
              : undefined
          }
        >
          <section className="chat-column" aria-label="Conversation">
            <div className="chat-top-bar">
              <span className="mono-num" style={{ color: 'var(--ink-muted)' }}>
                <MessageSquare size={13} style={{ verticalAlign: 'middle', marginRight: '5px' }} />
                {selectedDocIds.length > 0
                  ? `${selectedDocIds.length} doc(s) selected`
                  : 'All documents'}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {!isReportOpen && activeReportTurn?.response && (
                  <button
                    type="button"
                    className="btn-accent-xs"
                    onClick={() => setIsReportOpen(true)}
                  >
                    <PanelRightOpen size={12} aria-hidden="true" />
                    <span>Open Report Panel</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ghost-xs"
                  onClick={() => {
                    setTurns([]);
                    setActiveReportTurnId(null);
                    setIsReportOpen(false);
                  }}
                >
                  + New Chat
                </button>
              </div>
            </div>

            <div className="chat-scroll">
              {turns.map((turn) =>
                turn.role === 'user' ? (
                  <div key={turn.id} className="chat-bubble user">
                    {turn.scopedNames && (
                      <span className="bubble-scope-tag">Scope: {turn.scopedNames.join(', ')}</span>
                    )}
                    <p>{turn.text}</p>
                  </div>
                ) : (
                  <div
                    key={turn.id}
                    className={`chat-bubble assistant ${isReportOpen && activeReportTurn?.id === turn.id ? 'selected' : ''}`}
                  >
                    <div className="assistant-bubble-head">
                      <strong>{turn.response?.report?.title || 'Answer'}</strong>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {turn.response?.generation_mode && (
                          <span className="engine-pill">{turn.response.generation_mode}</span>
                        )}
                        {turn.response && (
                          <span className="ground-pill">
                            {Math.round(turn.response.confidence_score * 100)}% grounded
                          </span>
                        )}
                      </div>
                    </div>

                    {isReportOpen ? (
                      <button
                        type="button"
                        className="assistant-select-btn"
                        onClick={() => setActiveReportTurnId(turn.id)}
                      >
                        <p className="assistant-snippet">
                          {turn.text
                            .replace(/[#*`>]/g, '')
                            .replace(/\|/g, ' ')
                            .replace(/-{2,}/g, ' ')
                            .replace(/\s+/g, ' ')
                            .trim()
                            .slice(0, 170)}
                          …
                        </p>
                      </button>
                    ) : (
                      <div className="inline-answer-body">
                        <EditorialMarkdown
                          text={turn.text}
                          onJump={(docId, pg, title) => onOpenProof(docId, pg, title)}
                        />
                      </div>
                    )}

                    {/* Render charts directly inside the chat answer */}
                    {turn.response?.report?.charts && turn.response.report.charts.length > 0 && (
                      <div className="in-chat-visuals-wrap">
                        <ReportVisuals
                          kpis={isReportOpen ? [] : turn.response.report.kpis || []}
                          charts={
                            isReportOpen
                              ? turn.response.report.charts.slice(0, 1)
                              : turn.response.report.charts
                          }
                          onOpenCitationDoc={(docId, pg) => onOpenProof(docId, pg)}
                          compact={isReportOpen}
                        />
                      </div>
                    )}

                    <div className="assistant-card-foot">
                      {turn.response?.citations && turn.response.citations.length > 0 && (
                        <div className="bubble-cites-row">
                          {turn.response.citations.slice(0, 3).map((c) => (
                            <button
                              key={c.citation_id}
                              type="button"
                              className="inline-citation-chip"
                              onClick={() =>
                                onOpenProof(
                                  c.doc_id,
                                  c.page_number,
                                  c.doc_title,
                                  c.quote,
                                  c.bounding_box || null,
                                )
                              }
                            >
                              <span>
                                {c.doc_title.slice(0, 18)} (P.{c.page_number})
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {turn.response && (
                        <button
                          type="button"
                          className="btn-report-open"
                          onClick={() => {
                            setActiveReportTurnId(turn.id);
                            setIsReportOpen(true);
                          }}
                        >
                          <PanelRightOpen size={12} aria-hidden="true" />
                          <span>
                            {isReportOpen && activeReportTurn?.id === turn.id
                              ? 'Viewing Report'
                              : 'Open Report'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                ),
              )}

              {asking && (
                <div className="chat-bubble assistant loading" role="status" aria-live="polite">
                  <Loader2 size={15} className="spin" aria-hidden="true" />
                  <span>
                    {privacyMode
                      ? 'Synthesizing answer locally…'
                      : 'Analyzing passages and building visuals…'}
                  </span>
                </div>
              )}
            </div>

            {activeReportTurn?.response?.report?.follow_ups && !asking && (
              <div className="followups-strip">
                <span className="muted-caption" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Sparkles size={11} aria-hidden="true" /> Follow-ups:
                </span>
                <div className="followups-row">
                  {activeReportTurn.response.report.follow_ups.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="followup-pill"
                      onClick={() => void sendChatPrompt(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="error-banner" role="alert" style={{ margin: '0 14px' }}>
                {errorMsg}
              </div>
            )}

            <form
              className="chat-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void sendChatPrompt(inputText);
              }}
            >
              <label htmlFor="follow-up-mode-select" className="sr-only">
                Answer mode for next reply
              </label>
              <select
                id="follow-up-mode-select"
                aria-label="Answer mode"
                className="analysis-mode-select compact"
                value={analysisMode}
                onChange={(e) =>
                  setAnalysisMode(e.target.value as 'deep' | 'visual' | 'concise')
                }
              >
                <option value="deep">Deep analysis</option>
                <option value="visual">Visual report</option>
                <option value="concise">Executive summary</option>
              </select>
              <label htmlFor="follow-up-chat-input" className="sr-only">
                Ask a follow-up question
              </label>
              <input
                id="follow-up-chat-input"
                type="text"
                className="chat-input"
                placeholder={
                  selectedDocIds.length > 0
                    ? `Ask follow-up across ${selectedDocIds.length} selected PDF(s)…`
                    : 'Ask a follow-up or request another chart…'
                }
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
              />
              <button
                type="submit"
                className="ask-submit-btn"
                disabled={asking || !inputText.trim()}
              >
                {asking ? (
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                ) : (
                  <Send size={14} aria-hidden="true" />
                )}
                <span>Send</span>
              </button>
            </form>
          </section>

          {isReportOpen && activeReportTurn?.response && (
            <>
              {/* Draggable vertical resizer handle */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Drag to resize report width"
                title="Drag to adjust report width (double-click to reset)"
                className="split-resizer"
                onPointerDown={(e) => {
                  draggingSplitRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!draggingSplitRef.current || !splitContainerRef.current) return;
                  const rect = splitContainerRef.current.getBoundingClientRect();
                  const nextPct = Math.round(((rect.right - e.clientX) / rect.width) * 100);
                  setReportWidthPct(Math.min(74, Math.max(34, nextPct)));
                }}
                onPointerUp={(e) => {
                  draggingSplitRef.current = false;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onDoubleClick={() => setReportWidthPct(54)}
              >
                <span className="split-resizer-grip" />
              </div>

              <section className="report-column" aria-label="Generated Report">
                <article className="report-paper-sheet">
                  <header className="report-sheet-header">
                    <div style={{ minWidth: 0 }}>
                      <h2 className="report-main-title">
                        {activeReportTurn.response.report?.title || activeReportTurn.response.query}
                      </h2>
                      <div className="report-engine-meta">
                        <span className="engine-pill">
                          Engine: {activeReportTurn.response.generation_mode || 'Offline Extractive'}
                        </span>
                        {activeReportTurn.response.fallback_notice && (
                          <button
                            type="button"
                            className="fallback-notice-pill"
                            onClick={onOpenSettings}
                          >
                            <AlertCircle size={12} aria-hidden="true" />
                            <span>{activeReportTurn.response.fallback_notice}</span>
                          </button>
                        )}
                        {!activeReportTurn.response.fallback_notice && (
                          <button
                            type="button"
                            className="link-inline-btn"
                            onClick={onOpenSettings}
                            style={{ fontSize: '11.5px' }}
                          >
                            <KeyRound size={11} aria-hidden="true" />
                            <span>Provider Settings</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="report-toolbar">
                      <div className="width-preset-group" aria-label="Report panel width">
                        {[42, 54, 70].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            className={`width-preset-btn ${Math.abs(reportWidthPct - pct) <= 4 ? 'active' : ''}`}
                            onClick={() => setReportWidthPct(pct)}
                            title={`Set report width to ${pct}%`}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={`btn-ghost-sm ${isCurrentReportSaved ? 'saved' : ''}`}
                        onClick={handleSaveCurrentReport}
                      >
                        {isCurrentReportSaved ? (
                          <BookmarkCheck size={13} aria-hidden="true" />
                        ) : (
                          <Bookmark size={13} aria-hidden="true" />
                        )}
                        <span>{isCurrentReportSaved ? 'Saved' : 'Save'}</span>
                      </button>
                      <button type="button" className="btn-ghost-sm" onClick={handleCopyMarkdown}>
                        {copiedReport ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                        <span>{copiedReport ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button type="button" className="btn-ghost-sm" onClick={() => window.print()}>
                        <Printer size={13} aria-hidden="true" />
                        <span>Print</span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn-subtle"
                        onClick={() => setIsReportOpen(false)}
                        aria-label="Close report panel"
                        title="Back to full-width chat"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </header>

                  {activeReportTurn.response.report && (
                    <ReportVisuals
                      kpis={activeReportTurn.response.report.kpis || []}
                      charts={activeReportTurn.response.report.charts || []}
                      onOpenCitationDoc={(docId, pg) => onOpenProof(docId, pg)}
                    />
                  )}

                  <div className="report-body-wrap">
                    <EditorialMarkdown
                      text={activeReportTurn.response.answer}
                      onJump={(docId, pg, title) => onOpenProof(docId, pg, title)}
                    />
                  </div>

                  {activeReportTurn.response.citations.length > 0 && (
                    <footer className="report-sources-footer">
                      <h4 className="editorial-h3">Source Passages</h4>
                      <div className="citations-grid">
                        {activeReportTurn.response.citations.map((c) => (
                          <button
                            key={c.citation_id}
                            type="button"
                            className="citation-card-btn"
                            onClick={() =>
                              onOpenProof(
                                c.doc_id,
                                c.page_number,
                                c.doc_title,
                                c.quote,
                                c.bounding_box || null,
                              )
                            }
                          >
                            <div className="citation-card-top">
                              <strong>{c.doc_title}</strong>
                              <span className="page-pill">Page {c.page_number}</span>
                            </div>
                            <p className="citation-quote">{c.quote}</p>
                          </button>
                        ))}
                      </div>
                    </footer>
                  )}
                </article>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
};
