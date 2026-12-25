import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Download,
  Globe2,
  Loader2,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { GlowingTrendChart, LanguageDonutChart } from './AnalyticsCharts';
import {
  ApiClientError,
  downloadSurveyCsv,
  fetchAnalyticsLanguages,
  fetchAnalyticsOverview,
  fetchAnalyticsTrends,
  fetchSurveyAnalyticsSummary,
  fetchSurveyInsights,
  fetchSurveyQuestionsAnalytics,
  listSurveys,
} from '../services/api';
import { TTS_LANGUAGES } from '../constants/tts';
import type {
  AnalyticsLanguages,
  AnalyticsOverview,
  AnalyticsTrends,
  SurveyAnalyticsSummary,
  SurveyInsightsResponse,
  SurveyQuestionsAnalytics,
  SurveySummary,
} from '../types';

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All' },
] as const;

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}

export const AnalyticsDashboard: React.FC = () => {
  const [surveys, setSurveys] = useState<SurveySummary[]>([]);
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>('');
  const [preset, setPreset] = useState<string>('30d');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [languageFilter, setLanguageFilter] = useState<string>('all');

  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [trends, setTrends] = useState<AnalyticsTrends | null>(null);
  const [languages, setLanguages] = useState<AnalyticsLanguages | null>(null);
  const [surveySummary, setSurveySummary] = useState<SurveyAnalyticsSummary | null>(null);
  const [questionsData, setQuestionsData] = useState<SurveyQuestionsAnalytics | null>(null);
  const [insights, setInsights] = useState<SurveyInsightsResponse | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadingInsights, setLoadingInsights] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const query = useMemo(
    () => ({
      preset,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      languageCode: languageFilter,
      surveyId: selectedSurveyId || undefined,
    }),
    [dateFrom, dateTo, languageFilter, preset, selectedSurveyId]
  );

  useEffect(() => {
    listSurveys(false)
      .then((list) => {
        setSurveys(list);
        if (list.length > 0) {
          setSelectedSurveyId((prev) => prev || list[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setInsights(null);
    try {
      const [ov, tr, lg] = await Promise.all([
        fetchAnalyticsOverview(query),
        fetchAnalyticsTrends(query),
        fetchAnalyticsLanguages(query),
      ]);
      setOverview(ov);
      setTrends(tr);
      setLanguages(lg);

      if (selectedSurveyId) {
        const [sum, qs] = await Promise.all([
          fetchSurveyAnalyticsSummary(selectedSurveyId, query),
          fetchSurveyQuestionsAnalytics(selectedSurveyId, query),
        ]);
        setSurveySummary(sum);
        setQuestionsData(qs);
      } else {
        setSurveySummary(null);
        setQuestionsData(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to load analytics data.');
    } finally {
      setLoading(false);
    }
  }, [query, selectedSurveyId]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleRunInsights = async () => {
    if (!selectedSurveyId) return;
    setLoadingInsights(true);
    setErrorMsg(null);
    try {
      const res = await fetchSurveyInsights(selectedSurveyId, { ...query, enableAi: true });
      setInsights(res);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to generate AI insights.');
    } finally {
      setLoadingInsights(false);
    }
  };

  const handleDownloadJsonSummary = () => {
    const payload = {
      generated_at: new Date().toISOString(),
      filters: query,
      overview,
      survey_summary: surveySummary,
      questions: questionsData,
      languages,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voicesathi-analytics-${selectedSurveyId || 'overview'}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-label="Analytics Dashboard" className="space-y-6 animate-page-in">
      {/* Header & Local-Only Notice */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Analytics Dashboard
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Live metrics computed directly from persisted SQLite records. No sample or fabricated figures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/70 bg-[#10172d]/85 px-4 py-2 text-xs font-semibold text-slate-200 hover:border-cyan-400/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleDownloadJsonSummary}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/70 bg-[#10172d]/85 px-4 py-2 text-xs font-semibold text-slate-200 hover:border-violet-400/50"
          >
            <Download className="h-3.5 w-3.5" />
            Summary JSON
          </button>
          {selectedSurveyId && (
            <button
              type="button"
              onClick={() => void downloadSurveyCsv(selectedSurveyId)}
              className="cta-violet-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Security reminder banner (no auth before Phase 8) */}
      <div className="flex items-center gap-2.5 rounded-xl border border-amber-400/25 bg-amber-950/20 px-4 py-2.5 text-[11px] text-amber-200/90">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
        Local development environment only — do not expose publicly until Phase 8 authentication &amp; RBAC are added.
      </div>

      {/* Filters Toolbar */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setPreset(p.id);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                !dateFrom && !dateTo && preset === p.id
                  ? 'bg-gradient-to-r from-violet-600 to-cyan-500 text-white'
                  : 'border border-slate-700/70 bg-midnight-950/70 text-slate-300 hover:border-cyan-400/40'
              }`}
            >
              {p.label}
            </button>
          ))}
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Custom start date"
            className="rounded-lg border border-slate-700/70 bg-midnight-950/80 px-2.5 py-1.5 text-xs text-slate-200"
          />
          <span className="text-xs text-slate-500">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Custom end date"
            className="rounded-lg border border-slate-700/70 bg-midnight-950/80 px-2.5 py-1.5 text-xs text-slate-200"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSurveyId}
            onChange={(e) => setSelectedSurveyId(e.target.value)}
            aria-label="Filter by survey"
            className="rounded-lg border border-slate-700/70 bg-midnight-950/80 px-3 py-1.5 text-xs text-slate-200"
          >
            {surveys.length === 0 && <option value="">No surveys</option>}
            {surveys.map((s) => (
              <option key={s.id} value={s.id} className="bg-[#0a0f22]">
                {s.title}
              </option>
            ))}
          </select>

          <select
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            aria-label="Filter by preferred language"
            className="rounded-lg border border-slate-700/70 bg-midnight-950/80 px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="all" className="bg-[#0a0f22]">
              All Languages
            </option>
            {TTS_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} className="bg-[#0a0f22]">
                {l.name} ({l.nativeLabel})
              </option>
            ))}
          </select>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && !overview ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
          Aggregating analytics from SQLite...
        </div>
      ) : (
        overview && (
          <>
            {/* A. Overview KPI Cards */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                {
                  label: 'Total Sessions',
                  value: overview.total_sessions,
                  sub: `${overview.completed_sessions} completed • ${overview.incomplete_sessions} active • ${overview.abandoned_sessions} abandoned`,
                  icon: Users,
                  tile: 'border-violet-400/35 bg-violet-500/15 text-violet-300',
                },
                {
                  label: 'Completion Rate',
                  value: `${overview.completion_rate_percent}%`,
                  sub: `${overview.active_surveys} / ${overview.total_surveys} surveys active`,
                  icon: TrendingUp,
                  tile: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-300',
                },
                {
                  label: 'Recorded Answers',
                  value: overview.total_recorded_answers,
                  sub: `Avg ${overview.avg_questions_answered_per_session} answered / session`,
                  icon: MessageSquareText,
                  tile: 'border-fuchsia-400/35 bg-fuchsia-500/15 text-fuchsia-300',
                },
                {
                  label: 'Avg Duration',
                  value: formatDuration(overview.avg_session_duration_seconds),
                  sub: `${overview.code_mixed_response_count} code-mixed (${overview.code_mixed_percentage}%)`,
                  icon: Clock,
                  tile: 'border-sky-400/35 bg-sky-500/15 text-sky-300',
                },
              ].map(({ label, value, sub, icon: Icon, tile }) => (
                <div key={label} className="aurora-card aurora-card-hover flex items-start gap-4 rounded-2xl p-5">
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${tile}`}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-400">{label}</p>
                    <p className="mt-0.5 font-display text-2xl font-extrabold text-white">
                      {value}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{sub}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Participation Trends + Language Distribution */}
            <div className="grid gap-5 lg:grid-cols-[1.45fr_1fr]">
              <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Daily Participation Trends (UTC aggregated)
                  </h3>
                  <span className="text-[10px] text-slate-500">Labels in local timezone</span>
                </div>
                <GlowingTrendChart points={trends?.points ?? []} height={210} />
              </div>

              <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    <Globe2 className="h-3.5 w-3.5 text-cyan-400" />
                    Preferred Languages
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    {languages?.total_language_switches ?? 0} switches
                  </span>
                </div>

                <LanguageDonutChart
                  total={overview.total_sessions}
                  centerLabel="Sessions"
                  segments={(languages?.preferred_language_distribution ?? []).map((item) => ({
                    label: `${item.english_name} (${item.native_name})`,
                    count: item.session_count,
                    percentage: item.session_percentage,
                  }))}
                />

                {languages && languages.original_response_language_distribution.length > 0 && (
                  <div className="border-t border-slate-800 pt-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Detected Response Languages
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {languages.original_response_language_distribution.map((d) => (
                        <span
                          key={d.code}
                          className="rounded-lg border border-slate-700/70 bg-midnight-950/70 px-2 py-1 text-[11px] text-slate-300"
                        >
                          {d.native_name}: {d.response_count}
                          {d.code_mixed_count > 0 && (
                            <span className="ml-1 text-violet-300">({d.code_mixed_count} CM)</span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* B. Question-Level Breakdown */}
            {questionsData && (
              <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Question-Level Analytics — {surveySummary?.title ?? selectedSurveyId}
                  </h3>
                  {surveySummary && surveySummary.version_breakdown.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      {surveySummary.version_breakdown.map((vb) => (
                        <span
                          key={vb.version}
                          className="rounded-md border border-slate-700 bg-midnight-950 px-2 py-0.5 font-mono text-slate-400"
                        >
                          v{vb.version}: {vb.session_count} sessions
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {questionsData.questions.map((q) => (
                    <div
                      key={`${q.survey_version}-${q.question_id}`}
                      className="rounded-2xl border border-slate-700/55 bg-midnight-950/60 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-200">
                            v{q.survey_version} &bull; {q.question_type}
                          </span>
                          <p className="mt-1.5 text-sm font-medium leading-snug text-slate-100">
                            {q.question_text}
                          </p>
                        </div>
                        <div className="shrink-0 text-right text-[11px]">
                          <p className="font-mono text-cyan-300">{q.completion_rate_percent}% ans</p>
                          <p className="font-mono text-slate-500">{q.skip_rate_percent}% skip</p>
                        </div>
                      </div>

                      {q.question_type === 'rating' && (
                        <div className="space-y-2">
                          <div className="flex gap-4 text-xs text-slate-300">
                            <span>
                              Avg:{' '}
                              <strong className="text-cyan-300">
                                {q.distribution.average_rating ?? '—'}
                              </strong>
                            </span>
                            <span>
                              Median:{' '}
                              <strong className="text-violet-300">
                                {q.distribution.median_rating ?? '—'}
                              </strong>
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {(q.distribution.buckets ?? []).map((b) => (
                              <div key={b.label} className="flex items-center gap-2 text-xs">
                                <span className="w-4 font-mono text-slate-400">{b.label}★</span>
                                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400"
                                    style={{ width: `${b.percentage}%` }}
                                  />
                                </div>
                                <span className="w-16 text-right font-mono text-[11px] text-slate-400">
                                  {b.count} ({b.percentage}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {(q.question_type === 'multiple_choice' || q.question_type === 'yes_no') && (
                        <div className="space-y-1.5">
                          {(q.distribution.buckets ?? []).map((b) => (
                            <div key={b.label} className="flex items-center gap-2 text-xs">
                              <span className="w-28 truncate text-slate-300">{b.label}</span>
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className="h-full rounded-full bg-cyan-400"
                                  style={{ width: `${b.percentage}%` }}
                                />
                              </div>
                              <span className="w-16 text-right font-mono text-[11px] text-slate-400">
                                {b.count} ({b.percentage}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {q.question_type === 'open_ended' && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] text-slate-400">
                            {q.answered_count} response(s) — recent anonymized excerpts:
                          </p>
                          {(q.distribution.sample_responses ?? []).length === 0 ? (
                            <p className="text-xs italic text-slate-500">No responses yet.</p>
                          ) : (
                            <ul className="space-y-1 text-xs text-slate-200">
                              {(q.distribution.sample_responses ?? []).map((s, i) => (
                                <li
                                  key={i}
                                  className="rounded-lg border border-slate-800 bg-midnight-900/60 px-2.5 py-1.5"
                                >
                                  &ldquo;{s.text}&rdquo;
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      <p className="text-[10px] text-slate-500">
                        Reached: {q.reached_count} &bull; Answered: {q.answered_count} &bull; Skipped:{' '}
                        {q.skipped_count}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* D. Optional AI-Assisted Qualitative Insights */}
            <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-violet-200">
                    <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                    AI-Assisted Qualitative Insights (Optional)
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Separate from measured SQL statistics. Requires <code className="font-mono">ENABLE_AI_INSIGHTS=true</code> on the backend.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!selectedSurveyId || loadingInsights}
                  onClick={() => void handleRunInsights()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/40 bg-violet-500/15 px-4 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-500/25 disabled:opacity-50"
                >
                  {loadingInsights ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Analyze Open-Ended Responses
                </button>
              </div>

              {insights && (
                <div className="rounded-2xl border border-slate-700/60 bg-midnight-950/65 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full border border-violet-400/35 bg-violet-500/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-violet-200">
                      AI-Generated &bull; {insights.status}
                      {insights.cached ? ' (cached)' : ''}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Sample: {insights.scope.sample_size} / {insights.scope.total_open_ended_responses} open-ended
                    </span>
                  </div>
                  <p className="text-slate-300">{insights.message}</p>
                  {insights.insights && (
                    <div className="grid gap-3 pt-1 sm:grid-cols-2">
                      <div className="sm:col-span-2 rounded-xl border border-slate-800 bg-midnight-900/60 p-3 text-slate-100">
                        {insights.insights.summary}
                      </div>
                      {[
                        { title: 'Common Themes', items: insights.insights.common_themes },
                        { title: 'Positive Feedback', items: insights.insights.positive_feedback },
                        { title: 'Complaints', items: insights.insights.complaints },
                        { title: 'Suggestions', items: insights.insights.suggestions },
                      ].map(
                        (group) =>
                          group.items.length > 0 && (
                            <div key={group.title} className="space-y-1">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                                {group.title}
                              </p>
                              <ul className="list-disc space-y-0.5 pl-4 text-slate-200">
                                {group.items.map((t, i) => (
                                  <li key={i}>{t}</li>
                                ))}
                              </ul>
                            </div>
                          )
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )
      )}
    </section>
  );
};
