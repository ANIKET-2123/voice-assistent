import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Globe2,
  Languages,
  MessageSquare,
  Mic,
  Radio,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { AIVoiceOrb } from '../../components/AIVoiceOrb';
import { AuroraWaves } from '../../components/AuroraWaves';
import { GlowingTrendChart, LanguageDonutChart } from '../../components/AnalyticsCharts';
import { useLiveDashboardData } from '../../hooks/useLiveDashboardData';
import { getLanguageByCode } from '../../constants/languages';

function formatRelativeTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return dt.toLocaleDateString();
}

export const AdminDashboardPage: React.FC = () => {
  const {
    overview,
    trends,
    languages,
    surveys,
    activeSessions,
    recentResponses,
    loading,
    refreshing,
    error,
    lastUpdated,
    refresh,
  } = useLiveDashboardData(8000);

  const donutSegments = useMemo(() => {
    const dist = languages?.preferred_language_distribution ?? [];
    if (dist.length <= 4) {
      return dist.map((item) => ({
        label: item.english_name,
        count: item.session_count,
        percentage: item.session_percentage,
      }));
    }
    const top = dist.slice(0, 4).map((item) => ({
      label: item.english_name,
      count: item.session_count,
      percentage: item.session_percentage,
    }));
    const rest = dist.slice(4);
    return [
      ...top,
      {
        label: 'Others',
        count: rest.reduce((acc, r) => acc + r.session_count, 0),
        percentage: rest.reduce((acc, r) => acc + r.session_percentage, 0),
      },
    ];
  }, [languages]);

  const kpiCards = [
    {
      label: 'Total Participants',
      value: overview ? overview.total_sessions.toLocaleString() : '0',
      sub: `${overview?.active_surveys ?? 0} active surveys`,
      icon: Users,
      tile: 'border-violet-400/35 bg-violet-500/15 text-violet-300',
    },
    {
      label: 'Active Sessions',
      value: overview ? overview.incomplete_sessions.toLocaleString() : '0',
      sub: `${activeSessions.length} resumable now`,
      icon: Radio,
      tile: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-300',
    },
    {
      label: 'Completed Surveys',
      value: overview ? overview.completed_sessions.toLocaleString() : '0',
      sub: `${overview?.abandoned_sessions ?? 0} abandoned`,
      icon: CheckCircle2,
      tile: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300',
    },
    {
      label: 'Completion Rate',
      value: overview ? `${overview.completion_rate_percent}%` : '0%',
      sub: overview?.avg_session_duration_seconds
        ? `Avg ${Math.round(overview.avg_session_duration_seconds)}s`
        : 'From started sessions',
      icon: TrendingUp,
      tile: 'border-indigo-400/35 bg-indigo-500/15 text-indigo-300',
    },
    {
      label: 'Total Responses',
      value: overview ? overview.total_recorded_answers.toLocaleString() : '0',
      sub: `${overview?.code_mixed_response_count ?? 0} code-mixed`,
      icon: MessageSquare,
      tile: 'border-fuchsia-400/35 bg-fuchsia-500/15 text-fuchsia-300',
    },
    {
      label: 'Languages Used',
      value: languages ? String(languages.preferred_language_distribution.length) : '0',
      sub: `${languages?.total_language_switches ?? 0} language switches`,
      icon: Languages,
      tile: 'border-sky-400/35 bg-sky-500/15 text-sky-300',
    },
  ];

  return (
    <div className="space-y-6 animate-page-in">
      {/* Live Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Real-Time Overview</h1>
          <p className="text-xs text-slate-400">
            Live data aggregated from SQLite &bull; Auto-refreshes every 8 seconds
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-200">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            {lastUpdated
              ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : 'Connecting...'}
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/70 bg-[#11182B] px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Hero Banner matching Reference Image 1 */}
      <section className="hero-banner-card relative overflow-hidden rounded-[1.75rem] px-6 py-7 sm:px-9 sm:py-8">
        <AuroraWaves
          variant="hero"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-52 w-full opacity-70"
        />
        <div className="relative z-10 grid items-center gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-4">
            <h2 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
              <span className="text-white">Voice</span>
              <span className="bg-gradient-to-r from-violet-300 via-purple-400 to-fuchsia-400 bg-clip-text text-transparent">
                Sathi
              </span>
            </h2>
            <p className="max-w-md text-base font-medium text-slate-200 sm:text-lg">
              Conversations That Capture Every Voice.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/survey"
                className="cta-violet-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white"
              >
                <Mic className="h-4 w-4" />
                Open Participant App
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/admin/survey-creator"
                className="cta-cyan-outline inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white"
              >
                <Sparkles className="h-4 w-4 text-cyan-300" />
                Create Survey
                <ArrowRight className="h-4 w-4 text-cyan-200" />
              </Link>
            </div>
          </div>
          <div className="hidden items-center justify-center lg:flex">
            <AIVoiceOrb state="idle" size="lg" hideLabel showFloorRings centerIcon="waveform" />
          </div>
        </div>
      </section>

      {/* 6 KPI Overview Cards */}
      <section aria-label="KPI Metrics" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {loading
          ? Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aurora-card h-28 animate-pulse rounded-2xl p-4" />
            ))
          : kpiCards.map(({ label, value, sub, icon: Icon, tile }) => (
              <div
                key={label}
                className="aurora-card aurora-card-hover flex flex-col gap-2.5 rounded-2xl p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] font-medium text-slate-400">{label}</span>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${tile}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <p className="font-display text-2xl font-extrabold tracking-tight text-white">
                  {value}
                </p>
                <p className="truncate text-[10px] text-slate-400">{sub}</p>
              </div>
            ))}
      </section>

      {/* Charts Row */}
      <section className="grid gap-5 lg:grid-cols-[1.45fr_1fr]">
        <div className="neon-panel rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white">
              Participation Trend (Last 30 Days)
            </h3>
            <Link to="/admin/analytics" className="text-[11px] font-medium text-cyan-300 hover:underline">
              Full Analytics &rarr;
            </Link>
          </div>
          <GlowingTrendChart points={trends?.points ?? []} height={200} />
        </div>

        <div className="neon-panel rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white">
              Language Distribution
            </h3>
            <span className="text-[11px] text-slate-400">Preferred</span>
          </div>
          <LanguageDonutChart
            total={overview?.total_sessions ?? 0}
            centerLabel="Participants"
            segments={donutSegments}
          />
        </div>
      </section>

      {/* Survey Performance + Live Activity Feed */}
      <section className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        {/* Survey Performance Table */}
        <div className="neon-panel rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-white">Survey Performance</h3>
            <Link to="/admin/surveys" className="text-[11px] font-medium text-cyan-300 hover:underline">
              Manage Surveys &rarr;
            </Link>
          </div>
          {surveys.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700/70 py-10 text-center text-xs text-slate-400">
              No surveys created yet.{' '}
              <Link to="/admin/survey-creator" className="text-cyan-300 hover:underline">
                Create your first survey
              </Link>
              .
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Survey</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Questions</th>
                    <th className="py-2 pr-3">Sessions</th>
                    <th className="py-2">Languages</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {surveys.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-800/25">
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-white">{s.title}</p>
                        <p className="font-mono text-[10px] text-slate-500">v{s.version ?? 1}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            s.is_active !== false
                              ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                              : 'border-slate-600 bg-slate-800 text-slate-400'
                          }`}
                        >
                          {s.is_active !== false ? 'Active' : 'Draft / Off'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-300">{s.question_count}</td>
                      <td className="py-2.5 pr-3 font-mono text-cyan-300">{s.session_count ?? 0}</td>
                      <td className="py-2.5 text-slate-300">{s.supported_languages.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Live Activity Feed */}
        <div className="neon-panel rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white">
              <Activity className="h-4 w-4 text-cyan-300" />
              Live Activity
            </h3>
            <span className="text-[11px] text-slate-400">
              {activeSessions.length} active
            </span>
          </div>

          {activeSessions.length === 0 && recentResponses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700/70 py-10 text-center text-xs text-slate-400">
              Waiting for live participant activity.
            </div>
          ) : (
            <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
              {activeSessions.slice(0, 4).map((sess) => (
                <div
                  key={sess.session_id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-cyan-400/20 bg-cyan-950/20 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 font-semibold text-cyan-100">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
                      {sess.participant_name?.trim() || 'Anonymous'}
                      <span className="font-normal text-slate-400">&bull; active</span>
                    </p>
                    <p className="truncate text-[11px] text-slate-300">
                      {sess.survey_title} ({sess.answered_count}/{sess.total_questions})
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0c1226] px-2 py-0.5 text-[10px] text-slate-300">
                    <Globe2 className="h-3 w-3 text-violet-300" />
                    {getLanguageByCode(sess.preferred_language)?.name ?? sess.preferred_language}
                  </span>
                </div>
              ))}

              {recentResponses.slice(0, 5).map((r, idx) => (
                <div
                  key={`${r.session_id}-${r.question_id}-${idx}`}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-[#0d1326]/75 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-100">
                      {r.participant_name?.trim() || 'Anonymous'}{' '}
                      <span className="font-normal text-slate-400">
                        {r.skipped ? 'skipped' : 'answered'} {r.question_id}
                      </span>
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {r.raw_response || r.normalized_interpretation || '—'}
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-slate-500">
                    <Clock className="h-3 w-3" />
                    {formatRelativeTime(r.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
