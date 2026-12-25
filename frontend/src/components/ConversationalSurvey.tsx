import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  Bot,
  CheckCircle2,
  ClipboardList,
  Flag,
  Globe2,
  Keyboard,
  Loader2,
  MessageSquare,
  Mic,
  Play,
  RotateCcw,
  Send,
  SkipForward,
  Sparkles,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { VoiceRecorder } from './VoiceRecorder';
import { AIVoiceOrb, type VoiceOrbState } from './AIVoiceOrb';
import { BrandMark } from './BrandMark';
import { VoiceWaveform } from './VoiceWaveform';
import { AuroraWaves } from './AuroraWaves';
import {
  ApiClientError,
  base64ToBlobUrl,
  completeConversation,
  listActiveSessions,
  listSurveys,
  repeatConversationQuestion,
  respondToConversation,
  resumeConversation,
  skipConversationQuestion,
  startConversation,
  switchConversationLanguage,
  synthesizeSpeech,
} from '../services/api';
import { getLanguageByCode } from '../constants/languages';
import {
  DEFAULT_TTS_SPEAKERS,
  DEFAULT_TTS_SPEAKER_ID,
  TTS_LANGUAGES,
} from '../constants/tts';
import type {
  ActiveSessionSummary,
  ConversationSessionResponse,
  MicPermissionState,
  RecorderStatus,
  SurveySummary,
  TranscriptionResult,
  TTSSpeakerOption,
} from '../types';

type VoiceInputPhase =
  | 'IDLE'
  | 'REQUESTING_MICROPHONE'
  | 'RECORDING'
  | 'FINALIZING_AUDIO'
  | 'TRANSCRIBING'
  | 'TRANSCRIPT_READY'
  | 'SUBMITTING_ANSWER'
  | 'AI_RESPONDING'
  | 'READY_FOR_NEXT_ANSWER'
  | 'ERROR';

interface PendingTranscript {
  text: string;
  detectedLanguage?: string | null;
  detectedConfidence?: number | null;
}

const VOICE_PHASE_LABELS: Record<VoiceInputPhase, string> = {
  IDLE: 'Tap microphone to answer',
  REQUESTING_MICROPHONE: 'Allow microphone access',
  RECORDING: 'Listening...',
  FINALIZING_AUDIO: 'Processing your recording...',
  TRANSCRIBING: 'Understanding your answer...',
  TRANSCRIPT_READY: 'Review your answer and press Send',
  SUBMITTING_ANSWER: 'VoiceSathi is preparing a response',
  AI_RESPONDING: 'VoiceSathi is preparing a response',
  READY_FOR_NEXT_ANSWER: 'Tap microphone to answer',
  ERROR: 'Please try again',
};

interface ConversationalSurveyProps {
  speakers?: TTSSpeakerOption[];
  defaultSpeaker?: string;
  maxRecordingSeconds?: number;
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
  llmConfigured?: boolean;
  llmModel?: string;
  resumeSessionId?: string | null;
  onResumeHandled?: () => void;
}

function formatStructuredValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

