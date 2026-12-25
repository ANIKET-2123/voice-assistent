import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  ApiClientError,
  downloadSurveyCsv,
  listSurveyResponses,
  listSurveys,
} from '../../services/api';
import { getLanguageByCode } from '../../constants/languages';
import type { SurveyResponseRow, SurveySummary } from '../../types';

export const AdminResponsesPage: React.FC = () => {
  const [surveys, setSurveys] = useState<SurveySummary[]>([]);
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>('');
  const [responses, setResponses] = useState<SurveyResponseRow[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  useEffect(() => {
    listSurveys(false)
      .then((list) => {
        setSurveys(list);
        if (list.length > 0) setSelectedSurveyId(list[0].id);
        else setLoading(false);
      })
      .catch(() => {
        setErrorMsg('Unable to load surveys.');
        setLoading(false);
      });
  }, []);

  const loadResponses = useCallback(async () => {
    if (!selectedSurveyId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const page = await listSurveyResponses(selectedSurveyId, 200, 0);
      setResponses(page.items);
      setTotal(page.total);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to load responses.');
    } finally {
      setLoading(false);
    }
  }, [selectedSurveyId]);

  useEffect(() => {
    void loadResponses();
  }, [loadResponses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return responses.filter((row) => {
      if (statusFilter === 'skipped' && !row.skipped) return false;
      if (statusFilter === 'completed' && row.session_status !== 'completed') return false;
      if (statusFilter === 'answered' && row.skipped) return false;
      if (!q) return true;
      return (
        (row.participant_name || 'anonymous').toLowerCase().includes(q) ||
        (row.raw_response || '').toLowerCase().includes(q) ||
        (row.normalized_interpretation || '').toLowerCase().includes(q) ||
        row.question_text.toLowerCase().includes(q)
      );
    });
  }, [responses, search, statusFilter]);

  return (
    <section aria-label="Survey Responses" className="space-y-6 animate-page-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Responses Explorer
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Inspect raw participant transcripts alongside normalized interpretations and timestamps.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadResponses()}
            disabled={loading || !selectedSurveyId}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/70 bg-[#11182B] px-4 py-2 text-xs font-semibold text-slate-200 hover:border-cyan-400/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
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

      {/* Filters Toolbar */}
      <div className="neon-panel flex flex-wrap items-center gap-3 rounded-2xl p-4">
        <select
          value={selectedSurveyId}
          onChange={(e) => setSelectedSurveyId(e.target.value)}
          aria-label="Select survey"
          className="rounded-xl border border-slate-700/70 bg-[#0D1324] px-3 py-2 text-xs text-slate-100"
        >
          {surveys.length === 0 && <option value="">No surveys available</option>}
          {surveys.map((s) => (
            <option key={s.id} value={s.id} className="bg-[#0a0f22]">
              {s.title}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="rounded-xl border border-slate-700/70 bg-[#0D1324] px-3 py-2 text-xs text-slate-100"
        >
          <option value="all" className="bg-[#0a0f22]">All Responses</option>
          <option value="answered" className="bg-[#0a0f22]">Answered</option>
          <option value="skipped" className="bg-[#0a0f22]">Skipped</option>
          <option value="completed" className="bg-[#0a0f22]">Completed Sessions</option>
        </select>

        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search participant, question, or answer..."
            className="w-full rounded-xl border border-slate-700/70 bg-[#0D1324] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400"
          />
        </div>

        <span className="text-xs text-slate-400">
          Showing {filtered.length} of {total}
        </span>
      </div>

      {errorMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="neon-panel overflow-hidden rounded-3xl">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
            Loading responses...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-400">
            No matching responses found for this survey.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-[#0D1324]/80 text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Participant</th>
                  <th className="px-4 py-3">Question</th>
                  <th className="px-4 py-3">Raw Response</th>
                  <th className="px-4 py-3">Interpretation</th>
                  <th className="px-4 py-3">Value</th>
                  <th className="px-4 py-3">Language</th>
                  <th className="px-4 py-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.map((row, idx) => (
                  <tr key={`${row.session_id}-${row.question_id}-${idx}`} className="hover:bg-slate-800/25">
                    <td className="px-4 py-3 font-semibold text-cyan-100">
                      {row.participant_name?.trim() || 'Anonymous'}
                    </td>
                    <td className="max-w-[200px] px-4 py-3 text-slate-200">
                      <span className="font-mono text-[10px] text-violet-300">{row.question_id}</span>
                      <p className="truncate text-[11px] text-slate-400">{row.question_text}</p>
                    </td>
                    <td className="max-w-[240px] px-4 py-3 text-slate-100">
                      {row.skipped ? (
                        <span className="rounded-full border border-slate-600 px-2 py-0.5 text-[10px] uppercase text-slate-400">
                          Skipped
                        </span>
                      ) : (
                        row.raw_response || '—'
                      )}
                    </td>
                    <td className="max-w-[220px] px-4 py-3 text-slate-300">
                      {row.normalized_interpretation || '—'}
                    </td>
                    <td className="px-4 py-3 font-medium text-cyan-200">
                      {row.structured_value === null || row.structured_value === undefined
                        ? '—'
                        : String(row.structured_value)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-300">
                      {getLanguageByCode(row.original_language || row.preferred_language)?.name ??
                        row.preferred_language}
                      {row.is_code_mixed && (
                        <span className="ml-1.5 rounded bg-violet-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-violet-200">
                          CM
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-400">
                      {new Date(row.timestamp).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
