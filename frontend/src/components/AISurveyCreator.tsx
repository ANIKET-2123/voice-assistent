import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  Check,
  CheckCircle2,
  Eye,
  FileText,
  FolderOpen,
  GripVertical,
  Keyboard,
  List,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Save,
  Send,
  Sparkles,
  Star,
  Trash2,
  Type as TypeIcon,
  User,
  X,
} from 'lucide-react';
import { VoiceRecorder } from './VoiceRecorder';
import { VoiceWaveform } from './VoiceWaveform';
import { AuroraWaves } from './AuroraWaves';
import {
  ApiClientError,
  generateSurveyDraft,
  listSurveyDrafts,
  publishSurveyDraft,
  refineSurveyDraft,
  saveSurveyDraft,
} from '../services/api';
import { TTS_LANGUAGES } from '../constants/tts';
import type {
  GeneratedQuestion,
  GeneratedSurveyDraft,
  MicPermissionState,
  SurveyCreatorMessage,
  SurveyDraftRecord,
  TranscriptionResult,
} from '../types';

interface AISurveyCreatorProps {
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
  onPublished?: (surveyId: string) => void;
}

const EXAMPLE_PROMPTS = [
  'Create a survey about public transportation satisfaction for college students. Include around 5 questions with rating, multiple choice and open ended questions. Make it available in English, Hindi and Kannada.',
  'Design a 4-question clinic feedback survey with waiting time rating, doctor clarity yes/no, and improvement suggestions.',
];

const SHORT_LANG_CODE: Record<string, string> = {
  'en-IN': 'EN',
  'hi-IN': 'हिं',
  'kn-IN': 'ಕ',
  'ta-IN': 'த',
  'te-IN': 'తె',
  'bn-IN': 'বাং',
  'mr-IN': 'मरा',
  'ml-IN': 'മ',
  'gu-IN': 'ગુ',
  'pa-IN': 'ਪੰ',
  'od-IN': 'ଓଡ଼ି',
};

function getQuestionTypeMeta(type: GeneratedQuestion['question_type']) {
  switch (type) {
    case 'rating':
      return {
        label: 'Rating (1–5)',
        icon: Star,
        tileClass: 'border-violet-400/40 bg-violet-500/20 text-violet-200',
      };
    case 'multiple_choice':
      return {
        label: 'Multiple Choice',
        icon: List,
        tileClass: 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200',
      };
    case 'yes_no':
      return {
        label: 'Yes / No',
        icon: Check,
        tileClass: 'border-indigo-400/40 bg-indigo-500/20 text-indigo-200',
      };
    default:
      return {
        label: 'Open Ended',
        icon: TypeIcon,
        tileClass: 'border-purple-400/40 bg-purple-500/20 text-purple-200',
      };
  }
}

