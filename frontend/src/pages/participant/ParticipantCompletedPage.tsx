import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CheckCircle2, Loader2, Volume2, VolumeX } from 'lucide-react';
import { base64ToBlobUrl, synthesizeSpeech } from '../../services/api';
import { DEFAULT_TTS_SPEAKER_ID } from '../../constants/tts';

interface CompletionState {
  surveyTitle?: string;
  closingMessage?: string;
  languageCode?: string;
  speaker?: string;
  answeredCount?: number;
  totalQuestions?: number;
}

/**
 * Friendly survey completion screen.
 * Intentionally never displays internal session IDs.
 */
export const ParticipantCompletedPage: React.FC = () => {
  const location = useLocation();
  const state = (location.state as CompletionState | null) ?? {};

  const closingMessage =
    state.closingMessage ||
    'Thank you for sharing your voice! Your responses have been safely recorded.';
  const [playing, setPlaying] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const handlePlayClosing = async () => {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }
    setSynthesizing(true);
    try {
      const res = await synthesizeSpeech({
        text: closingMessage,
        language_code: state.languageCode || 'en-IN',
        speaker: state.speaker || DEFAULT_TTS_SPEAKER_ID,
        output_format: 'wav',
      });
      const url = base64ToBlobUrl(res.audio_base64, res.mime_type);
      urlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setPlaying(false);
      audio.onerror = () => setPlaying(false);
      setPlaying(true);
      await audio.play().catch(() => setPlaying(false));
    } catch {
      setPlaying(false);
    } finally {
      setSynthesizing(false);
    }
  };

  return (
    <section aria-label="Survey Completed" className="mx-auto w-full max-w-lg animate-page-in">
      <div className="neon-panel rounded-[2rem] p-8 text-center space-y-6">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-emerald-400/45 bg-emerald-500/15 shadow-[0_0_32px_rgba(34,197,94,0.35)]">
          <CheckCircle2 className="h-9 w-9 text-emerald-400" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-200">
            Survey Completed
          </span>
          <h1 className="font-display text-3xl font-extrabold text-white">
            Thank You!
          </h1>
          {state.surveyTitle && (
            <p className="text-xs font-medium text-cyan-200">{state.surveyTitle}</p>
          )}
          <p className="mx-auto max-w-md text-sm leading-relaxed text-slate-300">
            {closingMessage}
          </p>
        </div>

        {typeof state.answeredCount === 'number' && typeof state.totalQuestions === 'number' && (
          <div className="rounded-2xl border border-slate-800 bg-[#0D1324]/80 px-5 py-3.5 text-xs text-slate-300">
            You answered{' '}
            <strong className="text-white">{state.answeredCount}</strong> of{' '}
            <strong className="text-white">{state.totalQuestions}</strong> questions.
          </div>
        )}

        <div className="flex flex-col items-center justify-center gap-3 pt-1 sm:flex-row">
          <button
            type="button"
            disabled={synthesizing}
            onClick={() => void handlePlayClosing()}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-cyan-400/45 bg-cyan-500/10 px-5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
          >
            {synthesizing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : playing ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
            {playing ? 'Stop Message' : 'Play Closing Message'}
          </button>

          <Link
            to="/survey"
            className="cta-violet-pill inline-flex h-11 items-center justify-center rounded-full px-6 text-xs font-semibold text-white"
          >
            Back to Surveys
          </Link>
        </div>
      </div>
    </section>
  );
};
