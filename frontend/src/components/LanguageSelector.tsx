import React from 'react';
import { Globe2, Sparkles, Languages } from 'lucide-react';
import { LANGUAGES } from '../constants/languages';
import type { TranscriptionMode } from '../types';

interface LanguageSelectorProps {
  selectedLanguage: string;
  onLanguageChange: (code: string) => void;
  mode: TranscriptionMode;
  onModeChange: (mode: TranscriptionMode) => void;
  disabled?: boolean;
  compact?: boolean;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  selectedLanguage,
  onLanguageChange,
  mode,
  onModeChange,
  disabled = false,
  compact = false,
}) => {
  const activeLang = LANGUAGES.find((l) => l.code === selectedLanguage) ?? LANGUAGES[0];

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      <div>
        <label
          htmlFor={compact ? 'language-select-hero' : 'language-select-recorder'}
          className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400"
        >
          <Globe2 className="h-3.5 w-3.5 text-cyan-400" />
          Spoken Language
        </label>
        <div className="relative">
          <select
            id={compact ? 'language-select-hero' : 'language-select-recorder'}
            value={selectedLanguage}
            disabled={disabled}
            onChange={(e) => onLanguageChange(e.target.value)}
            className="w-full appearance-none rounded-xl border border-slate-700/70 bg-midnight-900/90 px-4 py-3 pr-10 text-sm font-medium text-slate-100 transition hover:border-violet-400/60 focus:border-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code} className="bg-[#0a0f22] text-slate-100">
                {lang.name} — {lang.nativeLabel}
              </option>
            ))}
          </select>
          <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-slate-400">
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                clipRule="evenodd"
              />
            </svg>
          </span>
        </div>
        <p className="mt-1.5 text-xs text-slate-400">{activeLang.hint}</p>
      </div>

      {!compact && (
        <div>
          <span className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
            <Languages className="h-3.5 w-3.5 text-violet-400" />
            Transcription Mode
          </span>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-700/60 bg-midnight-950/70 p-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onModeChange('transcribe')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                mode === 'transcribe'
                  ? 'bg-gradient-to-r from-violet-600/90 to-indigo-600/90 text-white shadow-lg shadow-violet-900/40'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Native Script
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onModeChange('codemix')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                mode === 'codemix'
                  ? 'bg-gradient-to-r from-cyan-600/90 to-violet-600/90 text-white shadow-lg shadow-cyan-900/40'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              Code-Mixed
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            {mode === 'transcribe'
              ? 'Outputs your speech verbatim in its native script (no auto-translation).'
              : 'Ideal when naturally blending English with Indian languages (e.g., Hinglish).'}
          </p>
        </div>
      )}
    </div>
  );
};
