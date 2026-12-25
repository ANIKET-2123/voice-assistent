import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AudioLines,
  Flag,
  Globe2,
  Keyboard,
  Loader2,
  MessageSquare,
  Mic,
  RotateCcw,
  Send,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { VoiceRecorder } from '../../components/VoiceRecorder';
import { AIVoiceOrb, type VoiceOrbState } from '../../components/AIVoiceOrb';
import { VoiceWaveform } from '../../components/VoiceWaveform';
import { BrandMark } from '../../components/BrandMark';
import {
  ApiClientError,
  base64ToBlobUrl,
  completeConversation,
  repeatConversationQuestion,
  respondToConversation,
  resumeConversation,
  skipConversationQuestion,
  switchConversationLanguage,
  synthesizeSpeech,
} from '../../services/api';
import { DEFAULT_TTS_SPEAKER_ID, TTS_LANGUAGES } from '../../constants/tts';
import type {
  ConversationSessionResponse,
  MicPermissionState,
  RecorderStatus,
  TranscriptionResult,
} from '../../types';

interface ParticipantInterviewPageProps {
  defaultSpeaker?: string;
  maxRecordingSeconds?: number;
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
}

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

const PHASE_LABELS: Record<VoiceInputPhase, string> = {
  IDLE: 'Tap the microphone to answer',
  REQUESTING_MICROPHONE: 'Allow microphone access',
  RECORDING: 'Listening...',
  FINALIZING_AUDIO: 'Processing your recording...',
  TRANSCRIBING: 'Understanding your answer...',
  TRANSCRIPT_READY: 'Review your answer',
  SUBMITTING_ANSWER: 'VoiceSathi is preparing a response',
  AI_RESPONDING: 'VoiceSathi is preparing a response',
  READY_FOR_NEXT_ANSWER: 'Tap the microphone to answer',
  ERROR: 'Please try again',
};

