import React, { useState } from 'react';
import {
  Bell,
  FileText,
  FlaskConical,
  MessageSquareText,
  Network,
  Search,
  Settings,
} from 'lucide-react';
import type { WorkspaceTab } from './CommandPalette';

interface NavbarProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  apiOnline: boolean;
  privacyMode: boolean;
  activeKeyCount: number;
  workerDevice: 'webgpu' | 'wasm' | null;
  notifications: string[];
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onTogglePrivacyQuick: () => void;
}

const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
  { id: 'verify', label: 'Ask & Report', icon: <MessageSquareText size={15} aria-hidden="true" /> },
  { id: 'workbench', label: 'PDF Viewer', icon: <FileText size={15} aria-hidden="true" /> },
  { id: 'graph', label: 'Evidence Graph', icon: <Network size={15} aria-hidden="true" /> },
  { id: 'lab', label: 'Models', icon: <FlaskConical size={15} aria-hidden="true" /> },
];

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onTabChange,
  apiOnline,
  privacyMode,
  activeKeyCount,
  workerDevice,
  notifications,
  onOpenCommandPalette,
  onOpenSettings,
  onTogglePrivacyQuick,
}) => {
  const [notifOpen, setNotifOpen] = useState(false);

  return (
    <header className="top-navbar">
      <div className="brand-cluster">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="brand-orbit-icon"
        >
          <circle cx="12" cy="12" r="9.5" stroke="#4F46E5" strokeWidth="1.5" strokeDasharray="3 2" />
          <circle cx="12" cy="12" r="4.5" fill="url(#eg-brand-grad)" />
          <circle cx="19" cy="7" r="2" fill="#6366F1" />
          <defs>
            <linearGradient id="eg-brand-grad" x1="7.5" y1="7.5" x2="16.5" y2="16.5">
              <stop offset="0%" stopColor="#4F46E5" />
              <stop offset="100%" stopColor="#7C3AED" />
            </linearGradient>
          </defs>
        </svg>
        <span className="brand-name">Evidence Galaxy</span>
      </div>

      <nav className="workspace-nav" aria-label="Primary workspaces">
        {WORKSPACE_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`ws-nav-btn ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>

      <div className="nav-telemetry-cluster">
        <button
          type="button"
          className="icon-btn-nav"
          onClick={onOpenCommandPalette}
          aria-label="Search corpus (Ctrl+K)"
          title="Search corpus (Ctrl+K)"
        >
          <Search size={15} aria-hidden="true" />
        </button>

        <button
          type="button"
          className={`mode-switch-pill ${!apiOnline ? 'offline' : privacyMode ? 'local' : 'online'}`}
          onClick={onTogglePrivacyQuick}
          title={`Toggle Online / Offline mode (Browser AI: ${workerDevice?.toUpperCase() || 'WASM'})`}
        >
          <span
            className={`status-dot ${!apiOnline ? 'offline' : privacyMode ? 'local' : 'online'}`}
          />
          <span>
            {!apiOnline
              ? 'Backend offline'
              : privacyMode
                ? 'Offline mode'
                : `${activeKeyCount} keys online`}
          </span>
        </button>

        <button
          type="button"
          className="icon-btn-nav"
          onClick={onOpenSettings}
          aria-label="Configure LLM API keys and providers"
          title="API Keys & Providers"
        >
          <Settings size={16} aria-hidden="true" />
        </button>

        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="icon-btn-nav"
            onClick={() => setNotifOpen((v) => !v)}
            aria-label="Notifications"
            title="Recent activity"
          >
            <Bell size={16} aria-hidden="true" />
            {notifications.length > 0 && <span className="bell-badge-dot" />}
          </button>

          {notifOpen && (
            <div className="notif-popover" role="region" aria-label="Activity notifications">
              <div className="fact-row-head" style={{ marginBottom: '6px' }}>
                <strong style={{ fontSize: '12.5px' }}>Recent Activity</strong>
                <button
                  type="button"
                  className="link-inline-btn"
                  onClick={() => setNotifOpen(false)}
                >
                  Close
                </button>
              </div>
              {notifications.length === 0 ? (
                <p className="muted-caption" style={{ margin: 0 }}>
                  All PDFs indexed and services healthy.
                </p>
              ) : (
                <ul className="notif-list">
                  {notifications.slice(0, 5).map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
