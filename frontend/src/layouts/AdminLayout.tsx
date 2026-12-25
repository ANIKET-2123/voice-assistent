import React, { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  AudioLines,
  BarChart3,
  Bell,
  ExternalLink,
  Home,
  Layers,
  Menu,
  MessageSquareText,
  Mic,
  MicOff,
  Settings,
  ShieldCheck,
  User,
  Wand2,
  WifiOff,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { AuroraWaves } from '../components/AuroraWaves';
import type { HealthResponse, MicPermissionState } from '../types';

interface AdminLayoutProps {
  health: HealthResponse | null;
  healthError: boolean;
  micPermission: MicPermissionState;
}

const ADMIN_NAV = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: Home },
  { to: '/survey', label: 'AI Survey', icon: Mic, externalLike: true },
  { to: '/admin/survey-creator', label: 'Create Survey', icon: Wand2 },
  { to: '/admin/surveys', label: 'Survey Management', icon: Layers },
  { to: '/admin/responses', label: 'Responses', icon: MessageSquareText },
  { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/admin/speech-lab', label: 'Speech Lab', icon: AudioLines },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
];

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  health,
  healthError,
  micPermission,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const location = useLocation();

  const currentLabel =
    ADMIN_NAV.find((n) => location.pathname.startsWith(n.to))?.label ?? 'Admin Console';

  const alerts: Array<{ tone: 'warn' | 'err' | 'ok'; text: string }> = [];
  if (healthError) {
    alerts.push({ tone: 'err', text: 'FastAPI backend is unreachable on port 8000.' });
  } else if (health && !health.sarvam_configured) {
    alerts.push({
      tone: 'warn',
      text: 'SARVAM_API_KEY is not configured in backend/.env — STT/TTS unavailable.',
    });
  } else if (health && health.sarvam_configured) {
    alerts.push({ tone: 'ok', text: 'Sarvam API and SQLite database are healthy.' });
  }
  if (health && !health.llm_configured) {
    alerts.push({
      tone: 'warn',
      text: 'LLM provider key is not configured — AI conversations/creator need it.',
    });
  }
  if (micPermission === 'denied') {
    alerts.push({
      tone: 'err',
      text: 'Browser microphone access is blocked. Allow it in site permissions.',
    });
  }

  const sidebarContent = (onNavigate?: () => void) => (
    <div className="relative flex h-full flex-col justify-between overflow-hidden bg-[#090d1f]">
      <div className="relative z-10 space-y-7 p-5">
        <div className="flex items-center justify-between">
          <NavLink
            to="/admin/dashboard"
            onClick={onNavigate}
            className="transition hover:opacity-90"
          >
            <BrandMark showAiBadge />
          </NavLink>
          {onNavigate && (
            <button
              type="button"
              onClick={onNavigate}
              aria-label="Close navigation drawer"
              className="rounded-lg border border-slate-700 p-1.5 text-slate-300 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <nav aria-label="Admin sidebar navigation" className="space-y-1">
          {ADMIN_NAV.map(({ to, label, icon: Icon, externalLike }) => (
            <NavLink
              key={to}
              to={to}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex items-center justify-between gap-2.5 rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                  isActive && !externalLike
                    ? 'sidebar-nav-active font-semibold text-white'
                    : 'text-slate-400 hover:bg-slate-800/45 hover:text-slate-100'
                }`
              }
            >
              <span className="flex items-center gap-3 truncate">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{label}</span>
              </span>
              {externalLike && <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="relative z-10 border-t border-indigo-400/10 p-5 text-[10px] text-slate-400">
        <p className="font-semibold text-slate-300">Admin Console &bull; Local Dev</p>
        <p className="mt-0.5 text-slate-500">Auth / RBAC scheduled for Phase 8.</p>
      </div>
      <AuroraWaves
        variant="sidebar"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-44 w-full opacity-75"
      />
    </div>
  );

  return (
    <div className="relative flex min-h-screen bg-[#080B18] text-[#F1F5F9]">
      <div className="aurora-layer" aria-hidden="true" />

      {/* Desktop Sidebar */}
      <aside className="sticky top-0 z-30 hidden h-screen w-64 shrink-0 border-r border-indigo-400/15 lg:block">
        {sidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-72 max-w-[82vw] border-r border-indigo-400/20 shadow-2xl">
            {sidebarContent(() => setDrawerOpen(false))}
          </div>
          <button
            type="button"
            aria-label="Close drawer backdrop"
            className="flex-1 bg-black/65 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
        </div>
      )}

      {/* Main Column */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-20 border-b border-indigo-400/12 bg-[#080B18]/85 backdrop-blur-xl">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-7">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-lg border border-slate-700/70 bg-[#11182B] p-2 text-slate-200 lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="lg:hidden">
                <BrandMark showAiBadge />
              </div>
              <div className="hidden items-center gap-2 lg:flex">
                <span className="text-xs font-medium text-slate-400">Admin Console</span>
                <span className="text-slate-600">/</span>
                <span className="text-sm font-semibold text-white">{currentLabel}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* System live indicator */}
              <span
                className={`hidden items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium xl:inline-flex ${
                  healthError
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    healthError ? 'bg-rose-400' : 'animate-pulse bg-emerald-400'
                  }`}
                />
                {healthError ? 'System Offline' : 'Live'}
              </span>

              {/* Mic Status */}
              <span
                className={`hidden items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium md:inline-flex ${
                  micPermission === 'granted'
                    ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                    : micPermission === 'denied'
                    ? 'border-rose-400/35 bg-rose-500/10 text-rose-200'
                    : 'border-slate-700/70 bg-[#11182B] text-slate-300'
                }`}
              >
                {micPermission === 'granted' ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : micPermission === 'denied' ? (
                  <MicOff className="h-3.5 w-3.5" />
                ) : (
                  <Mic className="h-3.5 w-3.5 text-cyan-400" />
                )}
                {micPermission === 'granted'
                  ? 'Mic Ready'
                  : micPermission === 'denied'
                  ? 'Mic Blocked'
                  : 'Mic on Start'}
              </span>

              {/* Sarvam API Status */}
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium ${
                  healthError
                    ? 'border-rose-400/35 bg-rose-500/10 text-rose-200'
                    : health?.sarvam_configured
                    ? 'border-cyan-400/35 bg-cyan-500/10 text-cyan-200'
                    : 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                }`}
              >
                {healthError ? (
                  <WifiOff className="h-3.5 w-3.5" />
                ) : (
                  <Activity className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {healthError
                    ? 'API Offline'
                    : health?.sarvam_configured
                    ? 'Sarvam Ready'
                    : 'Key Not Set'}
                </span>
              </span>

              {/* Notifications Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="System notifications"
                  className="relative flex h-9 w-9 items-center justify-center rounded-full border border-slate-700/70 bg-[#11182B] text-slate-300 transition hover:border-cyan-400/45 hover:text-white"
                >
                  <Bell className="h-4 w-4" />
                  {alerts.some((a) => a.tone !== 'ok') && (
                    <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400" />
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 top-11 z-40 w-80 rounded-2xl border border-indigo-400/25 bg-[#0D1324] p-4 shadow-2xl space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-white">
                      <span>System Notifications</span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-slate-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {alerts.map((a, i) => (
                      <div
                        key={i}
                        className={`flex items-start gap-2 rounded-xl border p-2.5 text-[11px] ${
                          a.tone === 'err'
                            ? 'border-rose-500/35 bg-rose-950/30 text-rose-100'
                            : a.tone === 'warn'
                            ? 'border-amber-500/35 bg-amber-950/30 text-amber-100'
                            : 'border-emerald-500/30 bg-emerald-950/25 text-emerald-100'
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{a.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Admin Profile Pill */}
              <div
                title="Local development workspace (authentication planned in Phase 8)"
                className="flex h-9 items-center gap-2 rounded-full border border-violet-400/35 bg-violet-500/15 pl-1.5 pr-3 text-xs font-medium text-violet-100"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-500/40">
                  <User className="h-3.5 w-3.5" />
                </span>
                <span className="hidden sm:inline">Admin</span>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-14 pt-6 sm:px-7">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