export const ConversationalSurvey: React.FC<ConversationalSurveyProps> = ({
  speakers,
  defaultSpeaker = DEFAULT_TTS_SPEAKER_ID,
  maxRecordingSeconds = 29,
  micPermission,
  onPermissionChange,
  llmConfigured,
  llmModel,
  resumeSessionId = null,
  onResumeHandled,
}) => {
  const speakerList = useMemo(
    () => (speakers && speakers.length > 0 ? speakers : DEFAULT_TTS_SPEAKERS),
    [speakers]
  );

  const [surveys, setSurveys] = useState<SurveySummary[]>([]);
  const [incompleteSessions, setIncompleteSessions] = useState<ActiveSessionSummary[]>([]);
  const [loadingSurveys, setLoadingSurveys] = useState<boolean>(true);
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>('');
  const [participantName, setParticipantName] = useState<string>('');
  const [onboardingStep, setOnboardingStep] = useState<'select' | 'identity' | 'confirm'>('select');
  const [languageCode, setLanguageCode] = useState<string>('en-IN');
  const [speaker, setSpeaker] = useState<string>(defaultSpeaker);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);

  const [session, setSession] = useState<ConversationSessionResponse | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [busyLabel, setBusyLabel] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [textInput, setTextInput] = useState<string>('');
  const [showVoicePanel, setShowVoicePanel] = useState<boolean>(false);
  const [showTextFallback, setShowTextFallback] = useState<boolean>(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState<boolean>(false);
  const [voicePhase, setVoicePhase] = useState<VoiceInputPhase>('IDLE');
  const [pendingTranscript, setPendingTranscript] = useState<PendingTranscript | null>(null);
  const [lastSubmitFailed, setLastSubmitFailed] = useState<boolean>(false);
  const [recorderAutoStartSignal, setRecorderAutoStartSignal] = useState<number>(0);

  // Audio playback state (reuses Phase 2 /api/tts in memory)
  const [isSynthesizingAudio, setIsSynthesizingAudio] = useState<boolean>(false);
  const [speakingMsgIndex, setSpeakingMsgIndex] = useState<number | null>(null);
  const [switchBanner, setSwitchBanner] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Concurrency and stale-callback guards
  const isSubmittingRef = useRef<boolean>(false);
  const activeSessionIdRef = useRef<string | null>(null);
  const unmountedRef = useRef<boolean>(false);

  useEffect(() => {
    activeSessionIdRef.current = session?.session_id ?? null;
  }, [session?.session_id]);

  // Cleanup audio object URL and mark unmounted
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  // Keep selected speaker valid
  useEffect(() => {
    if (!speakerList.some((s) => s.id === speaker)) {
      setSpeaker(speakerList[0]?.id ?? DEFAULT_TTS_SPEAKER_ID);
    }
  }, [speakerList, speaker]);

  // Load active surveys + incomplete sessions available for recovery
  useEffect(() => {
    let active = true;
    setLoadingSurveys(true);
    Promise.all([listSurveys(true), listActiveSessions(5, 0)])
      .then(([data, activePage]) => {
        if (!active) return;
        setSurveys(data);
        setIncompleteSessions(activePage.items);
        if (data.length > 0) {
          setSelectedSurveyId(data[0].id);
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load available surveys.'
        );
      })
      .finally(() => {
        if (active) setLoadingSurveys(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Handle explicit resume requested from Survey Management tab
  useEffect(() => {
    if (!resumeSessionId) return;
    setIsBusy(true);
    setBusyLabel('Restoring interrupted session...');
    setErrorMsg(null);
    resumeConversation(resumeSessionId)
      .then((restored) => {
        setSession(restored);
        setLanguageCode(restored.language_code);
        if (restored.recommended_speaker) {
          setSpeaker(restored.recommended_speaker);
        }
      })
      .catch((err) => {
        setErrorMsg(
          err instanceof ApiClientError ? err.message : 'Unable to resume session.'
        );
      })
      .finally(() => {
        setIsBusy(false);
        setBusyLabel('');
        onResumeHandled?.();
      });
  }, [onResumeHandled, resumeSessionId]);

  const handleResumeClick = async (targetSessionId: string) => {
    setIsBusy(true);
    setBusyLabel('Restoring session...');
    setErrorMsg(null);
    try {
      const restored = await resumeConversation(targetSessionId);
      setSession(restored);
      setLanguageCode(restored.language_code);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to resume session.');
    } finally {
      setIsBusy(false);
      setBusyLabel('');
    }
  };

  // Scroll conversation view to newest message
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [session?.messages.length]);

  const stopPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeakingMsgIndex(null);
  }, []);

  const speakText = useCallback(
    async (textToSpeak: string, lang: string, msgIndex: number | null = null) => {
      const clean = textToSpeak.trim();
      if (!clean) return;
      stopPlayback();
      setIsSynthesizingAudio(true);
      setSpeakingMsgIndex(msgIndex);

      try {
        const ttsRes = await synthesizeSpeech({
          text: clean,
          language_code: lang,
          speaker,
          output_format: 'wav',
          pace: 1.0,
        });
        const url = base64ToBlobUrl(ttsRes.audio_base64, ttsRes.mime_type);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => {
          setSpeakingMsgIndex(null);
        };
        audio.onerror = () => {
          setSpeakingMsgIndex(null);
        };
        await audio.play().catch(() => {
          // Browser autoplay may require a user click on Play
          setSpeakingMsgIndex(null);
        });
      } catch {
        // TTS errors should not break the conversation flow
        setSpeakingMsgIndex(null);
      } finally {
        setIsSynthesizingAudio(false);
      }
    },
    [speaker, stopPlayback]
  );

  const handleSessionUpdate = useCallback(
    (next: ConversationSessionResponse) => {
      setSession(next);
      setLanguageCode(next.language_code);
      if (next.recommended_speaker && speakerList.some((s) => s.id === next.recommended_speaker)) {
        // Keep user's explicit speaker unless language switched
        if (next.language_switch_message) {
          setSpeaker(next.recommended_speaker);
        }
      }
      if (next.language_switch_message) {
        setSwitchBanner(next.language_switch_message);
      } else {
        setSwitchBanner(null);
      }
      if (autoSpeak && next.assistant_message) {
        void speakText(
          next.assistant_message,
          next.language_code,
          Math.max(0, next.messages.length - 1)
        );
      }
    },
    [autoSpeak, speakText, speakerList]
  );

  const isVoiceBusy =
    voicePhase === 'REQUESTING_MICROPHONE' ||
    voicePhase === 'RECORDING' ||
    voicePhase === 'FINALIZING_AUDIO' ||
    voicePhase === 'TRANSCRIBING';

  const handleStart = async (explicitName?: string | null) => {
    if (!selectedSurveyId || isBusy || isSubmittingRef.current) return;
    setErrorMsg(null);
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setVoicePhase('IDLE');
    setIsBusy(true);
    setBusyLabel('Starting AI survey session...');
    try {
      const chosenName = explicitName !== undefined ? explicitName : participantName;
      const created = await startConversation(selectedSurveyId, languageCode, chosenName);
      if (unmountedRef.current) return;
      setShowVoicePanel(false);
      setTextInput('');
      activeSessionIdRef.current = created.session_id;
      handleSessionUpdate(created);
      setVoicePhase('READY_FOR_NEXT_ANSWER');
    } catch (err) {
      if (unmountedRef.current) return;
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : 'Could not start the survey session.'
      );
      setVoicePhase('ERROR');
    } finally {
      if (!unmountedRef.current) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const submitAnswer = useCallback(
    async (
      answerText: string,
      detectedLang?: string | null,
      detectedConf?: number | null
    ) => {
      const trimmed = answerText.trim();
      // Never invoke ConversationEngine with an empty/whitespace transcript
      if (!trimmed) {
        setErrorMsg("I couldn't hear that clearly. Please speak or type your answer before sending.");
        setVoicePhase('ERROR');
        return;
      }
      if (!session || session.is_complete) return;
      // Block duplicate submissions and submissions while voice capture/STT is running
      if (
        isBusy ||
        isSubmittingRef.current ||
        voicePhase === 'REQUESTING_MICROPHONE' ||
        voicePhase === 'RECORDING' ||
        voicePhase === 'FINALIZING_AUDIO' ||
        voicePhase === 'TRANSCRIBING'
      ) {
        return;
      }

      const targetSessionId = session.session_id;
      isSubmittingRef.current = true;
      setErrorMsg(null);
      setLastSubmitFailed(false);
      setIsBusy(true);
      setBusyLabel('VoiceSathi is preparing a response');
      setVoicePhase('SUBMITTING_ANSWER');
      stopPlayback();

      try {
        setVoicePhase('AI_RESPONDING');
        const updated = await respondToConversation(
          targetSessionId,
          trimmed,
          detectedLang,
          detectedConf
        );
        // Ignore stale responses if the user exited or switched sessions
        if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) {
          return;
        }
        setTextInput('');
        setPendingTranscript(null);
        setLastSubmitFailed(false);
        setShowVoicePanel(false);
        handleSessionUpdate(updated);
        setVoicePhase('READY_FOR_NEXT_ANSWER');
      } catch (err) {
        if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) {
          return;
        }
        // Preserve pending transcript and textInput so participant can retry without re-recording
        setPendingTranscript((prev) =>
          prev
            ? { ...prev, text: trimmed }
            : {
                text: trimmed,
                detectedLanguage: detectedLang ?? null,
                detectedConfidence: detectedConf ?? null,
              }
        );
        setTextInput(trimmed);
        setLastSubmitFailed(true);
        setVoicePhase('ERROR');
        setErrorMsg(
          err instanceof ApiClientError
            ? err.requestId
              ? `${err.message} (Ref: ${err.requestId})`
              : err.message
            : 'Unable to submit your response. Your answer is saved below — tap Retry Submit.'
        );
      } finally {
        isSubmittingRef.current = false;
        if (!unmountedRef.current && activeSessionIdRef.current === targetSessionId) {
          setIsBusy(false);
          setBusyLabel('');
        }
      }
    },
    [handleSessionUpdate, isBusy, session, stopPlayback, voicePhase]
  );

  const handleLanguageSwitch = async (nextLang: string) => {
    if (!session || isBusy || isVoiceBusy || nextLang === session.language_code) return;
    const targetSessionId = session.session_id;
    setErrorMsg(null);
    setIsBusy(true);
    setBusyLabel('Switching language...');
    stopPlayback();
    try {
      const updated = await switchConversationLanguage(targetSessionId, nextLang);
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      handleSessionUpdate(updated);
    } catch (err) {
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Unable to switch survey language.'
      );
    } finally {
      if (!unmountedRef.current && activeSessionIdRef.current === targetSessionId) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || isVoiceBusy || isSubmittingRef.current) return;
    const trimmed = textInput.trim();
    if (!trimmed) return;
    void submitAnswer(
      trimmed,
      pendingTranscript?.detectedLanguage,
      pendingTranscript?.detectedConfidence
    );
  };

  const handleRecorderStatusChange = useCallback((st: RecorderStatus) => {
    if (st === 'requesting_mic') {
      setVoicePhase('REQUESTING_MICROPHONE');
    } else if (st === 'recording') {
      setVoicePhase('RECORDING');
    } else if (st === 'finalizing') {
      setVoicePhase('FINALIZING_AUDIO');
    } else if (st === 'processing') {
      setVoicePhase('TRANSCRIBING');
    } else if (st === 'error') {
      setVoicePhase('ERROR');
    } else {
      setVoicePhase((prev) =>
        prev === 'TRANSCRIPT_READY' ||
        prev === 'SUBMITTING_ANSWER' ||
        prev === 'AI_RESPONDING' ||
        prev === 'READY_FOR_NEXT_ANSWER'
          ? prev
          : 'IDLE'
      );
    }
  }, []);

  const handleRecordingStart = useCallback(() => {
    // Anti-echo safeguard: pause any AI TTS playback before recording starts
    stopPlayback();
    // Clear previous transcript/error only when a fresh recording begins
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setTextInput('');
    setErrorMsg(null);
  }, [stopPlayback]);

  const handleVoiceTranscription = useCallback((result: TranscriptionResult) => {
    const cleaned = result.transcript?.trim() ?? '';
    if (!cleaned) {
      // Defensive guard: never forward empty STT output to ConversationEngine
      setVoicePhase('ERROR');
      setErrorMsg("I couldn't hear that clearly. Please try again.");
      return;
    }
    setErrorMsg(null);
    setLastSubmitFailed(false);
    setPendingTranscript({
      text: cleaned,
      detectedLanguage: result.language_code,
      detectedConfidence: result.language_probability,
    });
    setTextInput(cleaned);
    setShowVoicePanel(false);
    setVoicePhase('TRANSCRIPT_READY');
  }, []);

  const handleVoiceEmptyTranscript = useCallback(() => {
    // Keep recorder visible for one-tap retry without advancing conversation
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setVoicePhase('ERROR');
    setErrorMsg("I couldn't hear that clearly. Please try again.");
  }, []);

  const handleRecordAgain = useCallback(() => {
    if (isBusy || isSubmittingRef.current) return;
    stopPlayback();
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setTextInput('');
    setErrorMsg(null);
    setShowVoicePanel(true);
    setRecorderAutoStartSignal((n) => n + 1);
  }, [isBusy, stopPlayback]);

  const handleRepeat = async () => {
    if (!session || isBusy || isVoiceBusy || session.is_complete) return;
    const targetSessionId = session.session_id;
    setErrorMsg(null);
    setIsBusy(true);
    setBusyLabel('Repeating question...');
    try {
      const updated = await repeatConversationQuestion(targetSessionId);
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      handleSessionUpdate(updated);
    } catch (err) {
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to repeat question.');
    } finally {
      if (!unmountedRef.current && activeSessionIdRef.current === targetSessionId) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleSkip = async () => {
    if (!session || isBusy || isVoiceBusy || session.is_complete) return;
    const targetSessionId = session.session_id;
    setErrorMsg(null);
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setTextInput('');
    setIsBusy(true);
    setBusyLabel('Skipping question...');
    try {
      const updated = await skipConversationQuestion(targetSessionId);
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      handleSessionUpdate(updated);
      setVoicePhase('READY_FOR_NEXT_ANSWER');
    } catch (err) {
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Cannot skip this question.');
    } finally {
      if (!unmountedRef.current && activeSessionIdRef.current === targetSessionId) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleComplete = async () => {
    if (!session || isBusy || isVoiceBusy) return;
    const targetSessionId = session.session_id;
    setErrorMsg(null);
    setIsBusy(true);
    setBusyLabel('Completing survey...');
    try {
      const updated = await completeConversation(targetSessionId);
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      setPendingTranscript(null);
      setLastSubmitFailed(false);
      handleSessionUpdate(updated);
      setVoicePhase('IDLE');
    } catch (err) {
      if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Survey is not ready to complete yet.');
    } finally {
      if (!unmountedRef.current && activeSessionIdRef.current === targetSessionId) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleReset = () => {
    stopPlayback();
    activeSessionIdRef.current = null;
    isSubmittingRef.current = false;
    setSession(null);
    setOnboardingStep('select');
    setParticipantName('');
    setSwitchBanner(null);
    setErrorMsg(null);
    setTextInput('');
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setShowVoicePanel(false);
    setShowTextFallback(false);
    setShowHistoryDrawer(false);
    setVoicePhase('IDLE');
  };

  const orbState: VoiceOrbState =
    voicePhase === 'ERROR' || errorMsg
      ? 'error'
      : voicePhase === 'REQUESTING_MICROPHONE' || voicePhase === 'RECORDING'
      ? 'listening'
      : voicePhase === 'FINALIZING_AUDIO' ||
        voicePhase === 'TRANSCRIBING' ||
        voicePhase === 'SUBMITTING_ANSWER' ||
        voicePhase === 'AI_RESPONDING' ||
        isBusy
      ? 'processing'
      : speakingMsgIndex !== null
      ? 'speaking'
      : 'idle';

  const selectedSurvey = surveys.find((s) => s.id === selectedSurveyId);
  const activeQ = session?.current_question ?? null;

  // --- 1. Survey Selection & Welcome Screen ---
  if (!session) {
    return (
      <section aria-label="AI Survey Setup" className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-violet-200">
              <Sparkles className="h-3 w-3 text-cyan-300" />
              Phase 3 &bull; AI Survey Interviewer
            </div>
            <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">
              Start a Voice Survey
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Natural turn-by-turn interviews powered by Saaras v4 (STT), Bulbul v4 Flash (TTS),
              and {llmModel || 'Sarvam AI'}.
            </p>
          </div>
          {llmConfigured === false && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-200">
              <AlertCircle className="h-3.5 w-3.5" />
              LLM Key Required
            </span>
          )}
        </div>

        <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6">
          {/* Session Recovery Prompt when incomplete sessions exist in SQLite */}
          {incompleteSessions.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-400/35 bg-cyan-950/30 p-4">
              <div>
                <p className="text-xs font-semibold text-cyan-200">
                  Incomplete Survey Found — Resume Where You Left Off
                </p>
                <p className="mt-0.5 text-[11px] text-slate-300">
                  {incompleteSessions[0].survey_title} &bull; {incompleteSessions[0].preferred_language} &bull;{' '}
                  {incompleteSessions[0].answered_count}/{incompleteSessions[0].total_questions} answered
                </p>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleResumeClick(incompleteSessions[0].session_id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500/20 border border-cyan-400/40 px-4 py-2 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-500/30 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Resume Session
              </button>
            </div>
          )}

          {loadingSurveys ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
              Loading available surveys...
            </div>
          ) : surveys.length === 0 ? (
            <div className="rounded-xl border border-slate-700/60 bg-midnight-950/60 p-6 text-center text-sm text-slate-400">
              No surveys available. Ensure the FastAPI backend is running.
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
                  <ClipboardList className="h-3.5 w-3.5 text-cyan-400" />
                  Select Survey
                </span>
                <div className="grid gap-3">
                  {surveys.map((item) => {
                    const isSelected = item.id === selectedSurveyId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedSurveyId(item.id)}
                        className={`rounded-2xl border p-4 text-left transition ${
                          isSelected
                            ? 'border-cyan-400/60 bg-gradient-to-r from-violet-600/15 to-cyan-500/10 shadow-lg shadow-violet-950/40'
                            : 'border-slate-700/60 bg-midnight-950/50 hover:border-slate-500'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-display text-base font-bold text-white">
                            {item.title}
                          </h3>
                          <span className="rounded-full border border-violet-400/30 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-violet-200">
                            {item.question_count} questions
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          {item.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="conv-language-select"
                    className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400"
                  >
                    <Globe2 className="h-3.5 w-3.5 text-cyan-400" />
                    Interview Language
                  </label>
                  <select
                    id="conv-language-select"
                    value={languageCode}
                    onChange={(e) => setLanguageCode(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/70 bg-midnight-900/90 px-4 py-3 text-sm font-medium text-slate-100 focus:border-cyan-400"
                  >
                    {TTS_LANGUAGES.filter(
                      (l) => !selectedSurvey || selectedSurvey.supported_languages.includes(l.code)
                    ).map((lang) => (
                      <option key={lang.code} value={lang.code} className="bg-[#0a0f22]">
                        {lang.name} — {lang.nativeLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="conv-speaker-select"
                    className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-violet-400" />
                    Interviewer Voice
                  </label>
                  <select
                    id="conv-speaker-select"
                    value={speaker}
                    onChange={(e) => setSpeaker(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/70 bg-midnight-900/90 px-4 py-3 text-sm font-medium text-slate-100 focus:border-cyan-400"
                  >
                    {speakerList.map((s) => (
                      <option key={s.id} value={s.id} className="bg-[#0a0f22]">
                        {s.name} — {s.style}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-700/50 pt-5">
                <button
                  type="button"
                  onClick={() => setAutoSpeak((v) => !v)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                    autoSpeak
                      ? 'border-cyan-400/40 bg-cyan-500/10 text-cyan-200'
                      : 'border-slate-700/70 bg-midnight-950/60 text-slate-400'
                  }`}
                >
                  {autoSpeak ? (
                    <Volume2 className="h-3.5 w-3.5" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                  {autoSpeak ? 'Auto-speak AI replies: ON' : 'Auto-speak AI replies: OFF'}
                </button>

                {onboardingStep === 'select' ? (
                  <button
                    type="button"
                    onClick={() => setOnboardingStep('identity')}
                    disabled={!selectedSurveyId}
                    className="primary-gradient-btn inline-flex items-center gap-2 rounded-xl px-7 py-3 text-sm font-bold text-white disabled:opacity-50"
                  >
                    Continue
                  </button>
                ) : onboardingStep === 'identity' ? (
                  <button
                    type="button"
                    onClick={() => setOnboardingStep('select')}
                    className="rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-300"
                  >
                    Back
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleStart()}
                    disabled={isBusy || !selectedSurveyId}
                    className="primary-gradient-btn inline-flex items-center gap-2 rounded-xl px-7 py-3 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {isBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Starting...
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-white" />
                        Begin Voice Survey
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Step 2: Optional Participant Identity Onboarding */}
              {onboardingStep === 'identity' && (
                <div className="rounded-2xl border border-violet-400/30 bg-[#0d1324]/90 p-5 space-y-4 animate-page-in">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-cyan-500 text-white">
                      <Bot className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-white">
                        Hello! Welcome to VoiceSathi. Before we begin, what should I call you?
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Your display name is optional and only used to personalize this conversation and CSV exports.
                      </p>
                    </div>
                  </div>

                  <input
                    type="text"
                    maxLength={120}
                    value={participantName}
                    onChange={(e) => setParticipantName(e.target.value)}
                    placeholder="Enter your preferred name (e.g., Aniket)"
                    className="w-full rounded-xl border border-slate-700 bg-[#080b18] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-cyan-400"
                  />

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setParticipantName('');
                        setOnboardingStep('confirm');
                      }}
                      className="rounded-xl border border-slate-700 bg-[#11182b] px-4 py-2.5 text-xs font-semibold text-slate-300 hover:border-slate-500"
                    >
                      Prefer not to say
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnboardingStep('confirm')}
                      className="primary-gradient-btn rounded-xl px-5 py-2.5 text-xs font-bold text-white"
                    >
                      {participantName.trim() ? `Continue as ${participantName.trim()}` : 'Continue'}
                    </button>
                  </div>
                </div>
              )}

              {/* Step 3: Confirm & Start */}
              {onboardingStep === 'confirm' && (
                <div className="rounded-2xl border border-cyan-400/35 bg-cyan-950/20 p-5 space-y-3 animate-page-in">
                  <p className="text-sm font-semibold text-white">
                    {participantName.trim()
                      ? `Nice to meet you, ${participantName.trim()}! Ready to start?`
                      : 'You will participate anonymously. Ready to start?'}
                  </p>
                  <p className="text-xs text-slate-300">
                    VoiceSathi AI will conduct this interview one question at a time in{' '}
                    <strong>{getLanguageByCode(languageCode)?.name ?? languageCode}</strong>. You can speak using your microphone or type at any time.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep('identity')}
                      className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-300"
                    >
                      Edit Name
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStart()}
                      disabled={isBusy}
                      className="primary-gradient-btn inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold text-white"
                    >
                      <Play className="h-3.5 w-3.5 fill-white" />
                      Start AI Voice Interview
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/35 p-4 text-xs text-rose-100"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </section>
    );
  }

  // --- 2. Completion Screen ---
  if (session.is_complete) {
    const answerList = Object.values(session.answers);
    return (
      <section aria-label="Survey Completed" className="mx-auto max-w-4xl space-y-6">
        <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-700/50 pb-5">
            <div className="flex items-start gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                <CheckCircle2 className="h-6 w-6" />
              </span>
              <div>
                <h2 className="font-display text-2xl font-bold text-white">
                  Survey Completed!
                </h2>
                <p className="mt-1 text-sm text-slate-300">{session.assistant_message}</p>
                <p className="mt-1 font-mono text-[11px] text-slate-500">
                  Participant: {session.participant_name || 'Anonymous'} &bull; {session.language_code}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => speakText(session.assistant_message, session.language_code)}
                disabled={isSynthesizingAudio}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Play Closing
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                New Survey
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Collected Structured Responses ({answerList.length})
            </h3>
            {answerList.length === 0 ? (
              <p className="text-sm text-slate-400">No responses recorded.</p>
            ) : (
              <div className="grid gap-3">
                {answerList.map((ans) => (
                  <div
                    key={ans.question_id}
                    className="rounded-2xl border border-slate-700/50 bg-midnight-950/65 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-violet-300">
                        {ans.question_text}
                      </span>
                      {ans.skipped ? (
                        <span className="rounded-full border border-slate-600 bg-slate-800/70 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                          Skipped
                        </span>
                      ) : (
                        <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200">
                          {formatStructuredValue(ans.structured_value)}
                        </span>
                      )}
                    </div>
                    {!ans.skipped && (
                      <>
                        <p className="mt-2 text-sm text-slate-100">
                          <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                            Original:
                          </span>
                          {ans.raw_response}
                        </p>
                        {(ans.normalized_interpretation || ans.interpretation) && (
                          <p className="mt-1 text-xs text-cyan-200/90">
                            <span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                              Normalized:
                            </span>
                            {ans.normalized_interpretation || ans.interpretation}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                          <span>Confidence: {Math.round(ans.confidence * 100)}%</span>
                          {ans.original_language && (
                            <span className="rounded-md border border-slate-700/70 bg-midnight-900/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                              {ans.original_language}
                            </span>
                          )}
                          {ans.is_code_mixed && (
                            <span className="rounded-md border border-violet-400/35 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">
                              Code-mixed
                            </span>
                          )}
                          {ans.follow_ups_asked > 0 && (
                            <span>&bull; {ans.follow_ups_asked} follow-up(s)</span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  // --- 3. Active Conversational Interview Screen (Reference Image 2 Layout) ---
  const progressPct = Math.min(100, Math.max(activeQ ? Math.round(((activeQ.index + 1) / Math.max(1, activeQ.total)) * 100) : 0, session.progress.percent));
  const waveActive =
    voicePhase === 'RECORDING' ||
    speakingMsgIndex !== null ||
    voicePhase === 'TRANSCRIBING';
  const waveTone =
    voicePhase === 'RECORDING'
      ? 'cyan'
      : speakingMsgIndex !== null
      ? 'aurora'
      : voicePhase === 'TRANSCRIBING' || voicePhase === 'FINALIZING_AUDIO'
      ? 'violet'
      : 'cyan';
  const lastParticipantMsg = [...session.messages].reverse().find((m) => m.role === 'participant');
  const stageHeadline =
    isBusy && busyLabel
      ? busyLabel
      : voicePhase === 'REQUESTING_MICROPHONE'
      ? 'Allow microphone access'
      : voicePhase === 'RECORDING'
      ? 'Listening...'
      : voicePhase === 'FINALIZING_AUDIO'
      ? 'Processing your recording...'
      : voicePhase === 'TRANSCRIBING'
      ? 'Understanding your answer...'
      : voicePhase === 'SUBMITTING_ANSWER' || voicePhase === 'AI_RESPONDING'
      ? 'VoiceSathi is preparing a response'
      : voicePhase === 'TRANSCRIPT_READY'
      ? 'Review your answer'
      : voicePhase === 'ERROR'
      ? 'Please try again'
      : speakingMsgIndex !== null
      ? 'AI Speaking...'
      : 'Ready to listen';

  const latestAssistantMsg = [...session.messages].reverse().find((m) => m.role === 'assistant');
  const isFollowUpPrompt = session.follow_up_count > 0 && latestAssistantMsg?.text;

  const helperText = isFollowUpPrompt
    ? latestAssistantMsg.text
    : activeQ?.type === 'multiple_choice' && activeQ.options.length > 0
    ? `Please choose one: ${activeQ.options.join(', ')}.`
    : activeQ?.type === 'rating'
    ? 'Please rate from 1 (lowest) to 5 (highest).'
    : activeQ?.type === 'yes_no'
    ? 'Please answer Yes or No.'
    : 'Speak naturally — take your time.';

  const openVoiceAndRecord = () => {
    if (isBusy || isVoiceBusy) return;
    stopPlayback();
    setShowVoicePanel(true);
    setRecorderAutoStartSignal((n) => n + 1);
  };

  return (
    <section
      aria-label="Active Voice Survey"
      className="relative mx-auto max-w-5xl overflow-hidden rounded-[2rem] border border-indigo-400/20 bg-[#060918]/90 px-4 py-6 shadow-[0_30px_90px_-30px_rgba(0,0,0,0.95)] sm:px-8 sm:py-8 animate-page-in"
    >
      {/* Decorative pure SVG aurora floor ribbons */}
      <AuroraWaves
        variant="stage"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-44 w-full opacity-55"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 -top-20 h-64 w-64 rounded-full bg-violet-600/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 top-10 h-64 w-64 rounded-full bg-cyan-500/15 blur-3xl"
      />

      <div className="relative z-10 flex flex-col gap-6">
        {/* Minimal Immersive Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleReset}
            className="transition hover:opacity-90"
            title="Exit survey"
          >
            <BrandMark />
          </button>

          <div className="order-3 w-full text-center sm:order-2 sm:w-auto">
            <span className="inline-flex items-center gap-2 rounded-full border border-indigo-400/25 bg-[#0d132b]/85 px-5 py-1.5 text-xs font-medium text-slate-100 shadow-[0_0_24px_-10px_rgba(99,102,241,0.5)]">
              {session.survey_title}
            </span>
          </div>

          <div className="order-2 flex min-w-[165px] flex-col gap-1.5 sm:order-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-100">
                {activeQ ? `Q ${activeQ.index + 1} of ${activeQ.total}` : 'Survey Active'}
              </span>
              <span className="font-mono text-cyan-300">{progressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-500 to-violet-500 transition-all duration-500 shadow-[0_0_12px_rgba(34,211,238,0.65)]"
                style={{ width: `${Math.max(8, progressPct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Question Spotlight Card */}
        <div className="neon-panel mx-auto w-full max-w-3xl rounded-2xl px-5 py-5 sm:px-7 sm:py-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-200/85">
                <AudioLines className="h-3.5 w-3.5 text-cyan-300" />
                <span>Voice Survey</span>
                {session.follow_up_count > 0 && (
                  <span className="rounded-full border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] tracking-normal text-violet-200">
                    Follow-up {session.follow_up_count}/{session.max_follow_ups}
                  </span>
                )}
                {session.is_code_mixed && (
                  <span className="rounded-full border border-cyan-400/35 bg-cyan-500/12 px-2 py-0.5 text-[10px] tracking-normal text-cyan-200">
                    Code-Mixed
                  </span>
                )}
              </div>
              <h2 className="font-display text-xl font-bold leading-snug text-white sm:text-2xl">
                {activeQ ? activeQ.text : session.assistant_message}
              </h2>
              <p className="text-sm leading-relaxed text-slate-300">{helperText}</p>
            </div>

            <button
              type="button"
              onClick={() => {
                if (speakingMsgIndex !== null) {
                  stopPlayback();
                } else {
                  void speakText(
                    activeQ ? (isFollowUpPrompt ? latestAssistantMsg.text : activeQ.text) : session.assistant_message,
                    session.language_code,
                    Math.max(0, session.messages.length - 1)
                  );
                }
              }}
              disabled={isSynthesizingAudio}
              title={speakingMsgIndex !== null ? 'Stop AI audio' : 'Read question aloud'}
              aria-label={speakingMsgIndex !== null ? 'Stop AI audio' : 'Read question aloud'}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition ${
                speakingMsgIndex !== null
                  ? 'border-cyan-400/65 bg-cyan-500/15 text-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.4)]'
                  : 'border-slate-600/60 bg-[#0d1328]/80 text-slate-200 hover:border-cyan-400/50 hover:text-cyan-200'
              }`}
            >
              {isSynthesizingAudio ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : speakingMsgIndex !== null ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
          </div>

          {switchBanner && (
            <div className="mt-3 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100">
              {switchBanner}
            </div>
          )}

          {/* Subtle quick option chips */}
          {activeQ && !isBusy && !isVoiceBusy && (
            <div className="mt-4">
              {activeQ.type === 'multiple_choice' && activeQ.options.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {activeQ.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => void submitAnswer(opt)}
                      className="rounded-full border border-slate-700/80 bg-[#090d20]/80 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/10 hover:text-cyan-100"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}
              {activeQ.type === 'rating' && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-slate-400">Quick rating:</span>
                  {[1, 2, 3, 4, 5].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => void submitAnswer(String(num))}
                      className="h-8 w-8 rounded-full border border-slate-700/80 bg-[#090d20]/80 text-xs font-bold text-slate-200 transition hover:border-cyan-400 hover:bg-cyan-500/15 hover:text-cyan-100"
                    >
                      {num}
                    </button>
                  ))}
                </div>
              )}
              {activeQ.type === 'yes_no' && (
                <div className="flex gap-2">
                  {['Yes', 'No'].map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => void submitAnswer(choice)}
                      className="rounded-full border border-slate-700/80 bg-[#090d20]/80 px-5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/10 hover:text-cyan-100"
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Center Hero Stage: Symmetric Waveforms + Luminous Orb OR Live VoiceRecorder */}
        <div className="flex flex-col items-center py-2">
          {showVoicePanel ? (
            <div className="w-full max-w-xl rounded-3xl border border-cyan-400/25 bg-[#090d22]/85 p-5 shadow-[0_0_50px_-20px_rgba(34,211,238,0.35)]">
              <VoiceRecorder
                languageCode={session.language_code}
                mode="codemix"
                maxDurationSeconds={maxRecordingSeconds}
                micPermission={micPermission}
                onPermissionChange={onPermissionChange}
                onStatusChange={handleRecorderStatusChange}
                onRecordingStart={handleRecordingStart}
                onTranscriptionSuccess={handleVoiceTranscription}
                onEmptyTranscript={handleVoiceEmptyTranscript}
                autoStartSignal={recorderAutoStartSignal}
                disabled={isBusy}
              />
            </div>
          ) : (
            <div className="flex items-center justify-center gap-4 sm:gap-8">
              <VoiceWaveform
                active={waveActive}
                tone={waveTone}
                bars={12}
                height={58}
                className="hidden sm:flex"
              />
              <AIVoiceOrb
                state={orbState}
                size="lg"
                hideLabel
                showFloorRings
                centerIcon={voicePhase === 'RECORDING' ? 'stop' : 'mic'}
                label={stageHeadline}
                onClick={openVoiceAndRecord}
                disabled={isBusy}
              />
              <VoiceWaveform
                active={waveActive}
                tone={waveTone}
                bars={12}
                height={58}
                className="hidden sm:flex"
              />
            </div>
          )}

          <p className="mt-6 font-display text-2xl font-bold tracking-tight text-white">
            {stageHeadline}
          </p>
        </div>

        {/* Live / Recognized Transcript Pill Card */}
        <div className="neon-panel mx-auto w-full max-w-3xl rounded-2xl px-5 py-4 sm:px-6">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
              <MessageSquare className="h-3.5 w-3.5 text-cyan-300" />
              {pendingTranscript
                ? lastSubmitFailed
                  ? 'Answer Saved — Retry Submission'
                  : 'Recognized Answer'
                : 'Live Transcript'}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium">
              <span
                className={`h-2 w-2 rounded-full ${
                  voicePhase === 'RECORDING'
                    ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_#34d399]'
                    : voicePhase === 'FINALIZING_AUDIO' || voicePhase === 'TRANSCRIBING' || isBusy
                    ? 'animate-pulse bg-violet-400'
                    : voicePhase === 'ERROR'
                    ? 'bg-rose-400'
                    : pendingTranscript
                    ? 'bg-cyan-400'
                    : 'bg-slate-500'
                }`}
              />
              <span className="text-slate-300">
                {voicePhase === 'RECORDING'
                  ? 'Capturing...'
                  : voicePhase === 'FINALIZING_AUDIO'
                  ? 'Finalizing...'
                  : voicePhase === 'TRANSCRIBING'
                  ? 'Transcribing...'
                  : voicePhase === 'ERROR'
                  ? 'Retry needed'
                  : pendingTranscript
                  ? 'Ready'
                  : 'Waiting'}
              </span>
            </span>
          </div>

          {pendingTranscript ? (
            <div className="space-y-3" data-testid="transcript-ready-card">
              <input
                type="text"
                value={textInput}
                disabled={isBusy || isVoiceBusy}
                onChange={(e) => setTextInput(e.target.value)}
                aria-label="Edit recognized answer"
                className="w-full rounded-xl border border-cyan-400/25 bg-[#070a18]/80 px-3.5 py-2.5 text-base font-medium text-white focus:border-cyan-400"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {pendingTranscript.detectedLanguage && (
                    <span className="rounded-full border border-violet-400/35 bg-violet-500/15 px-2.5 py-0.5 font-mono text-[10px] text-violet-200">
                      Detected: {pendingTranscript.detectedLanguage}
                      {typeof pendingTranscript.detectedConfidence === 'number' &&
                        pendingTranscript.detectedConfidence > 0 && (
                          <span> ({Math.round(pendingTranscript.detectedConfidence * 100)}%)</span>
                        )}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy || isVoiceBusy}
                    onClick={handleRecordAgain}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-[#0d1328] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-400/50 disabled:opacity-50"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    Record Again
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || isVoiceBusy || !textInput.trim()}
                    onClick={() =>
                      void submitAnswer(
                        textInput,
                        pendingTranscript.detectedLanguage,
                        pendingTranscript.detectedConfidence
                      )
                    }
                    className="cta-violet-pill inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {lastSubmitFailed ? 'Retry Submit' : 'Send Answer'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="min-h-[30px] text-base font-medium text-slate-100 sm:text-lg">
              {voicePhase === 'RECORDING' ? (
                <span className="text-cyan-100">
                  Listening to your answer...{' '}
                  <span className="ml-0.5 inline-block h-5 w-[2px] align-middle bg-cyan-300 animate-cursor" />
                </span>
              ) : voicePhase === 'FINALIZING_AUDIO' ? (
                <span className="text-indigo-200">Processing your recording...</span>
              ) : voicePhase === 'TRANSCRIBING' ? (
                <span className="text-violet-200">Understanding your answer...</span>
              ) : lastParticipantMsg ? (
                <span className="text-slate-200">{lastParticipantMsg.text}</span>
              ) : (
                <span className="text-slate-400">
                  Tap the microphone to answer aloud, or use &ldquo;Type Answer&rdquo; below.
                </span>
              )}
            </p>
          )}
        </div>

        {/* Error Banner */}
        {errorMsg && (
          <div
            role="alert"
            className="mx-auto flex w-full max-w-3xl items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-100"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Primary 3-Part Control Dock (matches Reference Image 2) */}
        <div className="mx-auto flex w-full max-w-xl items-center justify-center gap-4 pt-1 sm:gap-6">
          <button
            type="button"
            onClick={handleRepeat}
            disabled={isBusy || isVoiceBusy}
            className="inline-flex h-12 items-center gap-2 rounded-full border border-slate-600/60 bg-[#0d1328]/85 px-5 text-xs font-semibold text-slate-100 transition hover:border-cyan-400/50 hover:text-cyan-100 disabled:opacity-45 sm:px-6 sm:text-sm"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Repeat Question</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (showVoicePanel) {
                setShowVoicePanel(false);
              } else {
                openVoiceAndRecord();
              }
            }}
            disabled={isBusy || isVoiceBusy}
            aria-label={showVoicePanel ? 'Close recorder panel' : 'Start voice answer'}
            className="cta-violet-pill flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-white/25 text-white shadow-[0_0_38px_rgba(139,92,246,0.72)] disabled:opacity-55"
          >
            {isBusy || voicePhase === 'FINALIZING_AUDIO' || voicePhase === 'TRANSCRIBING' ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : showVoicePanel ? (
              <span className="h-5 w-5 rounded-[4px] bg-white" />
            ) : (
              <Mic className="h-6 w-6" />
            )}
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-12 items-center gap-2 rounded-full border border-slate-600/60 bg-[#0d1328]/85 px-5 text-xs font-semibold text-rose-300 transition hover:border-rose-400/55 hover:bg-rose-950/30 hover:text-rose-200 sm:px-6 sm:text-sm"
          >
            <Flag className="h-4 w-4" />
            <span>End Survey</span>
          </button>
        </div>

        {/* Compact Secondary Controls Strip (keeps stage clean while preserving every feature) */}
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-center gap-2 pt-1 text-[11px]">
          <label htmlFor="active-lang-switch" className="sr-only">
            Switch interview language
          </label>
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0c1226]/80 px-2.5 py-1 text-slate-300">
            <Globe2 className="h-3 w-3 text-cyan-300" />
            <select
              id="active-lang-switch"
              value={session.language_code}
              disabled={isBusy || isVoiceBusy}
              onChange={(e) => void handleLanguageSwitch(e.target.value)}
              className="bg-transparent text-[11px] font-medium text-slate-200 focus:outline-none disabled:opacity-50"
            >
              {TTS_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code} className="bg-[#0a0f22]">
                  {lang.name} ({lang.nativeLabel})
                </option>
              ))}
            </select>
          </span>

          <button
            type="button"
            onClick={() => setAutoSpeak((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-medium transition ${
              autoSpeak
                ? 'border-cyan-400/40 bg-cyan-500/10 text-cyan-200'
                : 'border-slate-700/70 bg-[#0c1226]/80 text-slate-400'
            }`}
          >
            {autoSpeak ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
            Auto-Speak
          </button>

          <button
            type="button"
            onClick={() => setShowTextFallback((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-medium transition ${
              showTextFallback
                ? 'border-violet-400/45 bg-violet-500/15 text-violet-100'
                : 'border-slate-700/70 bg-[#0c1226]/80 text-slate-300 hover:border-violet-400/40'
            }`}
          >
            <Keyboard className="h-3 w-3" />
            Type Answer
          </button>

          <button
            type="button"
            onClick={handleSkip}
            disabled={isBusy || isVoiceBusy || (activeQ?.required ?? true)}
            title={
              activeQ?.required
                ? 'This question is required and cannot be skipped.'
                : 'Skip this optional question'
            }
            className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0c1226]/80 px-3 py-1 font-medium text-slate-300 transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SkipForward className="h-3 w-3" />
            Skip
          </button>

          <button
            type="button"
            onClick={() => setShowHistoryDrawer((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0c1226]/80 px-3 py-1 font-medium text-slate-300 transition hover:border-slate-500"
          >
            <MessageSquare className="h-3 w-3" />
            History ({session.messages.length})
          </button>

          <button
            type="button"
            onClick={handleComplete}
            disabled={isBusy || isVoiceBusy}
            className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3 py-1 font-semibold text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-40"
          >
            <CheckCircle2 className="h-3 w-3" />
            Complete
          </button>
        </div>

        {/* Collapsible Text Input Fallback */}
        {showTextFallback && (
          <form
            onSubmit={handleTextSubmit}
            className="neon-panel mx-auto flex w-full max-w-3xl items-center gap-2 rounded-2xl p-2.5"
          >
            <input
              type="text"
              value={textInput}
              disabled={isBusy || isVoiceBusy}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                isVoiceBusy
                  ? VOICE_PHASE_LABELS[voicePhase]
                  : 'Type your response here...'
              }
              className="h-10 flex-1 rounded-xl bg-transparent px-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isBusy || isVoiceBusy || !textInput.trim()}
              className="cta-violet-pill inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </form>
        )}

        {/* Collapsible Conversation History Drawer */}
        {showHistoryDrawer && (
          <div className="neon-panel mx-auto max-h-72 w-full max-w-3xl space-y-3 overflow-y-auto rounded-2xl p-4">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Conversation History</span>
              {session.detected_language && (
                <span>
                  Detected: {getLanguageByCode(session.detected_language)?.name ?? session.detected_language}
                </span>
              )}
            </div>
            {session.messages.map((msg, idx) => {
              const isAssistant = msg.role === 'assistant';
              return (
                <div
                  key={`${idx}-${msg.timestamp}`}
                  className={`flex items-start gap-2.5 ${isAssistant ? '' : 'flex-row-reverse'}`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      isAssistant
                        ? 'bg-gradient-to-br from-violet-600 to-indigo-600 text-white'
                        : 'bg-gradient-to-br from-cyan-500 to-sky-600 text-white'
                    }`}
                  >
                    {isAssistant ? <Bot className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
                  </span>
                  <div
                    className={`max-w-[82%] rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                      isAssistant
                        ? 'border-violet-400/20 bg-[#11182b] text-slate-100'
                        : 'border-cyan-400/25 bg-cyan-950/35 text-cyan-50'
                    }`}
                  >
                    <p className="whitespace-pre-line">{msg.text}</p>
                  </div>
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>
        )}
      </div>
    </section>
  );
};
