import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Globe2, Loader2, Mic } from 'lucide-react';
import { AIVoiceOrb } from '../../components/AIVoiceOrb';
import { ApiClientError, listSurveys } from '../../services/api';
import type { SurveySummary } from '../../types';

function estimateMinutes(questionCount: number): string {
  const mins = Math.max(1, Math.ceil(questionCount * 0.6));
  return `~${mins} min`;
}

export const ParticipantCatalogPage: React.FC = () => {
  const [surveys, setSurveys] = useState<SurveySummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listSurveys(true)
      .then((data) => {
        if (active) setSurveys(data);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof ApiClientError
              ? err.message
              : 'Unable to load available surveys right now.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section aria-label="Voice Surveys" className="mx-auto w-full max-w-2xl space-y-8 animate-page-in">
      {/* Friendly Hero */}
      <div className="flex flex-col items-center gap-5 text-center">
        <AIVoiceOrb state="idle" size="md" hideLabel centerIcon="waveform" />
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Your Voice Matters.
          </h1>
          <p className="mx-auto max-w-md text-sm leading-relaxed text-slate-300 sm:text-base">
            Share your thoughts naturally by speaking in your preferred language. No long forms to type.
          </p>
        </div>
      </div>

      {/* Survey List */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
          Loading surveys...
        </div>
      ) : errorMsg ? (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-950/35 p-5 text-center text-sm text-rose-100">
          {errorMsg}
        </div>
      ) : surveys.length === 0 ? (
        <div className="neon-panel rounded-3xl p-8 text-center space-y-2">
          <p className="font-display text-base font-bold text-white">No surveys are open right now</p>
          <p className="text-xs text-slate-400">Please check back shortly.</p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {surveys.map((survey) => (
            <Link
              key={survey.id}
              to={`/survey/${encodeURIComponent(survey.id)}`}
              className="neon-panel group flex flex-col gap-4 rounded-3xl p-6 transition hover:border-cyan-400/55 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-2">
                <h2 className="font-display text-lg font-bold text-white group-hover:text-cyan-100">
                  {survey.title}
                </h2>
                <p className="text-xs leading-relaxed text-slate-300 sm:text-sm">
                  {survey.description}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-cyan-300" />
                    {estimateMinutes(survey.question_count)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Mic className="h-3.5 w-3.5 text-violet-300" />
                    {survey.question_count} questions
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Globe2 className="h-3.5 w-3.5 text-indigo-300" />
                    {survey.supported_languages.length} languages
                  </span>
                </div>
              </div>

              <span className="cta-violet-pill inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white">
                Start
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
};
