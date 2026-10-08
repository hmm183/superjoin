import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Cpu,
  Database,
  Loader2,
  RefreshCw,
  Shield,
  Zap,
} from 'lucide-react';
import { clientAi, type ClientAiStatus } from '../lib/clientAiClient';
import type { ActiveLearningItem, EvaluationReport, ProviderHealthStatus } from '../types';

interface ModelLabViewProps {
  providerHealth: ProviderHealthStatus | null;
  onRefreshProviderHealth: () => Promise<void> | void;
  onOpenSettings?: () => void;
}

export const ModelLabView: React.FC<ModelLabViewProps> = ({
  providerHealth,
  onRefreshProviderHealth,
  onOpenSettings,
}) => {
  const [subTab, setSubTab] = useState<'engine' | 'metrics' | 'active_learning' | 'taxonomy'>('engine');
  const [report, setReport] = useState<EvaluationReport | null>(null);
  const [queue, setQueue] = useState<ActiveLearningItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [probeInfo, setProbeInfo] = useState<{
    device: 'webgpu' | 'wasm';
    ocrLoaded: boolean;
    embedLoaded: boolean;
  } | null>(null);
  const [workerStatus, setWorkerStatus] = useState<ClientAiStatus | null>(null);
  const [warmingOcr, setWarmingOcr] = useState(false);
  const [warmingEmbed, setWarmingEmbed] = useState(false);
  const [togglingPrivacy, setTogglingPrivacy] = useState(false);

  const reloadEvalMetrics = async () => {
    setLoading(true);
    try {
      const [evRes, qRes] = await Promise.all([
        fetch('/api/ml/eval'),
        fetch('/api/ml/active-learning/queue'),
      ]);
      if (evRes.ok) {
        setReport((await evRes.json()) as EvaluationReport);
      }
      if (qRes.ok) {
        setQueue((await qRes.json()) as ActiveLearningItem[]);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch('/api/ml/eval'), fetch('/api/ml/active-learning/queue')])
      .then(async ([evRes, qRes]) => {
        if (cancelled) return;
        if (evRes.ok) setReport((await evRes.json()) as EvaluationReport);
        if (qRes.ok) setQueue((await qRes.json()) as ActiveLearningItem[]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const unsub = clientAi.subscribe((st) => setWorkerStatus(st));
    clientAi
      .probe()
      .then((info) => {
        if (!cancelled) setProbeInfo(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const handleWarmupOcr = async () => {
    setWarmingOcr(true);
    setActionMsg(null);
    try {
      const res = await clientAi.warmupOcr();
      const info = await clientAi.probe();
      setProbeInfo(info);
      setActionMsg(`Xenova/trocr-small-printed cached in IndexedDB (${res.device.toUpperCase()}).`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to warm up TrOCR');
    } finally {
      setWarmingOcr(false);
    }
  };

  const handleWarmupEmbed = async () => {
    setWarmingEmbed(true);
    setActionMsg(null);
    try {
      const res = await clientAi.warmupEmbed();
      const info = await clientAi.probe();
      setProbeInfo(info);
      setActionMsg(`Xenova/all-MiniLM-L6-v2 cached locally (${res.device.toUpperCase()}).`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to warm up MiniLM');
    } finally {
      setWarmingEmbed(false);
    }
  };

  const handleTogglePrivacy = async (enabled: boolean) => {
    setTogglingPrivacy(true);
    try {
      await fetch('/api/health/privacy-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      await onRefreshProviderHealth();
    } finally {
      setTogglingPrivacy(false);
    }
  };

  const handleAdjudicate = async (queueId: string, label: string) => {
    await fetch('/api/ml/active-learning/adjudicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queue_id: queueId, human_label: label }),
    });
    setQueue((prev) => prev.filter((item) => item.queue_id !== queueId));
    setActionMsg(`Label "${label}" recorded into incremental feedback buffer.`);
  };

  const handleRetrain = async () => {
    setRetraining(true);
    setActionMsg(null);
    try {
      const res = await fetch('/api/ml/active-learning/retrain', { method: 'POST' });
      const data = await res.json();
      setActionMsg(
        `Retrained model -> Accuracy ${Math.round((data.accuracy || 0) * 100)}% (delta +${((data.accuracy_improvement || 0) * 100).toFixed(1)}%).`,
      );
      await reloadEvalMetrics();
    } finally {
      setRetraining(false);
    }
  };

  return (
    <div className="lab-page">
      <header className="desk-header">
        <div>
          <h1 className="desk-title">Model Lab, Client ONNX Worker & Active Learning</h1>
          <p className="desk-subtitle">
            Manage browser-resident WebGPU/WASM inference models, inspect gold-set F1 scores, and
            adjudicate uncertain graph edges.
          </p>
        </div>

        <button
          type="button"
          className="btn-primary-md"
          disabled={retraining}
          onClick={handleRetrain}
        >
          {retraining ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          <span>{retraining ? 'Retraining...' : 'Trigger Incremental Retrain'}</span>
        </button>
      </header>

      <div className="segmented-tabs wide">
        <button
          type="button"
          className={`seg-btn ${subTab === 'engine' ? 'active' : ''}`}
          onClick={() => setSubTab('engine')}
        >
          <Cpu size={13} />
          <span>Client Edge Engine & Privacy</span>
        </button>
        <button
          type="button"
          className={`seg-btn ${subTab === 'metrics' ? 'active' : ''}`}
          onClick={() => setSubTab('metrics')}
        >
          <BarChart3 size={13} />
          <span>Benchmark Metrics</span>
        </button>
        <button
          type="button"
          className={`seg-btn ${subTab === 'active_learning' ? 'active' : ''}`}
          onClick={() => setSubTab('active_learning')}
        >
          <Zap size={13} />
          <span>Active Learning Queue ({queue.length})</span>
        </button>
        <button
          type="button"
          className={`seg-btn ${subTab === 'taxonomy' ? 'active' : ''}`}
          onClick={() => setSubTab('taxonomy')}
        >
          <Activity size={13} />
          <span>Error Taxonomy</span>
        </button>
      </div>

      {actionMsg && (
        <div className="success-banner">
          <CheckCircle2 size={14} />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* 1. CLIENT EDGE ENGINE & SERVER TELEMETRY */}
      {subTab === 'engine' && (
        <div className="lab-grid-two">
          <section className="panel-card">
            <div className="card-header-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Cpu size={16} style={{ color: 'var(--accent-cyan)' }} />
                <h2 className="card-heading">Browser ONNX Web Worker</h2>
              </div>
              <span className="status-pill emerald">
                {probeInfo ? probeInfo.device.toUpperCase() : 'PROBING...'}
              </span>
            </div>

            <p className="muted-caption" style={{ marginBottom: '14px' }}>
              Models execute inside your browser via `@huggingface/transformers` and cache weights
              in IndexedDB (`useBrowserCache = true`). No document PDFs leave the device during OCR
              or semantic vector indexing.
            </p>

            <div className="engine-rows">
              <div className="engine-row">
                <div>
                  <strong>OCR Reader (`Xenova/trocr-small-printed`)</strong>
                  <span className="muted-caption">
                    Status: {probeInfo?.ocrLoaded ? 'Loaded in memory' : 'Lazy / IndexedDB'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-accent-sm"
                  disabled={warmingOcr}
                  onClick={handleWarmupOcr}
                >
                  {warmingOcr ? <Loader2 size={13} className="spin" /> : <Database size={13} />}
                  <span>{warmingOcr ? 'Caching...' : 'Pre-cache TrOCR'}</span>
                </button>
              </div>

              <div className="engine-row">
                <div>
                  <strong>Semantic Embedder (`Xenova/all-MiniLM-L6-v2`)</strong>
                  <span className="muted-caption">
                    Status: {probeInfo?.embedLoaded ? 'Loaded in memory' : 'Lazy / IndexedDB'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-accent-sm"
                  disabled={warmingEmbed}
                  onClick={handleWarmupEmbed}
                >
                  {warmingEmbed ? <Loader2 size={13} className="spin" /> : <Database size={13} />}
                  <span>{warmingEmbed ? 'Caching...' : 'Pre-cache MiniLM'}</span>
                </button>
              </div>
            </div>

            {workerStatus && (
              <div className="worker-live-box">
                <div className="fact-row-head">
                  <span className="mono-badge">{workerStatus.phase}</span>
                  {workerStatus.progress !== undefined && (
                    <span className="mono-num">{Math.round(workerStatus.progress)}%</span>
                  )}
                </div>
                <p className="muted-caption" style={{ margin: '6px 0 0' }}>
                  {workerStatus.detail}
                </p>
              </div>
            )}
          </section>

          <section className="panel-card">
            <div className="card-header-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Shield size={16} style={{ color: 'var(--accent-amber)' }} />
                <h2 className="card-heading">Inference Routing & Privacy Guard</h2>
              </div>
              <button
                type="button"
                className={`btn-toggle-sm ${providerHealth?.privacy_mode ? 'active' : ''}`}
                disabled={togglingPrivacy}
                onClick={() => void handleTogglePrivacy(!providerHealth?.privacy_mode)}
              >
                {providerHealth?.privacy_mode ? 'Offline Deterministic ON' : 'Cloud Fallback Eligible'}
              </button>
            </div>

            {providerHealth ? (
              <div className="engine-rows">
                <div className="kv-row">
                  <span>Cerebras API Keys Configured</span>
                  <strong className="mono-num">{providerHealth.active_cerebras_keys}</strong>
                </div>
                <div className="kv-row">
                  <span>Gemini API Keys Configured</span>
                  <strong className="mono-num">{providerHealth.active_gemini_keys}</strong>
                </div>
                <div className="kv-row">
                  <span>Groq API Keys Configured</span>
                  <strong className="mono-num">{providerHealth.active_groq_keys}</strong>
                </div>
                {Object.entries(providerHealth.providers || {}).map(([name, info]) => (
                  <div key={name} className="kv-row">
                    <span>
                      {name} {info.model ? `(${info.model})` : ''}
                    </span>
                    <span className={`status-pill ${info.active ? 'emerald' : 'amber'}`}>
                      {info.status}
                    </span>
                  </div>
                ))}
                {providerHealth.local_config && (
                  <div className="kv-row">
                    <span>Local Endpoint</span>
                    <code className="mono-badge">{providerHealth.local_config.endpoint}</code>
                  </div>
                )}
              </div>
            ) : (
              <div className="empty-rail-note">Reading live provider status from `/api/health/providers`...</div>
            )}
            {onOpenSettings && (
              <div style={{ marginTop: '12px', display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn-ghost-sm" onClick={onOpenSettings}>
                  Configure Local / Offline Model &amp; Keys
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* 2. BENCHMARK METRICS */}
      {subTab === 'metrics' && (
        loading ? (
          <div className="panel-card empty-rail-note">Loading offline evaluation suite...</div>
        ) : report ? (
          <div className="result-stack">
            <div className="kpi-grid">
              <div className="kpi-card">
                <span>Overall Accuracy</span>
                <strong className="mono-num">{(report.overall_accuracy * 100).toFixed(1)}%</strong>
              </div>
              <div className="kpi-card">
                <span>Macro F1 Score</span>
                <strong className="mono-num" style={{ color: 'var(--accent-cyan)' }}>
                  {(report.macro_f1 * 100).toFixed(1)}%
                </strong>
              </div>
              <div className="kpi-card">
                <span>Entity Resolution F1</span>
                <strong className="mono-num">{(report.entity_resolution_f1 * 100).toFixed(1)}%</strong>
              </div>
              <div className="kpi-card">
                <span>Evidence Grounding</span>
                <strong className="mono-num" style={{ color: 'var(--accent-emerald)' }}>
                  {(report.evidence_grounding_rate * 100).toFixed(1)}%
                </strong>
              </div>
              <div className="kpi-card">
                <span>Hallucination Rate</span>
                <strong className="mono-num" style={{ color: 'var(--accent-amber)' }}>
                  {(report.hallucination_rate * 100).toFixed(1)}%
                </strong>
              </div>
              <div className="kpi-card">
                <span>Model Version</span>
                <strong className="mono-num">{report.model_version}</strong>
              </div>
            </div>

            <section className="panel-card">
              <h3 className="card-heading">Per-Class Relation F1 Breakdown</h3>
              <div className="class-f1-grid">
                {Object.entries(report.per_class_f1).map(([cls, score]) => (
                  <div key={cls} className="class-f1-row">
                    <span className="mono-num" style={{ fontSize: '12px' }}>
                      {cls}
                    </span>
                    <div className="vis-bar-track" style={{ width: '90px' }}>
                      <div
                        className="vis-bar-fill"
                        style={{
                          width: `${Math.round(score * 100)}%`,
                          background: score >= 0.65 ? 'var(--accent-emerald)' : 'var(--accent-cyan)',
                        }}
                      />
                    </div>
                    <strong className="mono-num" style={{ width: '40px', textAlign: 'right' }}>
                      {Math.round(score * 100)}%
                    </strong>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : null
      )}

      {/* 3. ACTIVE LEARNING QUEUE */}
      {subTab === 'active_learning' && (
        <div className="result-stack">
          {queue.length === 0 ? (
            <div className="panel-card empty-state-card">
              <CheckCircle2 size={32} style={{ color: 'var(--accent-emerald)' }} />
              <h3>Active Learning Queue Clear</h3>
              <p>All uncertain fact pairs have been adjudicated for incremental retraining.</p>
            </div>
          ) : (
            queue.map((item) => (
              <div key={item.queue_id} className="panel-card">
                <div className="fact-row-head">
                  <span className="status-pill amber">
                    Uncertainty {Math.round(item.uncertainty_score * 100)}% · Predicted{' '}
                    {item.predicted_class} ({Math.round(item.confidence * 100)}%)
                  </span>
                  <span className="mono-num" style={{ color: 'var(--ink-muted)' }}>
                    {item.queue_id}
                  </span>
                </div>
                <div className="pair-proof-grid" style={{ margin: '12px 0' }}>
                  <div className="proof-mini-card">
                    <span className="mono-badge">Fact A</span>
                    <strong>{item.fact_a_label}</strong>
                  </div>
                  <div className="proof-mini-card">
                    <span className="mono-badge">Fact B</span>
                    <strong>{item.fact_b_label}</strong>
                  </div>
                </div>
                <div className="case-actions">
                  {[
                    { code: 'CORROBORATES', label: 'Corroborates' },
                    { code: 'CONTEXTUAL_DIFFERENCE', label: 'Contextual Difference' },
                    { code: 'SCOPE_MISMATCH', label: 'Scope Mismatch' },
                    { code: 'GENUINE_CONTRADICTION', label: 'Genuine Contradiction' },
                  ].map((btn) => (
                    <button
                      key={btn.code}
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => void handleAdjudicate(item.queue_id, btn.code)}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. ERROR TAXONOMY */}
      {subTab === 'taxonomy' && report && (
        <div className="lab-grid-two">
          {Object.entries(report.error_taxonomy).map(([errKey, errData]) => (
            <div key={errKey} className="panel-card">
              <div className="fact-row-head" style={{ marginBottom: '8px' }}>
                <strong className="mono-num">{errKey.replace(/_/g, ' ')}</strong>
                <span className="status-pill rose">Incidence: {errData.count}</span>
              </div>
              <p style={{ fontSize: '13px', color: 'var(--ink-secondary)', margin: '0 0 12px' }}>
                {errData.description}
              </p>
              <div className="worker-live-box">
                <span className="mono-badge" style={{ color: 'var(--accent-emerald)' }}>
                  Architectural Mitigation
                </span>
                <p className="muted-caption" style={{ margin: '6px 0 0' }}>
                  {errData.mitigation}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