export const ParticipantInterviewPage: React.FC<ParticipantInterviewPageProps> = ({
  defaultSpeaker = DEFAULT_TTS_SPEAKER_ID,
  maxRecordingSeconds = 29,
  micPermission,
  onPermissionChange,
}) => {
  const { surveyId, sessionId } = useParams<{ surveyId: string; sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const initialFromNav = (location.state as { initialSession?: ConversationSessionResponse } | null)
    ?.initialSession;

  const [session, setSession] = useState<ConversationSessionResponse | null>(
    initialFromNav && initialFromNav.session_id === sessionId ? initialFromNav : null
  );
  const [loadingSession, setLoadingSession] = useState<boolean>(!session);
  const [speaker, setSpeaker] = useState<string>(defaultSpeaker);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [busyLabel, setBusyLabel] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [switchBanner, setSwitchBanner] = useState<string | null>(null);

  const [voicePhase, setVoicePhase] = useState<VoiceInputPhase>('IDLE');
  const [showVoicePanel, setShowVoicePanel] = useState<boolean>(false);
  const [showTextFallback, setShowTextFallback] = useState<boolean>(false);
  const [recorderAutoStartSignal, setRecorderAutoStartSignal] = useState<number>(0);
  const [pendingTranscript, setPendingTranscript] = useState<PendingTranscript | null>(null);
  const [textInput, setTextInput] = useState<string>('');
  const [lastSubmitFailed, setLastSubmitFailed] = useState<boolean>(false);

  const [isSynthesizingAudio, setIsSynthesizingAudio] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const activeSessionIdRef = useRef<string | null>(sessionId ?? null);
  const unmountedRef = useRef<boolean>(false);

  useEffect(() => {
    activeSessionIdRef.current = sessionId ?? null;
  }, [sessionId]);

  const stopPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      stopPlayback();
    };
  }, [stopPlayback]);

  const speakText = useCallback(
    async (textToSpeak: string, lang: string) => {
      const clean = textToSpeak.trim();
      if (!clean) return;
      stopPlayback();
      setIsSynthesizingAudio(true);
      setIsSpeaking(true);
      try {
        const ttsRes = await synthesizeSpeech({
          text: clean,
          language_code: lang,
          speaker,
          output_format: 'wav',
          pace: 1.0,
        });
        if (unmountedRef.current) return;
        const url = base64ToBlobUrl(ttsRes.audio_base64, ttsRes.mime_type);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setIsSpeaking(false);
        audio.onerror = () => setIsSpeaking(false);
        await audio.play().catch(() => setIsSpeaking(false));
      } catch {
        setIsSpeaking(false);
      } finally {
        if (!unmountedRef.current) setIsSynthesizingAudio(false);
      }
    },
    [speaker, stopPlayback]
  );

  const navigateCompleted = useCallback(
    (finalSession: ConversationSessionResponse) => {
      stopPlayback();
      // Do NOT pass or display internal session_id on the completion screen
      const answeredTopics = Object.values(finalSession.answers).map((a) => ({
        questionText: a.question_text,
        skipped: a.skipped,
      }));
      navigate('/survey/completed', {
        replace: true,
        state: {
          surveyTitle: finalSession.survey_title,
          closingMessage: finalSession.assistant_message,
          languageCode: finalSession.language_code,
          speaker,
          answeredCount: answeredTopics.filter((t) => !t.skipped).length,
          totalQuestions: finalSession.progress.total_questions,
          surveyId: surveyId || finalSession.survey_id,
        },
      });
    },
    [navigate, speaker, stopPlayback, surveyId]
  );

  const applySessionUpdate = useCallback(
    (next: ConversationSessionResponse) => {
      setSession(next);
      if (next.recommended_speaker && next.language_switch_message) {
        setSpeaker(next.recommended_speaker);
      }
      setSwitchBanner(next.language_switch_message ?? null);
      if (next.is_complete) {
        navigateCompleted(next);
        return;
      }
      if (autoSpeak && next.assistant_message) {
        void speakText(next.assistant_message, next.language_code);
      }
    },
    [autoSpeak, navigateCompleted, speakText]
  );

  // Resume session from backend if page was refreshed directly
  useEffect(() => {
    if (!sessionId || session) return;
    setLoadingSession(true);
    resumeConversation(sessionId)
      .then((restored) => {
        if (unmountedRef.current) return;
        if (restored.is_complete) {
          navigateCompleted(restored);
          return;
        }
        setSession(restored);
        if (restored.recommended_speaker) setSpeaker(restored.recommended_speaker);
        setVoicePhase('READY_FOR_NEXT_ANSWER');
      })
      .catch((err) => {
        if (unmountedRef.current) return;
        setErrorMsg(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load this survey session.'
        );
      })
      .finally(() => {
        if (!unmountedRef.current) setLoadingSession(false);
      });
  }, [navigateCompleted, session, sessionId]);

  const isVoiceBusy =
    voicePhase === 'REQUESTING_MICROPHONE' ||
    voicePhase === 'RECORDING' ||
    voicePhase === 'FINALIZING_AUDIO' ||
    voicePhase === 'TRANSCRIBING';

  const submitAnswer = useCallback(
    async (
      rawText: string,
      detectedLang?: string | null,
      detectedConf?: number | null
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed) {
        setErrorMsg("I couldn't hear that clearly. Please speak or type your answer.");
        setVoicePhase('ERROR');
        return;
      }
      if (!session || session.is_complete || isBusy || isSubmittingRef.current || isVoiceBusy) {
        return;
      }

      const targetSessionId = session.session_id;
      isSubmittingRef.current = true;
      setErrorMsg(null);
      setLastSubmitFailed(false);
      setIsBusy(true);
      setBusyLabel('VoiceSathi is preparing a response');
      setVoicePhase('AI_RESPONDING');
      stopPlayback();

      try {
        const updated = await respondToConversation(
          targetSessionId,
          trimmed,
          detectedLang,
          detectedConf
        );
        if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
        setPendingTranscript(null);
        setTextInput('');
        setShowVoicePanel(false);
        setVoicePhase('READY_FOR_NEXT_ANSWER');
        applySessionUpdate(updated);
      } catch (err) {
        if (unmountedRef.current || activeSessionIdRef.current !== targetSessionId) return;
        setPendingTranscript((prev) =>
          prev
            ? { ...prev, text: trimmed }
            : { text: trimmed, detectedLanguage: detectedLang ?? null, detectedConfidence: detectedConf ?? null }
        );
        setTextInput(trimmed);
        setLastSubmitFailed(true);
        setVoicePhase('ERROR');
        setErrorMsg(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to submit your response. Your answer is saved — tap Retry Submit.'
        );
      } finally {
        isSubmittingRef.current = false;
        if (!unmountedRef.current && activeSessionIdRef.current === targetSessionId) {
          setIsBusy(false);
          setBusyLabel('');
        }
      }
    },
    [applySessionUpdate, isBusy, isVoiceBusy, session, stopPlayback]
  );

  const handleRecorderStatus = useCallback((st: RecorderStatus) => {
    if (st === 'requesting_mic') setVoicePhase('REQUESTING_MICROPHONE');
    else if (st === 'recording') setVoicePhase('RECORDING');
    else if (st === 'finalizing') setVoicePhase('FINALIZING_AUDIO');
    else if (st === 'processing') setVoicePhase('TRANSCRIBING');
    else if (st === 'error') setVoicePhase('ERROR');
    else {
      setVoicePhase((prev) =>
        prev === 'TRANSCRIPT_READY' || prev === 'AI_RESPONDING' || prev === 'READY_FOR_NEXT_ANSWER'
          ? prev
          : 'IDLE'
      );
    }
  }, []);

  const handleRecordingStart = useCallback(() => {
    stopPlayback();
    setPendingTranscript(null);
    setLastSubmitFailed(false);
    setTextInput('');
    setErrorMsg(null);
  }, [stopPlayback]);

  const handleTranscription = useCallback((result: TranscriptionResult) => {
    const cleaned = result.transcript?.trim() ?? '';
    if (!cleaned) {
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

  const handleOpenVoice = () => {
    if (isBusy || isVoiceBusy) return;
    stopPlayback();
    setShowVoicePanel(true);
    setRecorderAutoStartSignal((n) => n + 1);
  };

  const handleRepeat = async () => {
    if (!session || isBusy || isVoiceBusy) return;
    setIsBusy(true);
    setBusyLabel('Repeating question...');
    setErrorMsg(null);
    try {
      const updated = await repeatConversationQuestion(session.session_id);
      if (!unmountedRef.current) applySessionUpdate(updated);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to repeat question.');
    } finally {
      if (!unmountedRef.current) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleSkip = async () => {
    if (!session || isBusy || isVoiceBusy) return;
    setIsBusy(true);
    setBusyLabel('Skipping question...');
    setPendingTranscript(null);
    setTextInput('');
    setErrorMsg(null);
    try {
      const updated = await skipConversationQuestion(session.session_id);
      if (!unmountedRef.current) {
        setVoicePhase('READY_FOR_NEXT_ANSWER');
        applySessionUpdate(updated);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'This question cannot be skipped.');
    } finally {
      if (!unmountedRef.current) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleLanguageSwitch = async (nextLang: string) => {
    if (!session || isBusy || isVoiceBusy || nextLang === session.language_code) return;
    setIsBusy(true);
    setBusyLabel('Switching language...');
    stopPlayback();
    setErrorMsg(null);
    try {
      const updated = await switchConversationLanguage(session.session_id, nextLang);
      if (!unmountedRef.current) applySessionUpdate(updated);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to switch language.');
    } finally {
      if (!unmountedRef.current) {
        setIsBusy(false);
        setBusyLabel('');
      }
    }
  };

  const handleEndSurvey = async () => {
    if (!session || isBusy) {
      navigate('/survey');
      return;
    }
    try {
      const completed = await completeConversation(session.session_id);
      navigateCompleted(completed);
    } catch {
      stopPlayback();
      navigate('/survey');
    }
  };

  if (loadingSession) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-sm text-slate-300">
        <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
        Connecting to your voice interview...
      </div>
    );
  }

  if (!session) {
    return (
      <div className="neon-panel mx-auto max-w-md rounded-3xl p-8 text-center space-y-4">
        <p className="font-display text-lg font-bold text-white">Session Unavailable</p>
        <p className="text-xs text-slate-400">{errorMsg || 'Please start a new voice survey.'}</p>
        <button
          type="button"
          onClick={() => navigate('/survey')}
          className="cta-violet-pill rounded-full px-6 py-2.5 text-xs font-semibold text-white"
        >
          Back to Surveys
        </button>
      </div>
    );
  }

  const activeQ = session.current_question;
  const progressPct = Math.min(
    100,
    Math.max(
      activeQ ? Math.round(((activeQ.index + 1) / Math.max(1, activeQ.total)) * 100) : 0,
      session.progress.percent
    )
  );
  const latestAssistantMsg = [...session.messages].reverse().find((m) => m.role === 'assistant');
  const isFollowUp = session.follow_up_count > 0 && Boolean(latestAssistantMsg?.text);
  const orbState: VoiceOrbState =
    voicePhase === 'ERROR' || errorMsg
      ? 'error'
      : voicePhase === 'REQUESTING_MICROPHONE' || voicePhase === 'RECORDING'
      ? 'listening'
      : voicePhase === 'FINALIZING_AUDIO' ||
        voicePhase === 'TRANSCRIBING' ||
        voicePhase === 'AI_RESPONDING' ||
        isBusy
      ? 'processing'
      : isSpeaking
      ? 'speaking'
      : 'idle';
  const stageHeadline = isBusy && busyLabel ? busyLabel : isSpeaking ? 'AI Speaking...' : PHASE_LABELS[voicePhase];

  return (
    <section aria-label="Voice Survey Interview" className="mx-auto w-full max-w-4xl space-y-6 animate-page-in">
      {/* Minimal Immersive Header — ZERO internal session IDs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button type="button" onClick={() => navigate('/survey')} title="Exit survey">
          <BrandMark />
        </button>

        <span className="order-3 w-full text-center sm:order-2 sm:w-auto">
          <span className="inline-flex items-center rounded-full border border-indigo-400/25 bg-[#0D1324]/85 px-5 py-1.5 text-xs font-medium text-slate-100">
            {session.survey_title}
          </span>
        </span>

        <div className="order-2 flex min-w-[160px] flex-col gap-1.5 sm:order-3">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="text-slate-100">
              {activeQ ? `Q ${activeQ.index + 1} of ${activeQ.total}` : 'Interview'}
            </span>
            <span className="font-mono text-cyan-300">{progressPct}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-500 to-violet-500 transition-all duration-500"
              style={{ width: `${Math.max(8, progressPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Question Card */}
      <div className="neon-panel rounded-2xl px-5 py-5 sm:px-7 sm:py-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-200/85">
              <AudioLines className="h-3.5 w-3.5 text-cyan-300" />
              <span>Voice Survey</span>
              {session.participant_name && (
                <span className="rounded-full border border-violet-400/30 bg-violet-500/10 px-2 py-0.5 text-[10px] normal-case tracking-normal text-violet-200">
                  Hi, {session.participant_name}
                </span>
              )}
            </div>
            <h1 className="font-display text-xl font-bold leading-snug text-white sm:text-2xl">
              {activeQ ? activeQ.text : session.assistant_message}
            </h1>
            <p className="text-sm text-slate-300">
              {isFollowUp
                ? latestAssistantMsg?.text
                : activeQ?.type === 'multiple_choice' && activeQ.options.length > 0
                ? `Please choose one: ${activeQ.options.join(', ')}.`
                : activeQ?.type === 'rating'
                ? 'Please rate from 1 (lowest) to 5 (highest).'
                : activeQ?.type === 'yes_no'
                ? 'Please answer Yes or No.'
                : 'Speak naturally whenever you are ready.'}
            </p>
          </div>

          <button
            type="button"
            disabled={isSynthesizingAudio}
            onClick={() => {
              if (isSpeaking) stopPlayback();
              else {
                const text = activeQ ? (isFollowUp ? latestAssistantMsg?.text || activeQ.text : activeQ.text) : session.assistant_message;
                void speakText(text, session.language_code);
              }
            }}
            aria-label={isSpeaking ? 'Stop AI audio' : 'Listen to question'}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition ${
              isSpeaking
                ? 'border-cyan-400/65 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-600/60 bg-[#0D1324] text-slate-200 hover:border-cyan-400/50'
            }`}
          >
            {isSynthesizingAudio ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isSpeaking ? (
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

        {/* Touch-friendly quick answer options */}
        {activeQ && !isBusy && !isVoiceBusy && (
          <div className="mt-4">
            {activeQ.type === 'multiple_choice' && activeQ.options.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {activeQ.options.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => void submitAnswer(opt)}
                    className="rounded-full border border-slate-700/80 bg-[#080B18]/80 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/10"
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
            {activeQ.type === 'rating' && (
              <div className="flex flex-wrap items-center gap-2">
                {[1, 2, 3, 4, 5].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => void submitAnswer(String(num))}
                    className="h-10 w-10 rounded-full border border-slate-700/80 bg-[#080B18]/80 text-sm font-bold text-slate-100 transition hover:border-cyan-400 hover:bg-cyan-500/15"
                  >
                    {num}
                  </button>
                ))}
              </div>
            )}
            {activeQ.type === 'yes_no' && (
              <div className="flex gap-2.5">
                {['Yes', 'No'].map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => void submitAnswer(choice)}
                    className="rounded-full border border-slate-700/80 bg-[#080B18]/80 px-6 py-2 text-xs font-semibold text-slate-100 transition hover:border-cyan-400/60 hover:bg-cyan-500/10"
                  >
                    {choice}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Central Voice Orb Stage */}
      <div className="flex flex-col items-center py-2">
        {showVoicePanel ? (
          <div className="w-full max-w-xl rounded-3xl border border-cyan-400/25 bg-[#090D22]/85 p-5">
            <VoiceRecorder
              languageCode={session.language_code}
              mode="codemix"
              maxDurationSeconds={maxRecordingSeconds}
              micPermission={micPermission}
              onPermissionChange={onPermissionChange}
              onStatusChange={handleRecorderStatus}
              onRecordingStart={handleRecordingStart}
              onTranscriptionSuccess={handleTranscription}
              onEmptyTranscript={() => {
                setPendingTranscript(null);
                setVoicePhase('ERROR');
                setErrorMsg("I couldn't hear that clearly. Please try again.");
              }}
              autoStartSignal={recorderAutoStartSignal}
              disabled={isBusy}
            />
          </div>
        ) : (
          <div className="flex items-center justify-center gap-4 sm:gap-8">
            <VoiceWaveform
              active={voicePhase === 'RECORDING' || isSpeaking || voicePhase === 'TRANSCRIBING'}
              tone={isSpeaking ? 'aurora' : voicePhase === 'TRANSCRIBING' ? 'violet' : 'cyan'}
              bars={12}
              height={56}
              className="hidden sm:flex"
            />
            <AIVoiceOrb
              state={orbState}
              size="lg"
              hideLabel
              showFloorRings
              centerIcon={voicePhase === 'RECORDING' ? 'stop' : 'mic'}
              label={stageHeadline}
              onClick={handleOpenVoice}
              disabled={isBusy}
            />
            <VoiceWaveform
              active={voicePhase === 'RECORDING' || isSpeaking || voicePhase === 'TRANSCRIBING'}
              tone={isSpeaking ? 'aurora' : voicePhase === 'TRANSCRIBING' ? 'violet' : 'cyan'}
              bars={12}
              height={56}
              className="hidden sm:flex"
            />
          </div>
        )}

        <p className="mt-6 text-center font-display text-2xl font-bold text-white">
          {stageHeadline}
        </p>
      </div>

      {/* Live / Recognized Transcript Card */}
      <div className="neon-panel rounded-2xl px-5 py-4 sm:px-6">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
            <MessageSquare className="h-3.5 w-3.5 text-cyan-300" />
            {pendingTranscript
              ? lastSubmitFailed
                ? 'Answer Saved — Retry Submission'
                : 'Recognized Answer'
              : 'Live Transcript'}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
            <span
              className={`h-2 w-2 rounded-full ${
                voicePhase === 'RECORDING'
                  ? 'animate-pulse bg-emerald-400'
                  : voicePhase === 'TRANSCRIBING' || voicePhase === 'FINALIZING_AUDIO' || isBusy
                  ? 'animate-pulse bg-violet-400'
                  : voicePhase === 'ERROR'
                  ? 'bg-rose-400'
                  : pendingTranscript
                  ? 'bg-cyan-400'
                  : 'bg-slate-500'
              }`}
            />
            {voicePhase === 'RECORDING'
              ? 'Capturing...'
              : voicePhase === 'TRANSCRIBING'
              ? 'Transcribing...'
              : pendingTranscript
              ? 'Ready'
              : 'Waiting'}
          </span>
        </div>

        {pendingTranscript ? (
          <div className="space-y-3">
            <input
              type="text"
              value={textInput}
              disabled={isBusy || isVoiceBusy}
              onChange={(e) => setTextInput(e.target.value)}
              aria-label="Edit recognized answer"
              className="w-full rounded-xl border border-cyan-400/25 bg-[#080B18] px-3.5 py-2.5 text-base font-medium text-white focus:border-cyan-400"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={isBusy || isVoiceBusy}
                onClick={handleOpenVoice}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-[#0D1324] px-4 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-400/50"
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
                className="cta-violet-pill inline-flex items-center gap-1.5 rounded-full px-5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {lastSubmitFailed ? 'Retry Submit' : 'Send Answer'}
              </button>
            </div>
          </div>
        ) : (
          <p className="min-h-[28px] text-base text-slate-200 sm:text-lg">
            {voicePhase === 'RECORDING' ? (
              <span className="text-cyan-100">
                Listening...{' '}
                <span className="ml-0.5 inline-block h-5 w-[2px] align-middle bg-cyan-300 animate-cursor" />
              </span>
            ) : voicePhase === 'TRANSCRIBING' ? (
              <span className="text-violet-200">Understanding your answer...</span>
            ) : (
              <span className="text-slate-400">Tap the microphone button below to speak your answer.</span>
            )}
          </p>
        )}
      </div>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Clean 3-part Control Dock */}
      <div className="mx-auto flex max-w-lg items-center justify-center gap-4 sm:gap-6">
        <button
          type="button"
          onClick={() => void handleRepeat()}
          disabled={isBusy || isVoiceBusy}
          className="inline-flex h-12 items-center gap-2 rounded-full border border-slate-600/60 bg-[#0D1324] px-5 text-xs font-semibold text-slate-100 transition hover:border-cyan-400/50 disabled:opacity-45 sm:text-sm"
        >
          <RotateCcw className="h-4 w-4" />
          <span>Repeat Question</span>
        </button>

        <button
          type="button"
          onClick={() => (showVoicePanel ? setShowVoicePanel(false) : handleOpenVoice())}
          disabled={isBusy || isVoiceBusy}
          aria-label={showVoicePanel ? 'Close recorder' : 'Start speaking'}
          className="cta-violet-pill flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-white/25 text-white disabled:opacity-55"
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
          onClick={() => void handleEndSurvey()}
          className="inline-flex h-12 items-center gap-2 rounded-full border border-slate-600/60 bg-[#0D1324] px-5 text-xs font-semibold text-rose-300 transition hover:border-rose-400/55 sm:text-sm"
        >
          <Flag className="h-4 w-4" />
          <span>End Survey</span>
        </button>
      </div>

      {/* Subtle Secondary Controls */}
      <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0D1324] px-3 py-1 text-slate-300">
          <Globe2 className="h-3 w-3 text-cyan-300" />
          <select
            aria-label="Switch language"
            value={session.language_code}
            disabled={isBusy || isVoiceBusy}
            onChange={(e) => void handleLanguageSwitch(e.target.value)}
            className="bg-transparent text-[11px] text-slate-200 focus:outline-none"
          >
            {TTS_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} className="bg-[#0a0f22]">
                {l.name} ({l.nativeLabel})
              </option>
            ))}
          </select>
        </span>

        <button
          type="button"
          onClick={() => setAutoSpeak((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 ${
            autoSpeak
              ? 'border-cyan-400/40 bg-cyan-500/10 text-cyan-200'
              : 'border-slate-700/70 bg-[#0D1324] text-slate-400'
          }`}
        >
          {autoSpeak ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
          Auto-Speak
        </button>

        <button
          type="button"
          onClick={() => setShowTextFallback((v) => !v)}
          className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0D1324] px-3 py-1 text-slate-300 hover:border-violet-400/45"
        >
          <Keyboard className="h-3 w-3" />
          Type instead
        </button>

        <button
          type="button"
          onClick={() => void handleSkip()}
          disabled={isBusy || isVoiceBusy || (activeQ?.required ?? true)}
          className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0D1324] px-3 py-1 text-slate-300 disabled:opacity-40"
        >
          <SkipForward className="h-3 w-3" />
          Skip
        </button>
      </div>

      {showTextFallback && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (textInput.trim()) void submitAnswer(textInput);
          }}
          className="neon-panel mx-auto flex max-w-2xl items-center gap-2 rounded-2xl p-2.5"
        >
          <input
            type="text"
            value={textInput}
            disabled={isBusy || isVoiceBusy}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Type your response here..."
            className="h-10 flex-1 bg-transparent px-3 text-sm text-white placeholder-slate-500 focus:outline-none"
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
    </section>
  );
};