export const AISurveyCreator: React.FC<AISurveyCreatorProps> = ({
  micPermission,
  onPermissionChange,
  onPublished,
}) => {
  const [prompt, setPrompt] = useState<string>('');
  const [selectedLangs, setSelectedLangs] = useState<string[]>(['en-IN', 'hi-IN', 'kn-IN']);
  const [showLangPicker, setShowLangPicker] = useState<boolean>(false);
  const [draft, setDraft] = useState<GeneratedSurveyDraft | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SurveyCreatorMessage[]>([]);
  const [savedDrafts, setSavedDrafts] = useState<SurveyDraftRecord[]>([]);
  const [showDrafts, setShowDrafts] = useState<boolean>(false);
  const [showVoice, setShowVoice] = useState<boolean>(false);
  const [voiceAutoStart, setVoiceAutoStart] = useState<number>(0);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);
  const [expandedQuestionIdx, setExpandedQuestionIdx] = useState<number | null>(null);
  const [showPreviewModal, setShowPreviewModal] = useState<boolean>(false);
  const [approved, setApproved] = useState<boolean>(false);

  const [isWorking, setIsWorking] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const refreshDrafts = useCallback(async () => {
    try {
      const list = await listSurveyDrafts();
      setSavedDrafts(list);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void refreshDrafts();
  }, [refreshDrafts]);

  const toggleLang = (code: string) => {
    setSelectedLangs((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : [...prev, code]
    );
    if (draft) {
      setDraft((prev) => {
        if (!prev) return prev;
        const exists = prev.supported_languages.includes(code);
        const next = exists
          ? prev.supported_languages.length > 1
            ? prev.supported_languages.filter((c) => c !== code)
            : prev.supported_languages
          : [...prev.supported_languages, code];
        return { ...prev, supported_languages: next };
      });
      setApproved(false);
    }
  };

  const handleSend = useCallback(
    async (textToSend?: string) => {
      const clean = (textToSend ?? prompt).trim();
      if (!clean || isWorking) return;

      setIsWorking(true);
      setErrorMsg(null);
      setStatusMsg(null);
      setApproved(false);

      const adminMsg: SurveyCreatorMessage = {
        role: 'admin',
        text: clean,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, adminMsg]);
      setPrompt('');
      setShowVoice(false);

      try {
        if (!draft) {
          const res = await generateSurveyDraft(clean, selectedLangs);
          setDraft(res.draft);
          setSelectedLangs(res.draft.supported_languages);
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              text: res.assistant_message,
              timestamp: new Date().toISOString(),
            },
          ]);
        } else {
          const res = await refineSurveyDraft(draft, clean);
          setDraft(res.draft);
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              text: res.assistant_message,
              timestamp: new Date().toISOString(),
            },
          ]);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to process AI survey request. Please try again.'
        );
      } finally {
        setIsWorking(false);
      }
    },
    [draft, isWorking, prompt, selectedLangs]
  );

  const handleVoiceTranscription = useCallback(
    (result: TranscriptionResult) => {
      if (result.transcript.trim()) {
        void handleSend(result.transcript);
      }
    },
    [handleSend]
  );

  const handleSaveDraft = async () => {
    if (!draft || isWorking) return;
    setIsWorking(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saved = await saveSurveyDraft(draft, messages, draftId);
      setDraftId(saved.draft_id);
      setStatusMsg(`Draft saved to SQLite (${saved.draft_id}). Not published yet.`);
      await refreshDrafts();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to save draft.');
    } finally {
      setIsWorking(false);
    }
  };

  const handlePublish = async () => {
    if (!draft || !approved || isWorking) return;
    setIsWorking(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await publishSurveyDraft(draft, true, draftId);
      setStatusMsg(
        `Survey "${res.survey.title}" published (v${res.survey.version}) and is now available to participants!`
      );
      setApproved(false);
      await refreshDrafts();
      onPublished?.(res.survey.id);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to publish survey.');
    } finally {
      setIsWorking(false);
    }
  };

  const loadDraft = (rec: SurveyDraftRecord) => {
    setDraftId(rec.draft_id);
    setDraft(rec.draft);
    setMessages(rec.conversation_history);
    setSelectedLangs(rec.draft.supported_languages);
    setApproved(false);
    setShowDrafts(false);
    setExpandedQuestionIdx(null);
    setStatusMsg(`Loaded draft "${rec.title}" (${rec.status}).`);
  };

  const updateQuestion = (index: number, patch: Partial<GeneratedQuestion>) => {
    if (!draft) return;
    const next = [...draft.questions];
    next[index] = { ...next[index], ...patch };
    setDraft({ ...draft, questions: next });
    setApproved(false);
  };

  const removeQuestion = (index: number) => {
    if (!draft || draft.questions.length <= 1) return;
    setDraft({ ...draft, questions: draft.questions.filter((_, i) => i !== index) });
    if (expandedQuestionIdx === index) setExpandedQuestionIdx(null);
    setApproved(false);
  };

  const addQuestion = () => {
    if (!draft) return;
    const nextIdx = draft.questions.length + 1;
    const newQuestions: GeneratedQuestion[] = [
      ...draft.questions,
      {
        question_id: `q_${nextIdx}`,
        question_text: 'New survey question?',
        question_type: 'open_ended',
        required: false,
        localized_question_text: {},
        answer_options: [],
        localized_options: {},
        validation_rules: {},
        maximum_follow_ups: 1,
      },
    ];
    setDraft({ ...draft, questions: newQuestions });
    setExpandedQuestionIdx(newQuestions.length - 1);
    setApproved(false);
  };

  const activeStep = !draft ? 1 : !approved ? 2 : 3;

  return (
    <section
      aria-label="AI Survey Creator"
      className="relative mx-auto max-w-7xl space-y-5 animate-page-in"
    >
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-white">
            AI Survey Creator
          </h2>
          <p className="text-xs text-slate-400">
            Describe by voice or text, refine conversationally, and publish only after explicit approval.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowDrafts((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/25 bg-[#10172d]/85 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50"
        >
          <FolderOpen className="h-3.5 w-3.5 text-cyan-300" />
          Saved Drafts ({savedDrafts.length})
        </button>
      </div>

      {showDrafts && (
        <div className="neon-panel rounded-2xl p-4 space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Saved Drafts in SQLite
          </p>
          {savedDrafts.length === 0 ? (
            <p className="text-xs text-slate-500">No drafts saved yet.</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {savedDrafts.map((rec) => (
                <button
                  key={rec.draft_id}
                  type="button"
                  onClick={() => loadDraft(rec)}
                  className="rounded-xl border border-slate-700/60 bg-[#0c1226] p-3 text-left transition hover:border-cyan-400/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-white">{rec.title}</span>
                    <span className="rounded-full border border-slate-600 px-2 py-0.5 text-[10px] uppercase text-slate-300">
                      {rec.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {rec.draft.questions.length} questions &bull; {rec.draft.supported_languages.join(', ')}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-100">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Split-Pane Builder Layout (Reference Image 3) */}
      <div className="grid gap-5 lg:grid-cols-[0.41fr_0.59fr]">
        {/* LEFT PANE: Conversational Voice & Text Assistant */}
        <div className="neon-panel relative flex min-h-[600px] flex-col justify-between overflow-hidden rounded-[1.75rem] p-5">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-16 -left-16 h-52 w-52 rounded-full bg-violet-600/20 blur-3xl"
          />

          {/* Chat Thread */}
          <div className="relative z-10 flex-1 space-y-4 overflow-y-auto pr-1 max-h-[380px]">
            {messages.length === 0 ? (
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 shadow-[0_0_16px_rgba(139,92,246,0.5)]">
                    <AudioLines className="h-4 w-4 text-white" />
                  </span>
                  <div className="flex-1 rounded-2xl border border-indigo-400/30 bg-gradient-to-br from-[#141a38]/95 to-[#0d1832]/95 p-4 text-xs leading-relaxed text-slate-200 shadow-[0_0_24px_-12px_rgba(34,211,238,0.4)]">
                    <p className="font-semibold text-white">
                      Tell me what survey you&apos;d like to build.
                    </p>
                    <p className="mt-1 text-slate-400">
                      Speak with the glowing microphone below or pick an example prompt:
                    </p>
                  </div>
                </div>

                {EXAMPLE_PROMPTS.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setPrompt(ex)}
                    className="ml-12 block w-[calc(100%-3rem)] rounded-2xl border border-slate-700/65 bg-[#0c1226]/90 p-3.5 text-left text-xs leading-relaxed text-slate-200 transition hover:border-cyan-400/45 hover:bg-[#101833]"
                  >
                    &ldquo;{ex}&rdquo;
                  </button>
                ))}
              </div>
            ) : (
              messages.map((m, idx) => {
                const isAi = m.role === 'assistant';
                return (
                  <div key={idx} className="flex items-start gap-3">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                        isAi
                          ? 'bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-[0_0_14px_rgba(139,92,246,0.45)]'
                          : 'bg-gradient-to-br from-purple-500 to-violet-600 text-white'
                      }`}
                    >
                      {isAi ? <AudioLines className="h-4 w-4" /> : <User className="h-4 w-4" />}
                    </span>
                    <div
                      className={`flex-1 rounded-2xl border px-4 py-3 text-xs leading-relaxed ${
                        isAi
                          ? 'border-cyan-400/35 bg-gradient-to-br from-[#141a38]/95 to-[#0b1b30]/90 text-slate-100 shadow-[0_0_24px_-12px_rgba(34,211,238,0.4)]'
                          : 'border-slate-700/70 bg-[#11182d]/90 text-slate-100'
                      }`}
                    >
                      {isAi && (
                        <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                          <CheckCircle2 className="h-3 w-3" />
                          VoiceSathi Draft Updated
                        </div>
                      )}
                      <p className="whitespace-pre-line">{m.text}</p>
                    </div>
                  </div>
                );
              })
            )}

            {isWorking && (
              <div className="flex items-center gap-2 pl-12 text-xs text-cyan-200">
                <Loader2 className="h-4 w-4 animate-spin" />
                {draft ? 'Refining survey draft...' : 'Generating structured draft...'}
              </div>
            )}
          </div>

          {/* Center Voice Hub */}
          <div className="relative z-10 mt-5 space-y-4">
            {showVoice ? (
              <div className="rounded-2xl border border-cyan-400/30 bg-[#080c1f]/90 p-3">
                <VoiceRecorder
                  languageCode={selectedLangs[0] || 'en-IN'}
                  mode="codemix"
                  micPermission={micPermission}
                  onPermissionChange={onPermissionChange}
                  onStatusChange={(s) => setIsRecordingVoice(s === 'recording')}
                  onTranscriptionSuccess={handleVoiceTranscription}
                  autoStartSignal={voiceAutoStart}
                />
              </div>
            ) : (
              <div className="flex items-center justify-center gap-4 py-1">
                <VoiceWaveform active={isRecordingVoice || isWorking} tone="cyan" bars={10} height={36} />
                <button
                  type="button"
                  disabled={isWorking}
                  onClick={() => {
                    setShowVoice(true);
                    setVoiceAutoStart((n) => n + 1);
                  }}
                  aria-label="Speak survey instructions"
                  className="cta-violet-pill flex h-16 w-16 items-center justify-center rounded-full border border-cyan-300/60 text-white shadow-[0_0_32px_rgba(99,102,241,0.65)] transition hover:scale-105 disabled:opacity-50"
                >
                  <Mic className="h-7 w-7" />
                </button>
                <VoiceWaveform active={isRecordingVoice || isWorking} tone="violet" bars={10} height={36} />
              </div>
            )}

            {/* Pill Text Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="flex items-center gap-2 rounded-full border border-indigo-400/30 bg-[#0a0f24]/95 px-4 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
            >
              <Keyboard className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <input
                type="text"
                value={prompt}
                disabled={isWorking}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  draft
                    ? 'Refine draft (e.g. "Add ticket price question")...'
                    : 'Describe your survey requirements...'
                }
                className="h-9 flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={isWorking || !prompt.trim()}
                aria-label="Send survey prompt"
                className="flex h-8 w-8 items-center justify-center rounded-full text-cyan-300 transition hover:bg-cyan-500/15 disabled:opacity-35"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>

        {/* RIGHT PANE: Structured Draft Builder & Approval Flow */}
        <div className="neon-panel relative flex min-h-[600px] flex-col overflow-hidden rounded-[1.75rem] p-5 sm:p-6">
          <AuroraWaves
            variant="stage"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-28 w-full opacity-35"
          />

          <div className="relative z-10 flex flex-1 flex-col gap-5">
            {/* 3-Step Glowing Stepper */}
            <div className="flex items-center justify-center gap-0 px-4">
              {[
                { n: 1, label: 'Describe', icon: Sparkles },
                { n: 2, label: 'Review & Edit', icon: Check },
                { n: 3, label: 'Approve & Publish', icon: Check },
              ].map((step, i) => {
                const doneOrActive = activeStep >= step.n;
                const Icon = step.icon;
                return (
                  <React.Fragment key={step.n}>
                    <div className="flex flex-col items-center gap-1">
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                          activeStep === step.n
                            ? 'border-violet-300 bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-[0_0_20px_rgba(139,92,246,0.65)]'
                            : doneOrActive
                            ? 'border-cyan-400/55 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-700 bg-[#0d1328] text-slate-500'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="text-[10px] font-medium text-slate-400">{step.label}</span>
                    </div>
                    {i < 2 && (
                      <div
                        className={`mx-2 mb-4 h-[2px] w-16 sm:w-28 rounded-full ${
                          activeStep > step.n
                            ? 'bg-gradient-to-r from-violet-500 to-cyan-400'
                            : 'bg-slate-700/70'
                        }`}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Survey Header + Language Pills */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
              <div className="flex min-w-[200px] flex-1 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-400/30 bg-indigo-500/12 text-indigo-200">
                  <FileText className="h-5 w-5" />
                </span>
                {draft ? (
                  <div className="flex-1 space-y-1.5">
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) => {
                        setDraft({ ...draft, title: e.target.value });
                        setApproved(false);
                      }}
                      className="w-full rounded-lg border border-transparent bg-transparent px-1 font-display text-base font-bold text-white hover:border-slate-700 focus:border-cyan-400 focus:bg-[#0c1226] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={draft.description}
                      onChange={(e) => {
                        setDraft({ ...draft, description: e.target.value });
                        setApproved(false);
                      }}
                      className="w-full rounded-lg border border-transparent bg-transparent px-1 text-xs text-slate-400 hover:border-slate-700 focus:border-cyan-400 focus:bg-[#0c1226] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="space-y-1 pt-0.5">
                    <p className="font-display text-base font-bold text-white">
                      Structured Survey Preview
                    </p>
                    <p className="text-xs text-slate-400">
                      Questions and translations will appear here automatically.
                    </p>
                  </div>
                )}
              </div>

              {/* Active Language Pills matching Image 3 */}
              <div className="relative flex flex-wrap items-center gap-2">
                {selectedLangs.slice(0, 3).map((code) => {
                  const meta = TTS_LANGUAGES.find((l) => l.code === code);
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => toggleLang(code)}
                      className="inline-flex items-center gap-2 rounded-xl border border-cyan-400/55 bg-[#0a1328]/90 px-3 py-1.5 text-left transition hover:bg-cyan-500/10"
                    >
                      <span className="leading-tight">
                        <span className="block text-[11px] font-semibold text-white">
                          {meta?.name ?? code}
                        </span>
                        <span className="block text-[10px] text-cyan-200/80">
                          {SHORT_LANG_CODE[code] ?? code}
                        </span>
                      </span>
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-cyan-400 text-[#070a18]">
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    </button>
                  );
                })}
                {selectedLangs.length > 3 && (
                  <span className="rounded-xl border border-slate-700 bg-[#0d1328] px-2.5 py-2 text-[11px] text-slate-300">
                    +{selectedLangs.length - 3}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowLangPicker((v) => !v)}
                  aria-label="Add or remove languages"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700/80 bg-[#0d1328] text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200"
                >
                  <Plus className="h-4 w-4" />
                </button>

                {showLangPicker && (
                  <div className="absolute right-0 top-12 z-30 w-64 rounded-2xl border border-indigo-400/30 bg-[#0c1226]/98 p-3 shadow-2xl">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Target Languages
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {TTS_LANGUAGES.map((l) => {
                        const active = selectedLangs.includes(l.code);
                        return (
                          <button
                            key={l.code}
                            type="button"
                            onClick={() => toggleLang(l.code)}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                              active
                                ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                                : 'border-slate-700 bg-[#11182b] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {l.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Question Cards Stack */}
            {!draft ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-700/70 bg-[#070a18]/40 p-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/25 bg-violet-500/10">
                  <Sparkles className="h-6 w-6 text-violet-300" />
                </div>
                <p className="text-sm font-semibold text-slate-200">No draft generated yet</p>
                <p className="max-w-sm text-xs text-slate-400">
                  Describe your survey using voice or text on the left to build a structured multilingual questionnaire here.
                </p>
              </div>
            ) : (
              <div className="flex-1 space-y-2.5 overflow-y-auto pr-1 max-h-[330px]">
                {draft.questions.map((q, idx) => {
                  const meta = getQuestionTypeMeta(q.question_type);
                  const TypeIcon = meta.icon;
                  const isExpanded = expandedQuestionIdx === idx;
                  return (
                    <div
                      key={`${q.question_id}-${idx}`}
                      className="rounded-xl border border-indigo-400/22 bg-[#0d1328]/88 px-3.5 py-3 transition hover:border-violet-400/40"
                    >
                      <div className="flex items-center gap-3">
                        <GripVertical className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${meta.tileClass}`}
                        >
                          <TypeIcon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-slate-100">
                            {q.question_text}
                          </p>
                          <p className="truncate text-[10px] text-slate-400">
                            Q{idx + 1} &bull; {q.required ? 'Required' : 'Optional'}
                            {q.question_type === 'multiple_choice' && q.answer_options.length > 0
                              ? ` • ${q.answer_options.join(', ')}`
                              : ''}
                          </p>
                        </div>

                        <span className="hidden rounded-full border border-slate-700/80 bg-[#090d20] px-2.5 py-1 text-[10px] font-medium text-slate-300 sm:inline-block">
                          {meta.label}
                        </span>

                        <button
                          type="button"
                          onClick={() => setExpandedQuestionIdx(isExpanded ? null : idx)}
                          aria-label={`Edit question ${idx + 1}`}
                          className={`rounded-lg p-1.5 transition ${
                            isExpanded
                              ? 'bg-cyan-500/15 text-cyan-200'
                              : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeQuestion(idx)}
                          disabled={draft.questions.length <= 1}
                          aria-label={`Remove question ${idx + 1}`}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-950/50 hover:text-rose-300 disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="mt-3 space-y-2.5 border-t border-slate-800/80 pt-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={q.question_type}
                              onChange={(e) =>
                                updateQuestion(idx, {
                                  question_type: e.target.value as GeneratedQuestion['question_type'],
                                })
                              }
                              className="rounded-lg border border-slate-700 bg-[#080c1f] px-2.5 py-1 text-[11px] text-slate-200"
                            >
                              <option value="open_ended">Open Ended</option>
                              <option value="yes_no">Yes / No</option>
                              <option value="rating">Rating (1–5)</option>
                              <option value="multiple_choice">Multiple Choice</option>
                            </select>
                            <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-300">
                              <input
                                type="checkbox"
                                checked={q.required}
                                onChange={(e) => updateQuestion(idx, { required: e.target.checked })}
                                className="accent-cyan-400"
                              />
                              Required
                            </label>
                          </div>
                          <input
                            type="text"
                            value={q.question_text}
                            onChange={(e) => updateQuestion(idx, { question_text: e.target.value })}
                            className="w-full rounded-lg border border-slate-700/80 bg-[#080c1f] px-3 py-1.5 text-xs text-white focus:border-cyan-400"
                          />
                          {q.question_type === 'multiple_choice' && (
                            <input
                              type="text"
                              value={q.answer_options.join(', ')}
                              onChange={(e) =>
                                updateQuestion(idx, {
                                  answer_options: e.target.value.split(',').map((s) => s.trim()),
                                })
                              }
                              placeholder="Comma-separated options"
                              className="w-full rounded-lg border border-slate-700/80 bg-[#080c1f] px-3 py-1.5 text-[11px] text-slate-200 focus:border-cyan-400"
                            />
                          )}
                          {Object.keys(q.localized_question_text).length > 0 && (
                            <div className="space-y-0.5 rounded-lg bg-[#080c1f]/70 p-2 text-[10px] text-slate-400">
                              {Object.entries(q.localized_question_text).map(([lc, txt]) => (
                                <p key={lc}>
                                  <span className="font-mono text-violet-300">{lc}:</span> {txt}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Approval Checkbox + Footer Actions Bar */}
            {draft && (
              <div className="space-y-3 border-t border-slate-800/80 pt-4">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={approved}
                    onChange={(e) => setApproved(e.target.checked)}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    I have reviewed all {draft.questions.length} questions and approve publishing this survey.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={addQuestion}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/50 bg-[#0d1328] px-4 py-2 text-xs font-semibold text-violet-100 transition hover:border-cyan-400/50 hover:bg-violet-500/10"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Question
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveDraft()}
                      disabled={isWorking}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0d1328] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save Draft
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPreviewModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-600/70 bg-[#0d1328] px-4 py-2 text-xs font-semibold text-slate-100 transition hover:border-cyan-400/50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePublish()}
                      disabled={isWorking || !approved}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 via-indigo-500 to-fuchsia-500 px-5 py-2 text-xs font-bold text-[#070a18] shadow-[0_0_24px_-4px_rgba(34,211,238,0.55)] transition hover:brightness-110 disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Publish Survey
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Clean Preview Modal */}
      {showPreviewModal && draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="neon-panel max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-white">{draft.title}</h3>
                <p className="text-xs text-slate-400">{draft.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              {draft.questions.map((q, i) => (
                <div key={q.question_id} className="rounded-xl border border-slate-800 bg-[#0b1024] p-3.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                    Q{i + 1} &bull; {getQuestionTypeMeta(q.question_type).label} &bull; {q.required ? 'Required' : 'Optional'}
                  </p>
                  <p className="mt-1 text-sm font-medium text-white">{q.question_text}</p>
                  {q.answer_options.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {q.answer_options.map((opt) => (
                        <span key={opt} className="rounded-full border border-slate-700 px-2.5 py-0.5 text-[11px] text-slate-300">
                          {opt}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
