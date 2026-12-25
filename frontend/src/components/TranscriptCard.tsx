import React, { useState } from 'react';
import {
  Check,
  Copy,
  Globe2,
  RotateCcw,
  Trash2,
  Clock,
  FileAudio2,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { getLanguageByCode } from '../constants/languages';
import type { TranscriptionResult } from '../types';

interface TranscriptCardProps {
  result: TranscriptionResult;
  onRetry: () => void;
  onClear: () => void;
  onSpeak?: (text: string, languageCode: string | null) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const TranscriptCard: React.FC<TranscriptCardProps> = ({
  result,
  onRetry,
  onClear,
  onSpeak,
}) => {
  const [copied, setCopied] = useState(false);

  const langInfo = getLanguageByCode(result.language_code);
  const displayLanguage =
    result.language_name || langInfo?.name || result.language_code || 'Unknown';
  const confidencePct =
    typeof result.language_probability === 'number'
      ? Math.round(result.language_probability * 100)
      : null;

  const handleCopy = async () => {
    if (!result.transcript) return;
    try {
      await navigator.clipboard.writeText(result.transcript);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be blocked in insecure contexts
    }
  };

  return (
    <div className="glass-card overflow-hidden rounded-2xl p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700/50 pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/35 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-200">
            <Globe2 className="h-3.5 w-3.5" />
            {displayLanguage}
            {langInfo && langInfo.nativeLabel !== displayLanguage && (
              <span className="text-cyan-300/80">({langInfo.nativeLabel})</span>
            )}
          </span>
          {confidencePct !== null && (
            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200">
              {confidencePct}% confidence
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-full border border-violet-400/30 bg-violet-500/10 px-2.5 py-1 text-[11px] font-medium text-violet-200">
            <Sparkles className="h-3 w-3" />
            {result.mode === 'codemix' ? 'Code-Mixed' : 'Native Script'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          disabled={!result.transcript}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-midnight-900/70 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 hover:text-white disabled:opacity-40"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy
            </>
          )}
        </button>
      </div>

      {/* Transcript Text */}
      <div className="my-5 rounded-xl border border-slate-700/45 bg-midnight-950/65 p-5">
        {result.transcript.trim() ? (
          <p className="text-lg font-medium leading-relaxed text-slate-50 sm:text-xl">
            {result.transcript}
          </p>
        ) : (
          <p className="text-sm italic text-slate-400">
            No recognizable speech was detected in this recording. Try speaking closer to the microphone.
          </p>
        )}
      </div>

      <p className="mb-5 text-[11px] text-slate-400">
        Original transcript returned directly from Sarvam <span className="font-mono text-slate-300">{result.model}</span> — automatic translation is disabled.
      </p>

      {/* Metadata strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-700/50 pt-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3 text-cyan-400" />
            {(result.processing_time_ms / 1000).toFixed(2)}s
          </span>
          <span className="inline-flex items-center gap-1">
            <FileAudio2 className="h-3 w-3 text-violet-400" />
            {result.audio_format} &bull; {formatBytes(result.audio_size_bytes)}
          </span>
          <span className="font-mono text-slate-500">ID: {result.request_id}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onSpeak && result.transcript.trim() && (
            <button
              type="button"
              onClick={() => onSpeak(result.transcript, result.language_code)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Speak with AI
            </button>
          )}
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-transparent px-4 py-2 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:bg-slate-800/50 hover:text-white"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Transcript
          </button>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-900/30 transition hover:brightness-110"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Record Again
          </button>
        </div>
      </div>
    </div>
  );
};
