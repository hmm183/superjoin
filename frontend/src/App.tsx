import { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';
import { CommandPalette, type WorkspaceTab } from './components/CommandPalette';
import { EvidenceGraphView } from './components/EvidenceGraphView';
import { ModelLabView } from './components/ModelLabView';
import { Navbar } from './components/Navbar';
import type { BoundingBoxHint } from './components/PdfCanvasViewer';
import { ProofDrawer, type ProofTarget } from './components/ProofDrawer';
import {
  ProviderSettingsModal,
  type LocalModelConfig,
  type LocalProbeResult,
  type UserApiKeys,
} from './components/ProviderSettingsModal';
import { VerifyAskView } from './components/VerifyAskView';
import { WorkbenchView } from './components/WorkbenchView';
import { clientAi } from './lib/clientAiClient';
import { STARTER_DOCUMENTS, type BenchmarkCase } from './lib/corpusCatalog';
import type {
  CanonicalFact,
  DocumentRecord,
  EvidenceGalaxyGraph,
  ParserDisagreement,
  ProviderHealthStatus,
} from './types';

const LS_KEYS_STORAGE = 'eg_user_api_keys_v1';
const LS_LOCAL_MODEL_STORAGE = 'eg_local_model_v1';

function readStoredLocalModel(): LocalModelConfig {
  try {
    const raw = localStorage.getItem(LS_LOCAL_MODEL_STORAGE);
    if (!raw) return { endpoint: 'http://localhost:11434/v1', model: 'llama3.2:3b', apiKey: '' };
    const parsed = JSON.parse(raw) as Partial<LocalModelConfig>;
    return {
      endpoint: parsed.endpoint || 'http://localhost:11434/v1',
      model: parsed.model || 'llama3.2:3b',
      apiKey: parsed.apiKey || '',
    };
  } catch {
    return { endpoint: 'http://localhost:11434/v1', model: 'llama3.2:3b', apiKey: '' };
  }
}

function readStoredKeys(): { keys: UserApiKeys; remember: boolean } {
  try {
    const raw = localStorage.getItem(LS_KEYS_STORAGE);
    if (!raw) return { keys: { cerebras: '', groq: '', gemini: '' }, remember: false };
    const parsed = JSON.parse(raw) as Partial<UserApiKeys>;
    return {
      keys: {
        cerebras: parsed.cerebras || '',
        groq: parsed.groq || '',
        gemini: parsed.gemini || '',
      },
      remember: true,
    };
  } catch {
    return { keys: { cerebras: '', groq: '', gemini: '' }, remember: false };
  }
}

function App() {
  const initialStored = useMemo(() => readStoredKeys(), []);
  const initialLocalModel = useMemo(() => readStoredLocalModel(), []);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('verify');
  const [apiOnline, setApiOnline] = useState<boolean>(true);
  const [workerDevice, setWorkerDevice] = useState<'webgpu' | 'wasm' | null>(null);
  const [providerHealth, setProviderHealth] = useState<ProviderHealthStatus | null>(null);
  const [userKeys, setUserKeys] = useState<UserApiKeys>(initialStored.keys);
  const [localModelConfig, setLocalModelConfig] = useState<LocalModelConfig>(initialLocalModel);
  const [rememberKeys, setRememberKeys] = useState<boolean>(initialStored.remember);

  const [graphData, setGraphData] = useState<EvidenceGalaxyGraph>({
    nodes: [],
    links: [],
    available_years: [],
    total_facts: 0,
    corroboration_count: 0,
    contradiction_count: 0,
    unresolved_count: 0,
  });
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [facts, setFacts] = useState<CanonicalFact[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [disagreements, setDisagreements] = useState<ParserDisagreement[]>([]);

  const [factAId, setFactAId] = useState<string>('');
  const [factBId, setFactBId] = useState<string>('');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [workbenchDocId, setWorkbenchDocId] = useState<string>(STARTER_DOCUMENTS[0].id);
  const [workbenchPage, setWorkbenchPage] = useState<number>(STARTER_DOCUMENTS[0].targetPages[0] || 1);

  const [proofTarget, setProofTarget] = useState<ProofTarget | null>(null);
  const [cmdkOpen, setCmdkOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [pendingQuery, setPendingQuery] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<string[]>([]);

  const pushNotification = useCallback((msg: string) => {
    setNotifications((prev) => [msg, ...prev].slice(0, 8));
  }, []);

  const refreshProviders = useCallback(async () => {
    try {
      const res = await fetch('/api/health/providers');
      if (res.ok) {
        setProviderHealth((await res.json()) as ProviderHealthStatus);
      }
    } catch {
      // Ignore transient failure
    }
  }, []);

  const refreshCorpus = useCallback(
    async (yearFilter: number | null = selectedYear) => {
      try {
        const graphUrl =
          yearFilter !== null ? `/api/galaxy/graph?max_year=${yearFilter}` : '/api/galaxy/graph';
        const [hRes, gRes, fRes, dRes, disRes] = await Promise.all([
          fetch('/health'),
          fetch(graphUrl),
          fetch('/api/facts'),
          fetch('/api/documents'),
          fetch('/api/disagreements'),
        ]);

        setApiOnline(hRes.ok);
        if (gRes.ok) {
          const loadedGraph = (await gRes.json()) as EvidenceGalaxyGraph;
          setGraphData(loadedGraph);
          if (fRes.ok) {
            const loadedFacts = (await fRes.json()) as CanonicalFact[];
            setFacts(loadedFacts);
            const factIdSet = new Set(loadedFacts.map((f) => f.fact_id));
            const firstPair = loadedGraph.links.find((l) => {
              const s = typeof l.source === 'string' ? l.source : l.source?.id;
              const t = typeof l.target === 'string' ? l.target : l.target?.id;
              return s && t && factIdSet.has(s) && factIdSet.has(t);
            });
            setFactAId((prev) =>
              prev && factIdSet.has(prev)
                ? prev
                : firstPair
                  ? typeof firstPair.source === 'string'
                    ? firstPair.source
                    : firstPair.source.id
                  : loadedFacts[0]?.fact_id || '',
            );
            setFactBId((prev) =>
              prev && factIdSet.has(prev)
                ? prev
                : firstPair
                  ? typeof firstPair.target === 'string'
                    ? firstPair.target
                    : firstPair.target.id
                  : loadedFacts[1]?.fact_id || loadedFacts[0]?.fact_id || '',
            );
          }
        } else if (fRes.ok) {
          setFacts((await fRes.json()) as CanonicalFact[]);
        }
        if (dRes.ok) setDocuments((await dRes.json()) as DocumentRecord[]);
        if (disRes.ok) setDisagreements((await disRes.json()) as ParserDisagreement[]);
      } catch {
        setApiOnline(false);
      }
    },
    [selectedYear],
  );

  useEffect(() => {
    let cancelled = false;
    const graphUrl =
      selectedYear !== null ? `/api/galaxy/graph?max_year=${selectedYear}` : '/api/galaxy/graph';
    Promise.all([
      fetch('/health'),
      fetch(graphUrl),
      fetch('/api/facts'),
      fetch('/api/documents'),
      fetch('/api/disagreements'),
    ])
      .then(async ([hRes, gRes, fRes, dRes, disRes]) => {
        if (cancelled) return;
        setApiOnline(hRes.ok);
        if (gRes.ok) {
          const loadedGraph = (await gRes.json()) as EvidenceGalaxyGraph;
          setGraphData(loadedGraph);
          if (fRes.ok) {
            const loadedFacts = (await fRes.json()) as CanonicalFact[];
            setFacts(loadedFacts);
            const factIdSet = new Set(loadedFacts.map((f) => f.fact_id));
            const firstPair = loadedGraph.links.find((l) => {
              const s = typeof l.source === 'string' ? l.source : l.source?.id;
              const t = typeof l.target === 'string' ? l.target : l.target?.id;
              return s && t && factIdSet.has(s) && factIdSet.has(t);
            });
            setFactAId((prev) =>
              prev && factIdSet.has(prev)
                ? prev
                : firstPair
                  ? typeof firstPair.source === 'string'
                    ? firstPair.source
                    : firstPair.source.id
                  : loadedFacts[0]?.fact_id || '',
            );
            setFactBId((prev) =>
              prev && factIdSet.has(prev)
                ? prev
                : firstPair
                  ? typeof firstPair.target === 'string'
                    ? firstPair.target
                    : firstPair.target.id
                  : loadedFacts[1]?.fact_id || loadedFacts[0]?.fact_id || '',
            );
          }
        } else if (fRes.ok) {
          setFacts((await fRes.json()) as CanonicalFact[]);
        }
        if (dRes.ok) setDocuments((await dRes.json()) as DocumentRecord[]);
        if (disRes.ok) setDisagreements((await disRes.json()) as ParserDisagreement[]);
      })
      .catch(() => {
        if (!cancelled) setApiOnline(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedYear]);

  useEffect(() => {
    let cancelled = false;
    const syncStoredKeys = async () => {
      if (initialStored.keys.cerebras || initialStored.keys.groq || initialStored.keys.gemini) {
        await fetch('/api/health/runtime-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(initialStored.keys),
        }).catch(() => {});
      }
      if (initialLocalModel.endpoint || initialLocalModel.model) {
        await fetch('/api/health/local-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpoint: initialLocalModel.endpoint,
            model: initialLocalModel.model,
            api_key: initialLocalModel.apiKey,
          }),
        }).catch(() => {});
      }
      const res = await fetch('/api/health/providers').catch(() => null);
      if (res && res.ok && !cancelled) {
        setProviderHealth((await res.json()) as ProviderHealthStatus);
      }
    };
    void syncStoredKeys();

    clientAi
      .probe()
      .then((info) => {
        if (!cancelled) setWorkerDevice(info.device);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [initialStored, initialLocalModel]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdkOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setSettingsOpen(false);
        setCmdkOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const totalPagesByDoc = useMemo(() => {
    const map: Record<string, number> = {};
    documents.forEach((d) => {
      map[d.document_id] = d.total_pages;
    });
    return map;
  }, [documents]);

  const activeKeyCount = useMemo(() => {
    if (!providerHealth) return 0;
    return (
      (providerHealth.active_cerebras_keys || 0) +
      (providerHealth.active_groq_keys || 0) +
      (providerHealth.active_gemini_keys || 0)
    );
  }, [providerHealth]);

  const handleToggleOffline = useCallback(
    async (offline: boolean) => {
      const res = await fetch('/api/health/privacy-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: offline }),
      });
      if (res.ok) await refreshProviders();
    },
    [refreshProviders],
  );

  const handleReloadEnv = useCallback(async () => {
    const res = await fetch('/api/health/reload-env', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as { status?: ProviderHealthStatus };
      if (data.status) setProviderHealth(data.status);
    }
  }, []);

  const handleSaveUserKeys = useCallback(async (keys: UserApiKeys, remember: boolean) => {
    setUserKeys(keys);
    setRememberKeys(remember);
    if (remember) {
      localStorage.setItem(LS_KEYS_STORAGE, JSON.stringify(keys));
    } else {
      localStorage.removeItem(LS_KEYS_STORAGE);
    }
    const res = await fetch('/api/health/runtime-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(keys),
    });
    if (res.ok) {
      setProviderHealth((await res.json()) as ProviderHealthStatus);
    }
  }, []);

  const handleClearUserKeys = useCallback(async () => {
    setUserKeys({ cerebras: '', groq: '', gemini: '' });
    setRememberKeys(false);
    localStorage.removeItem(LS_KEYS_STORAGE);
    const res = await fetch('/api/health/runtime-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clear: true }),
    });
    if (res.ok) {
      setProviderHealth((await res.json()) as ProviderHealthStatus);
    }
  }, []);

  const handleSaveLocalConfig = useCallback(async (cfg: LocalModelConfig) => {
    setLocalModelConfig(cfg);
    try {
      localStorage.setItem(LS_LOCAL_MODEL_STORAGE, JSON.stringify(cfg));
    } catch {
      // ignore storage quota
    }
    const res = await fetch('/api/health/local-model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: cfg.endpoint,
        model: cfg.model,
        api_key: cfg.apiKey,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { status?: ProviderHealthStatus };
      if (data.status) setProviderHealth(data.status);
    }
  }, []);

  const handleTestLocalConfig = useCallback(
    async (cfg: LocalModelConfig): Promise<LocalProbeResult> => {
      const res = await fetch('/api/health/local-model/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: cfg.endpoint,
          model: cfg.model,
          api_key: cfg.apiKey,
        }),
      });
      if (!res.ok) {
        return {
          reachable: false,
          endpoint: cfg.endpoint,
          selected_model: cfg.model,
          models: [],
          error: `HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        probe: LocalProbeResult;
        status?: ProviderHealthStatus;
      };
      if (data.status) setProviderHealth(data.status);
      return data.probe;
    },
    [],
  );

  const handleChangeSelectedDocIds = useCallback(
    (nextIds: string[]) => {
      setSelectedDocIds(nextIds);
      if (nextIds.length > 0 && !nextIds.includes(workbenchDocId)) {
        const firstId = nextIds[0];
        const starterMeta = STARTER_DOCUMENTS.find((s) => s.id === firstId);
        setWorkbenchDocId(firstId);
        setWorkbenchPage(starterMeta?.targetPages[0] || 1);
      }
    },
    [workbenchDocId],
  );

  const handleOpenProof = useCallback(
    (
      docId: string,
      page: number,
      title?: string,
      quote?: string,
      bbox?: BoundingBoxHint | null,
    ) => {
      setProofTarget({ docId, page, title, quote, bbox: bbox || null });
    },
    [],
  );

  const handleOpenWorkbench = useCallback((docId: string, page: number) => {
    setWorkbenchDocId(docId);
    setWorkbenchPage(page);
    setActiveTab('workbench');
  }, []);

  const handleInspectFactInGraph = useCallback(
    (targetFactId: string) => {
      const edge = graphData.links.find((l) => {
        const s = typeof l.source === 'string' ? l.source : l.source?.id;
        const t = typeof l.target === 'string' ? l.target : l.target?.id;
        return s === targetFactId || t === targetFactId;
      });
      if (edge) {
        const s = typeof edge.source === 'string' ? edge.source : edge.source.id;
        const t = typeof edge.target === 'string' ? edge.target : edge.target.id;
        const neighbor = s === targetFactId ? t : s;
        if (facts.some((f) => f.fact_id === neighbor)) {
          setFactAId(targetFactId);
          setFactBId(neighbor);
          setActiveTab('graph');
          return;
        }
      }
      setFactAId(targetFactId);
      setActiveTab('graph');
    },
    [graphData.links, facts],
  );

  const handleInspectCasePair = useCallback(
    (caseQueryOrKeyword: string, fallbackA: string, fallbackB: string) => {
      const kw = caseQueryOrKeyword.toLowerCase();
      const stem = kw.includes('cpi') ? 'cpi' : kw.includes('gdp') ? 'gdp' : 'ebitda';
      const matchingFacts = facts.filter(
        (f) =>
          f.predicate.name.toLowerCase().includes(stem) ||
          f.provenance.raw_snippet.toLowerCase().includes(stem),
      );
      if (matchingFacts.length >= 2) {
        const docA = matchingFacts[0];
        const docB =
          matchingFacts.find((m) => m.provenance.document_id !== docA.provenance.document_id) ||
          matchingFacts[1];
        setFactAId(docA.fact_id);
        setFactBId(docB.fact_id);
      } else if (facts.length >= 2) {
        setFactAId(facts[0].fact_id);
        setFactBId(facts[1].fact_id);
      } else {
        setFactAId(fallbackA);
        setFactBId(fallbackB);
      }
      setActiveTab('graph');
    },
    [facts],
  );

  const handleRunBenchmarkCase = useCallback((bench: BenchmarkCase) => {
    setPendingQuery(bench.query);
    setActiveTab('verify');
  }, []);

  return (
    <div className="app-shell">
      <Navbar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        apiOnline={apiOnline}
        privacyMode={Boolean(providerHealth?.privacy_mode)}
        activeKeyCount={activeKeyCount}
        workerDevice={workerDevice}
        notifications={notifications}
        onOpenCommandPalette={() => setCmdkOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onTogglePrivacyQuick={() => void handleToggleOffline(!providerHealth?.privacy_mode)}
      />

      <main className="app-viewport">
        {activeTab === 'verify' && (
          <VerifyAskView
            documents={documents}
            selectedDocIds={selectedDocIds}
            onChangeSelectedDocIds={handleChangeSelectedDocIds}
            userKeys={userKeys}
            privacyMode={Boolean(providerHealth?.privacy_mode)}
            onCorpusChanged={() => refreshCorpus(selectedYear)}
            onNotify={pushNotification}
            onOpenProof={handleOpenProof}
            onNavigateTab={setActiveTab}
            onInspectCasePair={handleInspectCasePair}
            onOpenSettings={() => setSettingsOpen(true)}
            pendingQuery={pendingQuery}
            onConsumePendingQuery={() => setPendingQuery(null)}
          />
        )}

        {activeTab === 'workbench' && (
          <WorkbenchView
            documents={documents}
            selectedDocIds={selectedDocIds}
            facts={facts}
            disagreements={disagreements}
            selectedDocId={
              selectedDocIds.length > 0 && !selectedDocIds.includes(workbenchDocId)
                ? selectedDocIds[0]
                : workbenchDocId
            }
            selectedPage={workbenchPage}
            onSelectDoc={(docId, pg) => {
              setWorkbenchDocId(docId);
              setWorkbenchPage(pg ?? 1);
            }}
            onSelectPage={setWorkbenchPage}
            onInspectFactInGraph={handleInspectFactInGraph}
          />
        )}

        {activeTab === 'graph' && (
          <EvidenceGraphView
            graphData={graphData}
            facts={facts}
            selectedDocIds={selectedDocIds}
            selectedYear={selectedYear}
            onYearChange={setSelectedYear}
            factAId={factAId}
            factBId={factBId}
            onSelectPair={(fA, fB) => {
              setFactAId(fA);
              setFactBId(fB);
            }}
            onOpenProof={handleOpenProof}
          />
        )}

        {activeTab === 'lab' && (
          <ModelLabView
            providerHealth={providerHealth}
            onRefreshProviderHealth={refreshProviders}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}
      </main>

      <ProofDrawer
        target={proofTarget}
        totalPagesByDoc={totalPagesByDoc}
        onClose={() => setProofTarget(null)}
        onPageChange={(nextPg) =>
          setProofTarget((prev) => (prev ? { ...prev, page: nextPg, bbox: null } : null))
        }
        onOpenWorkbench={handleOpenWorkbench}
      />

      <CommandPalette
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        documents={documents}
        facts={facts}
        disagreements={disagreements}
        onNavigateTab={setActiveTab}
        onOpenProof={handleOpenProof}
        onRunBenchmarkCase={handleRunBenchmarkCase}
        onInspectFact={handleInspectFactInGraph}
      />

      <ProviderSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        providerHealth={providerHealth}
        userKeys={userKeys}
        localConfig={localModelConfig}
        rememberInBrowser={rememberKeys}
        onSaveUserKeys={handleSaveUserKeys}
        onClearUserKeys={handleClearUserKeys}
        onSaveLocalConfig={handleSaveLocalConfig}
        onTestLocalConfig={handleTestLocalConfig}
        onReloadEnv={handleReloadEnv}
        onToggleOffline={handleToggleOffline}
      />
    </div>
  );
}

export default App;
