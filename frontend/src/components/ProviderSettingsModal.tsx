import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Search,
  Shield,
  X,
} from 'lucide-react';
import type { ProviderHealthStatus } from '../types';

export interface UserApiKeys {
  cerebras: string;
  groq: string;
  gemini: string;
}

export interface LocalModelConfig {
  endpoint: string;
  model: string;
  apiKey: string;
}

export interface LocalProbeResult {
  reachable: boolean;
  endpoint: string;
  selected_model: string;
  models: string[];
  error: string | null;
}

const LOCAL_PRESETS = [
  { label: 'Ollama (:11434)', endpoint: 'http://localhost:11434/v1', model: 'llama3.2:3b' },
  { label: 'LM Studio (:1234)', endpoint: 'http://localhost:1234/v1', model: 'local-model' },
  { label: 'llama.cpp (:8080)', endpoint: 'http://localhost:8080/v1', model: 'gpt-3.5-turbo' },
  { label: 'vLLM (:8000)', endpoint: 'http://localhost:8000/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
];

interface ProviderSettingsModalProps {
  open: boolean;
  onClose: () => void;
  providerHealth: ProviderHealthStatus | null;
  userKeys: UserApiKeys;
  localConfig: LocalModelConfig;
  rememberInBrowser: boolean;
  onSaveUserKeys: (keys: UserApiKeys, remember: boolean) => Promise<void>;
  onClearUserKeys: () => Promise<void>;
  onSaveLocalConfig: (cfg: LocalModelConfig) => Promise<void>;
  onTestLocalConfig: (cfg: LocalModelConfig) => Promise<LocalProbeResult>;
  onReloadEnv: () => Promise<void>;
  onToggleOffline: (offline: boolean) => Promise<void>;
}

export const ProviderSettingsModal: React.FC<ProviderSettingsModalProps> = ({
  open,
  onClose,
  providerHealth,
  userKeys,
  localConfig,
  rememberInBrowser,
  onSaveUserKeys,
  onClearUserKeys,
  onSaveLocalConfig,
  onTestLocalConfig,
  onReloadEnv,
  onToggleOffline,
}) => {
  const [cerebras, setCerebras] = useState(userKeys.cerebras);
  const [groq, setGroq] = useState(userKeys.groq);
  const [gemini, setGemini] = useState(userKeys.gemini);
  const [remember, setRemember] = useState(rememberInBrowser);

  const [localEndpoint, setLocalEndpoint] = useState(
    localConfig.endpoint || providerHealth?.local_config?.endpoint || 'http://localhost:11434/v1',
  );
  const [localModelName, setLocalModelName] = useState(
    localConfig.model || providerHealth?.local_config?.model || 'llama3.2:3b',
  );
  const [localApiKey, setLocalApiKey] = useState(localConfig.apiKey || '');
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [localFeedback, setLocalFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!open) return null;

  const isOffline = Boolean(providerHealth?.privacy_mode);
  const totalKeys =
    (providerHealth?.active_cerebras_keys || 0) +
    (providerHealth?.active_groq_keys || 0) +
    (providerHealth?.active_gemini_keys || 0);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save');
    setFeedback(null);
    try {
      await onSaveUserKeys(
        { cerebras: cerebras.trim(), groq: groq.trim(), gemini: gemini.trim() },
        remember,
      );
      setFeedback('Runtime API keys updated for this session.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveLocal = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('local_save');
    setLocalFeedback(null);
    try {
      const cleaned: LocalModelConfig = {
        endpoint: localEndpoint.trim() || 'http://localhost:11434/v1',
        model: localModelName.trim() || 'llama3.2:3b',
        apiKey: localApiKey.trim(),
      };
      await onSaveLocalConfig(cleaned);
      const probe = await onTestLocalConfig(cleaned);
      setDiscoveredModels(probe.models || []);
      if (probe.reachable) {
        setLocalFeedback({
          ok: true,
          msg: `Saved & connected to ${cleaned.model} (${probe.models.length} local model${probe.models.length === 1 ? '' : 's'} detected).`,
        });
      } else {
        setLocalFeedback({
          ok: true,
          msg: `Saved "${cleaned.model}" at ${cleaned.endpoint}. Server currently offline — extractive synthesis will act as backup until your local server starts.`,
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDetectLocal = async () => {
    setBusyAction('local_probe');
    setLocalFeedback(null);
    try {
      const cleaned: LocalModelConfig = {
        endpoint: localEndpoint.trim() || 'http://localhost:11434/v1',
        model: localModelName.trim() || 'llama3.2:3b',
        apiKey: localApiKey.trim(),
      };
      const probe = await onTestLocalConfig(cleaned);
      setDiscoveredModels(probe.models || []);
      if (probe.reachable) {
        if (probe.models.length > 0 && !probe.models.includes(cleaned.model)) {
          setLocalModelName(probe.models[0]);
        }
        setLocalFeedback({
          ok: true,
          msg:
            probe.models.length > 0
              ? `Connected! Discovered ${probe.models.length} model(s). Click any chip below or Save Local Model.`
              : `Endpoint reachable at ${probe.endpoint}, but no model tags listed.`,
        });
      } else {
        setLocalFeedback({
          ok: false,
          msg: `Could not reach ${cleaned.endpoint} (${probe.error || 'connection refused'}). Make sure Ollama, LM Studio, or llama.cpp is running.`,
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleReloadEnvClick = async () => {
    setBusyAction('reload');
    setFeedback(null);
    try {
      await onReloadEnv();
      setFeedback('Reloaded `.env` keys from disk.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClear = async () => {
    setBusyAction('clear');
    setFeedback(null);
    try {
      setCerebras('');
      setGroq('');
      setGemini('');
      await onClearUserKeys();
      setFeedback('Cleared custom browser & session keys.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleModeSwitch = async (offline: boolean) => {
    setBusyAction('mode');
    setFeedback(null);
    try {
      await onToggleOffline(offline);
      setFeedback(
        offline
          ? `Offline mode active: routes exclusively to your local model (${localModelName || 'llama3.2:3b'}) with extractive backup.`
          : 'Online mode active: uses configured cloud LLM keys with automatic local/offline fallback if requests fail.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="provider-settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div className="modal-title-row">
            <KeyRound size={17} aria-hidden="true" />
            <h2 id="provider-settings-title">LLM Providers &amp; Local Offline Model</h2>
          </div>
          <button
            type="button"
            className="icon-btn-subtle"
            onClick={onClose}
            aria-label="Close provider settings"
          >
            <X size={16} />
          </button>
        </div>

        {/* Mode Toggle Card */}
        <div className="mode-toggle-box">
          <div>
            <strong>{isOffline ? 'Offline Mode (Local Only)' : 'Online LLM Routing'}</strong>
            <span className="muted-caption">
              {isOffline
                ? `Cloud APIs blocked. Routes to local "${providerHealth?.local_config?.model || localModelName}" with deterministic backup.`
                : `Active cloud keys: ${totalKeys} configured. Falls back to your local model or offline synthesis if cloud calls fail.`}
            </span>
          </div>
          <div className="mode-btn-pair">
            <button
              type="button"
              className={`btn-toggle-sm ${!isOffline ? 'active' : ''}`}
              disabled={busyAction !== null}
              onClick={() => void handleModeSwitch(false)}
            >
              <Power size={13} aria-hidden="true" />
              <span>Online</span>
            </button>
            <button
              type="button"
              className={`btn-toggle-sm ${isOffline ? 'active' : ''}`}
              disabled={busyAction !== null}
              onClick={() => void handleModeSwitch(true)}
            >
              <Shield size={13} aria-hidden="true" />
              <span>Offline</span>
            </button>
          </div>
        </div>

        {/* Local / Offline Custom Model Section */}
        <form className="local-model-box" onSubmit={handleSaveLocal}>
          <div className="local-model-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
              <Cpu size={15} style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <strong>Custom Local / Offline Model</strong>
            </div>
            <span
              className={`status-pill ${
                providerHealth?.providers?.local_ollama?.status === 'HEALTHY' ||
                providerHealth?.providers?.local_ollama?.status === 'READY'
                  ? 'emerald'
                  : 'amber'
              }`}
            >
              {providerHealth?.providers?.local_ollama?.status || 'STANDBY'}
            </span>
          </div>

          <span className="muted-caption">
            Point to Ollama, LM Studio, llama.cpp, vLLM, or any OpenAI-compatible local server.
          </span>

          <div className="preset-chip-row">
            {LOCAL_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`preset-chip ${localEndpoint.trim() === preset.endpoint ? 'active' : ''}`}
                onClick={() => {
                  setLocalEndpoint(preset.endpoint);
                  setLocalModelName(preset.model);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="local-fields-grid">
            <div className="field-group">
              <label htmlFor="local-endpoint-input">Server Base URL</label>
              <input
                id="local-endpoint-input"
                type="text"
                className="text-input"
                spellCheck={false}
                placeholder="http://localhost:11434/v1"
                value={localEndpoint}
                onChange={(e) => setLocalEndpoint(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="local-model-input">Local Model ID</label>
              <input
                id="local-model-input"
                type="text"
                list="discovered-local-models"
                className="text-input"
                spellCheck={false}
                placeholder="llama3.2:3b, qwen2.5:7b, mistral…"
                value={localModelName}
                onChange={(e) => setLocalModelName(e.target.value)}
              />
              <datalist id="discovered-local-models">
                {discoveredModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="local-apikey-input">Local Auth Token (optional — for vLLM / Open WebUI)</label>
            <input
              id="local-apikey-input"
              type="password"
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="Leave blank for standard Ollama / LM Studio"
              value={localApiKey}
              onChange={(e) => setLocalApiKey(e.target.value)}
            />
          </div>

          {discoveredModels.length > 0 && (
            <div className="discovered-models-row">
              {discoveredModels.slice(0, 8).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`preset-chip ${localModelName.trim() === m ? 'active' : ''}`}
                  onClick={() => setLocalModelName(m)}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {localFeedback && (
            <div
              className={localFeedback.ok ? 'success-banner' : 'error-banner'}
              role="status"
              aria-live="polite"
            >
              {localFeedback.ok && <CheckCircle2 size={14} aria-hidden="true" />}
              <span>{localFeedback.msg}</span>
            </div>
          )}

          <div className="modal-actions-foot">
            <button
              type="button"
              className="btn-ghost-sm"
              disabled={busyAction !== null}
              onClick={() => void handleDetectLocal()}
            >
              {busyAction === 'local_probe' ? (
                <Loader2 size={13} className="spin" aria-hidden="true" />
              ) : (
                <Search size={13} aria-hidden="true" />
              )}
              <span>Detect Local Models</span>
            </button>
            <button
              type="submit"
              className="btn-primary-sm"
              disabled={busyAction !== null}
            >
              {busyAction === 'local_save' && (
                <Loader2 size={13} className="spin" aria-hidden="true" />
              )}
              <span>Save Local Model</span>
            </button>
          </div>
        </form>

        {/* Live Environment Status */}
        <div className="provider-status-grid">
          <div className="provider-cell">
            <span>Cerebras</span>
            <strong className="mono-num">{providerHealth?.active_cerebras_keys || 0} keys</strong>
            <span className="muted-caption">
              {providerHealth?.providers?.cerebras?.status || 'Unknown'}
            </span>
          </div>
          <div className="provider-cell">
            <span>Groq</span>
            <strong className="mono-num">{providerHealth?.active_groq_keys || 0} keys</strong>
            <span className="muted-caption">
              {providerHealth?.providers?.groq?.status || 'Unknown'}
            </span>
          </div>
          <div className="provider-cell">
            <span>Gemini</span>
            <strong className="mono-num">{providerHealth?.active_gemini_keys || 0} keys</strong>
            <span className="muted-caption">
              {providerHealth?.providers?.gemini?.status || 'Unknown'}
            </span>
          </div>
        </div>

        <div className="env-reload-row">
          <span className="muted-caption">
            Edited <code>.env</code>? Reload cloud keys without restarting the backend.
          </span>
          <button
            type="button"
            className="btn-ghost-sm"
            disabled={busyAction !== null}
            onClick={() => void handleReloadEnvClick()}
          >
            {busyAction === 'reload' ? (
              <Loader2 size={13} className="spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={13} aria-hidden="true" />
            )}
            <span>Reload .env</span>
          </button>
        </div>

        {/* User-supplied keys form */}
        <form className="keys-form" onSubmit={handleApply}>
          <div className="field-group">
            <label htmlFor="key-cerebras">Your Cerebras API Key (optional)</label>
            <input
              id="key-cerebras"
              type="password"
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="csk-…"
              value={cerebras}
              onChange={(e) => setCerebras(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label htmlFor="key-groq">Your Groq API Key (optional)</label>
            <input
              id="key-groq"
              type="password"
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="gsk_…"
              value={groq}
              onChange={(e) => setGroq(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label htmlFor="key-gemini">Your Gemini API Key (optional)</label>
            <input
              id="key-gemini"
              type="password"
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="AIza…"
              value={gemini}
              onChange={(e) => setGemini(e.target.value)}
            />
          </div>

          <label className="check-row" htmlFor="remember-keys-browser">
            <input
              id="remember-keys-browser"
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>Remember cloud keys in this browser across reloads</span>
          </label>

          {feedback && (
            <div className="success-banner" role="status" aria-live="polite">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{feedback}</span>
            </div>
          )}

          <div className="modal-actions-foot">
            <button
              type="button"
              className="btn-ghost-sm"
              disabled={busyAction !== null}
              onClick={() => void handleClear()}
            >
              Clear Custom Keys
            </button>
            <button
              type="submit"
              className="btn-primary-sm"
              disabled={busyAction !== null}
            >
              {busyAction === 'save' && <Loader2 size={13} className="spin" aria-hidden="true" />}
              <span>Save API Keys</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
