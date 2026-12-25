import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Database,
  Download,
  Edit3,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApiClientError,
  createSurvey,
  deleteSurvey,
  downloadSurveyCsv,
  getSurveyDetail,
  listActiveSessions,
  listSurveyResponses,
  listSurveys,
  setSurveyActiveStatus,
  updateSurvey,
} from '../services/api';
import { TTS_LANGUAGES } from '../constants/tts';
import type {
  ActiveSessionSummary,
  SurveyQuestionDef,
  SurveyResponseRow,
  SurveySummary,
} from '../types';

interface SurveyManagerPanelProps {
  onResumeSession: (sessionId: string) => void;
}

function emptyQuestion(idx: number): SurveyQuestionDef {
  return {
    id: `q${idx}`,
    text: '',
    type: 'open_ended',
    required: true,
    options: [],
    max_follow_ups: 1,
  };
}

export const SurveyManagerPanel: React.FC<SurveyManagerPanelProps> = ({
  onResumeSession,
}) => {
  const [surveys, setSurveys] = useState<SurveySummary[]>([]);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Responses viewer state
  const [viewingSurveyId, setViewingSurveyId] = useState<string | null>(null);
  const [responses, setResponses] = useState<SurveyResponseRow[]>([]);
  const [responsesTotal, setResponsesTotal] = useState<number>(0);
  const [loadingResponses, setLoadingResponses] = useState<boolean>(false);

  // Create/Edit modal state
  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [editingSurveyId, setEditingSurveyId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState<string>('');
  const [formDesc, setFormDesc] = useState<string>('');
  const [formLangs, setFormLangs] = useState<string[]>(['en-IN', 'hi-IN']);
  const [formQuestions, setFormQuestions] = useState<SurveyQuestionDef[]>([emptyQuestion(1)]);
  const [saving, setSaving] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<SurveySummary | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [surveyList, sessionPage] = await Promise.all([
        listSurveys(false),
        listActiveSessions(50, 0),
      ]);
      setSurveys(surveyList);
      setActiveSessions(sessionPage.items);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to load persisted surveys.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCreateEditor = () => {
    setEditingSurveyId(null);
    setFormTitle('');
    setFormDesc('');
    setFormLangs(['en-IN', 'hi-IN']);
    setFormQuestions([emptyQuestion(1)]);
    setEditorOpen(true);
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const openEditEditor = async (surveyId: string) => {
    setErrorMsg(null);
    try {
      const detail = await getSurveyDetail(surveyId);
      setEditingSurveyId(detail.id);
      setFormTitle(detail.title);
      setFormDesc(detail.description);
      setFormLangs(detail.supported_languages);
      setFormQuestions(detail.questions.map((q) => ({ ...q, options: [...(q.options ?? [])] })));
      setEditorOpen(true);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to load survey details.');
    }
  };

  const handleSaveSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const cleanedQuestions = formQuestions.map((q) => ({
        ...q,
        id: q.id.trim(),
        text: q.text.trim(),
        options:
          q.type === 'multiple_choice'
            ? q.options.map((o) => o.trim()).filter(Boolean)
            : [],
      }));
      if (editingSurveyId) {
        const updated = await updateSurvey(editingSurveyId, {
          title: formTitle,
          description: formDesc,
          supported_languages: formLangs,
          questions: cleanedQuestions,
        });
        setStatusMsg(`Updated "${updated.title}" to version v${updated.version}. Active sessions keep their original snapshot.`);
      } else {
        const created = await createSurvey({
          title: formTitle,
          description: formDesc,
          supported_languages: formLangs,
          questions: cleanedQuestions,
        });
        setStatusMsg(`Created survey "${created.title}" (${created.id}).`);
      }
      setEditorOpen(false);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to save survey.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (survey: SurveySummary) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const nextActive = !(survey.is_active ?? true);
    try {
      await setSurveyActiveStatus(survey.id, nextActive);
      setStatusMsg(`Survey "${survey.title}" is now ${nextActive ? 'active' : 'inactive'}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to update survey status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await deleteSurvey(deleteTarget.id);
      setStatusMsg(`Survey "${deleteTarget.title}" was deleted.`);
      if (viewingSurveyId === deleteTarget.id) setViewingSurveyId(null);
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to delete this survey (it may have existing sessions).'
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleViewResponses = async (surveyId: string) => {
    setViewingSurveyId(surveyId);
    setLoadingResponses(true);
    setErrorMsg(null);
    try {
      const page = await listSurveyResponses(surveyId, 100, 0);
      setResponses(page.items);
      setResponsesTotal(page.total);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to load responses.');
    } finally {
      setLoadingResponses(false);
    }
  };

  const handleExportCsv = async (surveyId: string) => {
    setErrorMsg(null);
    try {
      await downloadSurveyCsv(surveyId);
      setStatusMsg(`Exported CSV for "${surveyId}" (UTF-8 with BOM).`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'CSV export failed.');
    }
  };

  const toggleFormLang = (code: string) => {
    setFormLangs((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : [...prev, code]
    );
  };

  return (
    <section aria-label="Survey Management" className="space-y-6 animate-page-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Survey Management
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Create, version, activate/deactivate surveys, resume interrupted sessions, and export Unicode-safe CSV responses.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/70 bg-[#10172d]/85 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreateEditor}
            className="cta-violet-pill inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" />
            New Survey
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-100">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Surveys List */}
      <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Database className="h-3.5 w-3.5 text-cyan-300" />
            Persisted Surveys ({surveys.length})
          </h3>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
            Loading surveys from SQLite...
          </div>
        ) : (
          <div className="grid gap-3">
            {surveys.map((survey) => {
              const isActive = survey.is_active ?? true;
              return (
                <div
                  key={survey.id}
                  className="rounded-2xl border border-slate-700/60 bg-midnight-950/60 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-base font-bold text-white">
                        {survey.title}
                      </span>
                      <span className="rounded-md border border-slate-700 bg-midnight-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        v{survey.version ?? 1}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          isActive
                            ? 'border border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                            : 'border border-slate-600 bg-slate-800/80 text-slate-400'
                        }`}
                      >
                        {isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{survey.description}</p>
                    <p className="text-[11px] text-slate-500">
                      {survey.question_count} questions &bull; {survey.session_count ?? 0} sessions &bull;{' '}
                      {survey.supported_languages.length} languages
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleViewResponses(survey.id)}
                      className="rounded-lg border border-slate-700/70 bg-midnight-900/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-400/50"
                    >
                      Responses
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportCsv(survey.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => void openEditEditor(survey.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700/70 bg-midnight-900/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-violet-400/50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(survey)}
                      title={isActive ? 'Unpublish / disable survey' : 'Publish / enable survey'}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700/70 bg-midnight-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-amber-400/50"
                    >
                      <Power className="h-3.5 w-3.5" />
                      {isActive ? 'Unpublish' : 'Publish'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(survey)}
                      title="Delete survey"
                      aria-label={`Delete ${survey.title}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700/70 bg-midnight-900/70 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:border-rose-500/50 hover:bg-rose-950/35"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Active & Interrupted Sessions */}
      <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <ClipboardList className="h-3.5 w-3.5 text-violet-300" />
          Active &amp; Interrupted Sessions ({activeSessions.length})
        </h3>
        {activeSessions.length === 0 ? (
          <p className="text-xs text-slate-500">No incomplete sessions waiting to be resumed.</p>
        ) : (
          <div className="grid gap-2.5">
            {activeSessions.map((sess) => (
              <div
                key={sess.session_id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700/60 bg-midnight-950/60 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-100">
                    {sess.survey_title}{' '}
                    <span className="ml-1 font-mono text-[10px] text-slate-500">
                      v{sess.survey_version}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Session <span className="font-mono">{sess.session_id}</span> &bull;{' '}
                    {sess.preferred_language} &bull; {sess.answered_count}/{sess.total_questions} answered &bull; State: {sess.state}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onResumeSession(sess.session_id)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 px-4 py-2 text-xs font-bold text-white hover:brightness-110"
                >
                  <Play className="h-3.5 w-3.5 fill-white" />
                  Resume
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Responses Drawer */}
      {viewingSurveyId && (
        <div className="neon-panel rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
              Responses for {viewingSurveyId} ({responsesTotal})
            </h3>
            <button
              type="button"
              onClick={() => setViewingSurveyId(null)}
              className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {loadingResponses ? (
            <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading responses...
            </div>
          ) : responses.length === 0 ? (
            <p className="text-xs text-slate-500">No responses collected yet for this survey.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Participant</th>
                    <th className="py-2 pr-3">Question</th>
                    <th className="py-2 pr-3">Raw Response</th>
                    <th className="py-2 pr-3">Value</th>
                    <th className="py-2 pr-3">Lang</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {responses.map((row, idx) => (
                    <tr key={`${row.session_id}-${row.question_id}-${idx}`}>
                      <td className="py-2 pr-3 font-medium text-cyan-100">
                        {row.participant_name || 'Anonymous'}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-violet-300">
                        {row.question_id}
                      </td>
                      <td className="py-2 pr-3 max-w-xs truncate">{row.raw_response || '—'}</td>
                      <td className="py-2 pr-3 text-cyan-200">
                        {row.structured_value === null || row.structured_value === undefined
                          ? '—'
                          : String(row.structured_value)}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[10px]">
                        {row.original_language || row.preferred_language}
                        {row.is_code_mixed && <span className="ml-1 text-violet-300">CM</span>}
                      </td>
                      <td className="py-2 text-[10px] uppercase text-slate-400">
                        {row.skipped ? 'Skipped' : row.session_status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Survey Form Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveSurvey}
            className="glass-card max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-700/60 pb-3">
              <h3 className="font-display text-lg font-bold text-white">
                {editingSurveyId ? `Edit Survey (${editingSurveyId})` : 'Create New Survey'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="Survey title"
                className="w-full rounded-xl border border-slate-700 bg-midnight-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-400"
              />
              <textarea
                rows={2}
                required
                value={formDesc}
                onChange={(e) => setFormDesc(e.target.value)}
                placeholder="Brief survey description"
                className="w-full rounded-xl border border-slate-700 bg-midnight-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-400"
              />

              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Supported Languages
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {TTS_LANGUAGES.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => toggleFormLang(l.code)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        formLangs.includes(l.code)
                          ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-700 bg-midnight-950 text-slate-400'
                      }`}
                    >
                      {l.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Questions ({formQuestions.length})
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setFormQuestions((prev) => [...prev, emptyQuestion(prev.length + 1)])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/10 px-2.5 py-1 text-[11px] font-semibold text-violet-200"
                  >
                    <Plus className="h-3 w-3" /> Add Question
                  </button>
                </div>

                {formQuestions.map((q, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-700/60 bg-midnight-950/70 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        required
                        value={q.id}
                        onChange={(e) => {
                          const next = [...formQuestions];
                          next[idx] = { ...q, id: e.target.value };
                          setFormQuestions(next);
                        }}
                        placeholder="q_id"
                        className="w-28 rounded-lg border border-slate-700 bg-midnight-900 px-2 py-1.5 font-mono text-xs text-cyan-200"
                      />
                      <select
                        value={q.type}
                        onChange={(e) => {
                          const next = [...formQuestions];
                          next[idx] = {
                            ...q,
                            type: e.target.value as SurveyQuestionDef['type'],
                          };
                          setFormQuestions(next);
                        }}
                        className="rounded-lg border border-slate-700 bg-midnight-900 px-2 py-1.5 text-xs text-slate-200"
                      >
                        <option value="open_ended">Open-ended</option>
                        <option value="yes_no">Yes / No</option>
                        <option value="rating">Rating (1–5)</option>
                        <option value="multiple_choice">Multiple Choice</option>
                      </select>
                      <label className="ml-auto flex items-center gap-1 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={q.required}
                          onChange={(e) => {
                            const next = [...formQuestions];
                            next[idx] = { ...q, required: e.target.checked };
                            setFormQuestions(next);
                          }}
                        />
                        Required
                      </label>
                      {formQuestions.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setFormQuestions((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-400 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      value={q.text}
                      onChange={(e) => {
                        const next = [...formQuestions];
                        next[idx] = { ...q, text: e.target.value };
                        setFormQuestions(next);
                      }}
                      placeholder="Question prompt text..."
                      className="w-full rounded-lg border border-slate-700 bg-midnight-900 px-3 py-1.5 text-xs text-white"
                    />
                    {q.type === 'multiple_choice' && (
                      <input
                        type="text"
                        value={q.options.join(', ')}
                        onChange={(e) => {
                          const next = [...formQuestions];
                          next[idx] = {
                            ...q,
                            options: e.target.value.split(',').map((s) => s.trim()),
                          };
                          setFormQuestions(next);
                        }}
                        placeholder="Comma-separated options (e.g. Daily, Weekly, Rarely)"
                        className="w-full rounded-lg border border-slate-700 bg-midnight-900 px-3 py-1.5 text-xs text-slate-200"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-700/60 pt-3">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingSurveyId ? 'Save New Version' : 'Create Survey'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="neon-panel w-full max-w-md rounded-3xl p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-white">Delete Survey?</h3>
            <p className="text-xs leading-relaxed text-slate-300">
              You are about to permanently delete{' '}
              <strong className="text-white">{deleteTarget.title}</strong>. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Delete Survey
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
