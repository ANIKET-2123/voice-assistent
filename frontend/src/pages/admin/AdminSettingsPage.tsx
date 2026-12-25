import React from 'react';
import { CheckCircle2, Database, Globe2, Lock, Server, ShieldAlert } from 'lucide-react';
import { TTS_LANGUAGES } from '../../constants/tts';
import type { HealthResponse } from '../../types';

interface AdminSettingsPageProps {
  health: HealthResponse | null;
  healthError: boolean;
}

export const AdminSettingsPage: React.FC<AdminSettingsPageProps> = ({
  health,
  healthError,
}) => {
  return (
    <section aria-label="System Settings" className="mx-auto max-w-5xl space-y-6 animate-page-in">
      <div>
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
          System &amp; Environment Settings
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Read-only runtime status reported by FastAPI. API keys stay strictly inside backend environment variables.
        </p>
      </div>

      {/* Security / Auth Honesty Banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-950/25 p-4 text-xs text-amber-100">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div>
          <p className="font-semibold text-amber-200">
            Authentication &amp; RBAC Not Yet Enabled
          </p>
          <p className="mt-0.5 text-amber-100/80">
            Do not expose the Admin Console publicly. Role-based access control and authentication are scheduled for Phase 8.
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="neon-panel rounded-2xl p-5 space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Server className="h-4 w-4 text-cyan-300" />
            AI &amp; Backend Services
          </h2>
          <dl className="space-y-2 text-xs">
            {[
              ['Backend Status', healthError ? 'Offline' : health?.status ?? 'Checking...'],
              ['Version / Phase', health ? `v${health.version} (Phase ${health.phase})` : '—'],
              ['Sarvam API Key', health?.sarvam_configured ? 'Configured' : 'Not configured'],
              ['STT Model', health?.stt_model ?? 'saaras:v4'],
              ['TTS Model', health?.tts_model ?? 'bulbul:v4-flash'],
              ['LLM Model', health?.llm_model ?? '—'],
              ['LLM Configured', health?.llm_configured ? 'Yes' : 'No'],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between border-b border-slate-800/70 pb-1.5">
                <dt className="text-slate-400">{k}</dt>
                <dd className="font-mono text-slate-100">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="neon-panel rounded-2xl p-5 space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Database className="h-4 w-4 text-violet-300" />
            Storage &amp; Privacy Policies
          </h2>
          <dl className="space-y-2 text-xs">
            {[
              ['Database Engine', health?.database_engine ?? 'sqlite'],
              ['Database Health', health?.database_ok ? 'Healthy' : 'Unknown'],
              ['Max Recording Length', `${health?.max_recording_seconds ?? 29} seconds`],
              ['Raw Audio Storage', 'Disabled (in-memory only)'],
              ['Participant Identity', 'Optional display name'],
              ['CSV Export Encoding', 'UTF-8 with BOM'],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between border-b border-slate-800/70 pb-1.5">
                <dt className="text-slate-400">{k}</dt>
                <dd className="font-mono text-slate-100">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="flex items-center gap-1.5 pt-1 text-[11px] text-emerald-300/90">
            <Lock className="h-3.5 w-3.5" />
            Credentials are never transmitted to the browser.
          </p>
        </div>
      </div>

      <div className="neon-panel rounded-2xl p-5 space-y-3">
        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Globe2 className="h-4 w-4 text-cyan-300" />
          Supported Languages ({TTS_LANGUAGES.length})
        </h2>
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
          {TTS_LANGUAGES.map((lang) => (
            <div
              key={lang.code}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#0D1324] px-3 py-2 text-xs"
            >
              <div>
                <p className="font-medium text-white">{lang.name}</p>
                <p className="text-[11px] text-slate-400">{lang.nativeLabel}</p>
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-cyan-300">
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                {lang.code}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
