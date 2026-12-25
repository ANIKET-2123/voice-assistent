import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAnalyticsLanguages,
  fetchAnalyticsOverview,
  fetchAnalyticsTrends,
  listActiveSessions,
  listSurveyResponses,
  listSurveys,
} from '../services/api';
import type {
  ActiveSessionSummary,
  AnalyticsLanguages,
  AnalyticsOverview,
  AnalyticsTrends,
  SurveyResponseRow,
  SurveySummary,
} from '../types';

export interface LiveDashboardSnapshot {
  overview: AnalyticsOverview | null;
  trends: AnalyticsTrends | null;
  languages: AnalyticsLanguages | null;
  surveys: SurveySummary[];
  activeSessions: ActiveSessionSummary[];
  recentResponses: SurveyResponseRow[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lastUpdated: Date | null;
  refresh: () => Promise<void>;
}

/**
 * Polls live SQLite-backed backend endpoints every `pollIntervalMs` (default 8s).
 * Never returns fabricated metrics or placeholder activity.
 */
export function useLiveDashboardData(pollIntervalMs = 8000): LiveDashboardSnapshot {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [trends, setTrends] = useState<AnalyticsTrends | null>(null);
  const [languages, setLanguages] = useState<AnalyticsLanguages | null>(null);
  const [surveys, setSurveys] = useState<SurveySummary[]>([]);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionSummary[]>([]);
  const [recentResponses, setRecentResponses] = useState<SurveyResponseRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  const fetchAll = useCallback(async (isBackground = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (isBackground) {
      setRefreshing(true);
    }
    try {
      const [ov, tr, lg, surveyList, activePage] = await Promise.all([
        fetchAnalyticsOverview({ preset: 'all' }),
        fetchAnalyticsTrends({ preset: '30d' }),
        fetchAnalyticsLanguages({ preset: 'all' }),
        listSurveys(false),
        listActiveSessions(20, 0),
      ]);

      // Fetch latest incoming responses across up to 4 most-active surveys
      const candidateSurveys = surveyList.slice(0, 4);
      const responsePages = await Promise.all(
        candidateSurveys.map((s) =>
          listSurveyResponses(s.id, 10, 0).catch(() => ({ items: [] as SurveyResponseRow[] }))
        )
      );
      const mergedResponses = responsePages
        .flatMap((p) => p.items)
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, 12);

      if (!mountedRef.current) return;
      setOverview(ov);
      setTrends(tr);
      setLanguages(lg);
      setSurveys(surveyList);
      setActiveSessions(activePage.items);
      setRecentResponses(mergedResponses);
      setError(null);
      setLastUpdated(new Date());
    } catch {
      if (!mountedRef.current) return;
      setError('Unable to refresh live backend metrics. Check that FastAPI is running.');
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void fetchAll(false);
    const id = window.setInterval(() => {
      void fetchAll(true);
    }, pollIntervalMs);
    return () => {
      mountedRef.current = false;
      window.clearInterval(id);
    };
  }, [fetchAll, pollIntervalMs]);

  return {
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
    refresh: () => fetchAll(true),
  };
}
