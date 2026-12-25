import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  Globe2,
  Loader2,
  Mic,
  User,
} from 'lucide-react';
import { AIVoiceOrb } from '../../components/AIVoiceOrb';
import { VoiceRecorder } from '../../components/VoiceRecorder';
import {
  ApiClientError,
  getSurveyDetail,
  startConversation,
} from '../../services/api';
import { TTS_LANGUAGES } from '../../constants/tts';
import type { MicPermissionState, SurveyDetail, TranscriptionResult } from '../../types';

interface ParticipantWelcomePageProps {
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
}

export const ParticipantWelcomePage: React.FC<ParticipantWelcomePageProps> = ({
  micPermission,
  onPermissionChange,
}) => {
  const { surveyId } = useParams<{ surveyId: string }>();
  const navigate = useNavigate();

  const [survey, setSurvey] = useState<SurveyDetail | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [languageCode, setLanguageCode] = useState<string>('en-IN');
  const [participantName, setParticipantName] = useState<string>('');
  const [showVoiceName, setShowVoiceName] = useState<boolean>(false);
  const [voiceNameAutoStart, setVoiceNameAutoStart] = useState<number>(0);
  const [starting, setStarting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!surveyId) return;
    let active = true;
    setLoading(true);
    getSurveyDetail(surveyId)
      .then((detail) => {
        if (!active) return;
        setSurvey(detail);
        if (detail.supported_languages.length > 0) {
          setLanguageCode(detail.supported_languages[0]);
        }
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(
          err instanceof ApiClientError ? err.message : 'Unable to load this survey.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [surveyId]);

  const handleNameTranscribed = useCallback((result: TranscriptionResult) => {
    const cleaned = result.transcript.trim();
    if (!cleaned) return;
    // Strip common spoken lead-ins so display name stays friendly and concise
    const extracted = cleaned
      .replace(/^(my name is|i am|i'm|this is|call me|mera naam)\s+/i, '')
      .replace(/[.!?।]+$/, '')
      .trim();
    setParticipantName(extracted || cleaned);
    setShowVoiceName(false);
  }, []);

  const handleStart = async (overrideName?: string | null) => {
    if (!survey || starting) return;
    setStarting(true);
    setErrorMsg(null);
    try {
      const chosen = overrideName !== undefined ? overrideName : participantName;
      const created = await startConversation(survey.id, languageCode, chosen);
      navigate(
        `/survey/${encodeURIComponent(survey.id)}/session/${encodeURIComponent(created.session_id)}`,
        { state: { initialSession: created } }
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : 'Could not start the voice survey. Please try again.'
      );
    } finally {
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
        Preparing your survey...
      </div>
    );
  }

  if (!survey) {
    return (
      <div className="neon-panel mx-auto max-w-md rounded-3xl p-8 text-center space-y-4">
        <p className="font-display text-lg font-bold text-white">Survey not found</p>
        <p className="text-xs text-slate-400">{errorMsg || 'This survey may be closed or unavailable.'}</p>
        <Link
          to="/survey"
          className="cta-violet-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Surveys
        </Link>
      </div>
    );
  }

  const estMinutes = Math.max(1, Math.ceil(survey.questions.length * 0.6));
  const langOptions = TTS_LANGUAGES.filter(
    (l) => survey.supported_languages.length === 0 || survey.supported_languages.includes(l.code)
  );

  return (
    <section aria-label="Survey Welcome and Onboarding" className="mx-auto w-full max-w-xl space-y-6 animate-page-in">
      <Link
        to="/survey"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-cyan-200"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        All Surveys
      </Link>

      <div className="neon-panel rounded-[2rem] p-6 sm:p-9 space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <AIVoiceOrb state="idle" size="sm" hideLabel centerIcon="waveform" />
          <h1 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
            {survey.title}
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-slate-300">
            {survey.description}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0D1324] px-3 py-1">
              <Clock className="h-3.5 w-3.5 text-cyan-300" />
              About {estMinutes} min
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/70 bg-[#0D1324] px-3 py-1">
              <Mic className="h-3.5 w-3.5 text-violet-300" />
              {survey.questions.length} questions
            </span>
          </div>
        </div>

        {/* Language Selection */}
        <div className="space-y-2">
          <label
            htmlFor="participant-language"
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-200"
          >
            <Globe2 className="h-3.5 w-3.5 text-cyan-300" />
            Choose your preferred language
          </label>
          <select
            id="participant-language"
            value={languageCode}
            onChange={(e) => setLanguageCode(e.target.value)}
            className="h-12 w-full rounded-2xl border border-slate-700/70 bg-[#0D1324] px-4 text-sm text-white focus:border-cyan-400"
          >
            {(langOptions.length > 0 ? langOptions : TTS_LANGUAGES).map((l) => (
              <option key={l.code} value={l.code} className="bg-[#0a0f22]">
                {l.nativeLabel} — {l.name}
              </option>
            ))}
          </select>
        </div>

        {/* Friendly Onboarding Question: What should I call you? */}
        <div className="space-y-2.5 rounded-2xl border border-indigo-400/20 bg-[#0A0F22]/75 p-4">
          <label
            htmlFor="participant-name-input"
            className="flex items-center gap-1.5 text-sm font-semibold text-white"
          >
            <User className="h-4 w-4 text-violet-300" />
            What should I call you?
          </label>
          <p className="text-xs text-slate-400">
            Optional — type your name, say it aloud, or skip and stay anonymous.
          </p>

          <div className="flex items-center gap-2 pt-1">
            <input
              id="participant-name-input"
              type="text"
              value={participantName}
              onChange={(e) => setParticipantName(e.target.value)}
              placeholder="e.g. Aniket or अनिकेत"
              className="h-12 flex-1 rounded-xl border border-slate-700/80 bg-[#080B18] px-4 text-sm text-white placeholder-slate-500 focus:border-cyan-400"
            />
            <button
              type="button"
              onClick={() => {
                setShowVoiceName(true);
                setVoiceNameAutoStart((n) => n + 1);
              }}
              aria-label="Speak your name"
              title="Speak your name"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-violet-400/45 bg-violet-500/15 text-violet-200 transition hover:bg-violet-500/25"
            >
              <Mic className="h-5 w-5" />
            </button>
          </div>

          {showVoiceName && (
            <div className="rounded-2xl border border-cyan-400/25 bg-[#080B18]/90 p-3">
              <VoiceRecorder
                languageCode={languageCode}
                mode="transcribe"
                maxDurationSeconds={8}
                micPermission={micPermission}
                onPermissionChange={onPermissionChange}
                onTranscriptionSuccess={handleNameTranscribed}
                autoStartSignal={voiceNameAutoStart}
              />
            </div>
          )}
        </div>

        {errorMsg && (
          <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-xs text-rose-100">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Primary & Anonymous CTAs */}
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <button
            type="button"
            disabled={starting}
            onClick={() => void handleStart()}
            className="cta-violet-pill inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full px-6 text-sm font-bold text-white disabled:opacity-55"
          >
            {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
            Start Voice Survey
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={starting}
            onClick={() => void handleStart(null)}
            className="h-12 rounded-full border border-slate-700/80 bg-[#0D1324] px-5 text-xs font-semibold text-slate-300 transition hover:border-cyan-400/50 hover:text-white disabled:opacity-50"
          >
            Prefer not to say
          </button>
        </div>
      </div>
    </section>
  );
};
