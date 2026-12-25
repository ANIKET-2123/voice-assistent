import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Languages,
  MessageSquare,
  Mic,
  Sparkles,
  Users,
} from 'lucide-react';
import { AIVoiceOrb } from './AIVoiceOrb';
import { AuroraWaves } from './AuroraWaves';
import { GlowingTrendChart, LanguageDonutChart } from './AnalyticsCharts';
import {
  fetchAnalyticsLanguages,
  fetchAnalyticsOverview,
  fetchAnalyticsTrends,
} from '../services/api';
import type {
  AnalyticsLanguages,
  AnalyticsOverview,
  AnalyticsTrends,
} from '../types';

interface HomePageProps {
  onStartSurvey: () => void;
  onCreateSurvey: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  onStartSurvey,
  onCreateSurvey,
}) => {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [trends, setTrends] = useState<AnalyticsTrends | null>(null);
  const [languages, setLanguages] = useState<AnalyticsLanguages | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Strictly real database metrics — never invent or hardcode fake statistics
  useEffect(() => {
    let active = true;
    Promise.all([
      fetchAnalyticsOverview({ preset: 'all' }),
      fetchAnalyticsTrends({ preset: '30d' }),
      fetchAnalyticsLanguages({ preset: 'all' }),
    ])
      .then(([ov, tr, lg]) => {
        if (!active) return;
        setOverview(ov);
        setTrends(tr);
        setLanguages(lg);
      })
      .catch(() => {
        // Leave empty states gracefully if backend is offline
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
    const otherCount = rest.reduce((acc, r) => acc + r.session_count, 0);
    const otherPct = rest.reduce((acc, r) => acc + r.session_percentage, 0);
    return [...top, { label: 'Others', count: otherCount, percentage: otherPct }];
  }, [languages]);

  const kpiCards = [
    {
      label: 'Total Participants',
      value: overview ? overview.total_sessions.toLocaleString() : loading ? '—' : '0',
      sub: overview
        ? `${overview.completed_sessions} completed • ${overview.incomplete_sessions} active`
        : 'From SQLite',
      icon: Users,
      tileClass: 'border-violet-400/35 bg-violet-500/15 text-violet-300',
    },
    {
      label: 'Completion Rate',
      value: overview ? `${overview.completion_rate_percent}%` : loading ? '—' : '0%',
      sub: overview ? `${overview.active_surveys} active survey(s)` : 'Live metric',
      icon: CheckCircle2,
      tileClass: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-300',
    },
    {
      label: 'Languages Used',
      value: languages ? String(languages.preferred_language_distribution.length) : loading ? '—' : '0',
      sub: `${languages?.total_language_switches ?? 0} mid-session switch(es)`,
      icon: Languages,
      tileClass: 'border-sky-400/35 bg-sky-500/15 text-sky-300',
    },
    {
      label: 'Responses Collected',
      value: overview ? overview.total_recorded_answers.toLocaleString() : loading ? '—' : '0',
      sub: overview ? `${overview.code_mixed_response_count} code-mixed` : 'Structured answers',
      icon: MessageSquare,
      tileClass: 'border-fuchsia-400/35 bg-fuchsia-500/15 text-fuchsia-300',
    },
  ];

  return (
    <div className="space-y-5 animate-page-in">
      {/* Hero Banner Card (matches Reference Image 1) */}
      <section className="hero-banner-card relative overflow-hidden rounded-[1.75rem] px-6 py-8 sm:px-10 sm:py-10">
        {/* Flowing aurora SVG ribbons behind orb */}
        <AuroraWaves
          variant="hero"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-56 w-full opacity-75"
        />

        <div className="relative z-10 grid items-center gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="space-y-5 text-center lg:text-left">
            <h1 className="font-display text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
              <span className="text-white">Voice</span>
              <span className="bg-gradient-to-r from-violet-300 via-purple-400 to-fuchsia-400 bg-clip-text text-transparent">
                Sathi
              </span>
            </h1>

            <p className="mx-auto max-w-md text-lg font-medium leading-snug text-slate-200 sm:text-xl lg:mx-0">
              Conversations That Capture Every Voice.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3.5 pt-1 lg:justify-start">
              <button
                type="button"
                onClick={onStartSurvey}
                className="cta-violet-pill inline-flex items-center gap-2.5 rounded-full px-6 py-3 text-sm font-semibold text-white"
              >
                <Mic className="h-4 w-4" />
                <span>Start Survey</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onCreateSurvey}
                className="cta-cyan-outline inline-flex items-center gap-2.5 rounded-full px-6 py-3 text-sm font-semibold text-white"
              >
                <Sparkles className="h-4 w-4 text-cyan-300" />
                <span>Create Survey</span>
                <ArrowRight className="h-4 w-4 text-cyan-200" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-center py-2">
            <AIVoiceOrb
              state="idle"
              size="xl"
              hideLabel
              showFloorRings
              centerIcon="waveform"
              onClick={onStartSurvey}
              label="Start Voice Survey"
            />
          </div>
        </div>
      </section>

      {/* 4 KPI Stat Cards Row (Real SQLite Metrics Only) */}
      <section aria-label="Platform Overview Metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map(({ label, value, sub, icon: Icon, tileClass }) => (
          <div
            key={label}
            className="aurora-card aurora-card-hover flex items-center gap-4 rounded-2xl p-5"
          >
            <span
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border ${tileClass}`}
            >
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-slate-400">{label}</p>
              <p className="mt-0.5 font-display text-2xl font-extrabold tracking-tight text-white">
                {value}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-emerald-300/85">{sub}</p>
            </div>
          </div>
        ))}
      </section>

      {/* Bottom 2-Column Analytics Row (Matches Reference Image 1) */}
      <section className="grid gap-5 lg:grid-cols-[1.45fr_1fr]">
        <div className="aurora-card rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-slate-100">
              Participation Trend (Last 30 Days)
            </h2>
            <span className="text-[11px] text-slate-400">Live SQLite data</span>
          </div>
          <GlowingTrendChart points={trends?.points ?? []} height={190} />
        </div>

        <div className="aurora-card rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-slate-100">
              Language Distribution
            </h2>
            <span className="text-[11px] text-slate-400">Preferred</span>
          </div>
          <LanguageDonutChart
            total={overview?.total_sessions ?? 0}
            centerLabel="Participants"
            segments={donutSegments}
          />
        </div>
      </section>
    </div>
  );
};
