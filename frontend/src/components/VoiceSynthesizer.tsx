import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Download,
  FileAudio2,
  Globe2,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  UserRound,
  Volume2,
  Wand2,
} from 'lucide-react';
import { ApiClientError, base64ToBlobUrl, synthesizeSpeech } from '../services/api';
import {
  DEFAULT_TTS_MAX_TEXT_LENGTH,
  DEFAULT_TTS_SPEAKERS,
  DEFAULT_TTS_SPEAKER_ID,
  SAMPLE_SURVEY_PROMPTS,
  TTS_LANGUAGES,
} from '../constants/tts';
import type { TTSAudioFormat, TTSResponse, TTSSpeakerOption } from '../types';

interface VoiceSynthesizerProps {
  speakers?: TTSSpeakerOption[];
  defaultSpeaker?: string;
  maxTextLength?: number;
  modelName?: string;
  supportedFormats?: TTSAudioFormat[];
  incomingPrompt?: { text: string; languageCode?: string; nonce: number } | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const VoiceSynthesizer: React.FC<VoiceSynthesizerProps> = ({
  speakers,
  defaultSpeaker = DEFAULT_TTS_SPEAKER_ID,
  maxTextLength = DEFAULT_TTS_MAX_TEXT_LENGTH,
  modelName = 'bulbul:v4-flash',
  supportedFormats,
  incomingPrompt = null,
}) => {
  const speakerList = useMemo(
    () => (speakers && speakers.length > 0 ? speakers : DEFAULT_TTS_SPEAKERS),
    [speakers]
  );

  const availableFormats: TTSAudioFormat[] = useMemo(() => {
    const allowed: TTSAudioFormat[] = ['wav', 'mp3'];
    if (supportedFormats && supportedFormats.length > 0) {
      const filtered = allowed.filter((f) => supportedFormats.includes(f));
      return filtered.length > 0 ? filtered : supportedFormats;
    }
    return allowed;
  }, [supportedFormats]);

  const [text, setText] = useState<string>(SAMPLE_SURVEY_PROMPTS[0].text);
  const [languageCode, setLanguageCode] = useState<string>('en-IN');
  const [speaker, setSpeaker] = useState<string>(defaultSpeaker);
  const [outputFormat, setOutputFormat] = useState<TTSAudioFormat>('wav');
  const [pace, setPace] = useState<number>(1.0);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [result, setResult] = useState<TTSResponse | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const lastNonceRef = useRef<number>(0);

  // Keep selected speaker valid when catalog updates from /api/health
  useEffect(() => {
    if (!speakerList.some((item) => item.id === speaker)) {
      setSpeaker(speakerList[0]?.id ?? DEFAULT_TTS_SPEAKER_ID);
    }
  }, [speakerList, speaker]);

  // Accept text sent from Phase 1 TranscriptCard ("Speak Transcript")
  useEffect(() => {
    if (!incomingPrompt || incomingPrompt.nonce === lastNonceRef.current) return;
    lastNonceRef.current = incomingPrompt.nonce;
    setText(incomingPrompt.text.slice(0, maxTextLength));
    if (
      incomingPrompt.languageCode &&
      TTS_LANGUAGES.some((l) => l.code === incomingPrompt.languageCode)
    ) {
      setLanguageCode(incomingPrompt.languageCode);
    }
    setErrorMsg(null);
    setErrorCode(null);
  }, [incomingPrompt, maxTextLength]);

  // Clean up object URL on unmount to avoid leaking audio memory
  useEffect(() => {
    return () => {
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  const replaceAudioUrl = useCallback((nextUrl: string | null) => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
    }
    audioUrlRef.current = nextUrl;
    setAudioUrl(nextUrl);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPlaybackError(null);
  }, []);

  const activeSpeaker = useMemo(
    () => speakerList.find((item) => item.id === speaker) ?? speakerList[0],
    [speakerList, speaker]
  );

  const handleGenerate = useCallback(async () => {
    const cleanText = text.trim();
    if (!cleanText) {
      setErrorCode('EMPTY_TEXT');
      setErrorMsg('Please enter a survey question or message to synthesize.');
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setErrorCode(null);
    setPlaybackError(null);

    if (audioRef.current) {
      audioRef.current.pause();
    }

    try {
      const response = await synthesizeSpeech({
        text: cleanText,
        language_code: languageCode,
        speaker,
        output_format: outputFormat,
        pace,
      });

      const nextUrl = base64ToBlobUrl(response.audio_base64, response.mime_type);
      setResult(response);
      replaceAudioUrl(nextUrl);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorCode(err.code);
        setErrorMsg(
          err.requestId ? `${err.message} (Ref: ${err.requestId})` : err.message
        );
      } else {
        setErrorCode('UNKNOWN_ERROR');
        setErrorMsg('Voice generation failed unexpectedly. Please try again.');
      }
    } finally {
      setIsGenerating(false);
    }
  }, [languageCode, outputFormat, pace, replaceAudioUrl, speaker, text]);

  const handleTogglePlay = useCallback(async () => {
    const audioEl = audioRef.current;
    if (!audioEl || !audioUrl) return;
    setPlaybackError(null);

    if (isPlaying) {
      audioEl.pause();
      return;
    }
    try {
      await audioEl.play();
    } catch {
      setPlaybackError(
        'Browser playback was blocked or the audio format could not be decoded. Try downloading the file or switching to WAV/MP3.'
      );
    }
  }, [audioUrl, isPlaying]);

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const audioEl = audioRef.current;
    if (!audioEl) return;
    const nextTime = Number(event.target.value);
    audioEl.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleDownload = () => {
    if (!audioUrl || !result) return;
    const anchor = document.createElement('a');
    anchor.href = audioUrl;
    anchor.download = `voicesathi-${result.language_code}-${result.speaker}.${result.audio_format}`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const overLimit = text.length > maxTextLength;

  return (
    <section
      id="voice-generation"
      aria-label="AI Voice Generation"
      className="mx-auto max-w-4xl space-y-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-cyan-400/35 bg-cyan-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-cyan-200">
            <Sparkles className="h-3 w-3" />
            Phase 2 &bull; {modelName}
          </div>
          <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">
            AI Voice Generation
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Turn survey prompts into natural Indian-language speech using Sarvam Bulbul v4 Flash.
            Audio is generated in memory and never stored on disk.
          </p>
        </div>
      </div>

      <div className="glass-card rounded-3xl p-6 sm:p-8">
        <div className="space-y-6">
          {/* Controls Row: Language + Voice Persona */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="tts-language-select"
                className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400"
              >
                <Globe2 className="h-3.5 w-3.5 text-cyan-400" />
                Target Language
              </label>
              <select
                id="tts-language-select"
                value={languageCode}
                disabled={isGenerating}
                onChange={(e) => setLanguageCode(e.target.value)}
                className="w-full rounded-xl border border-slate-700/70 bg-midnight-900/90 px-4 py-3 text-sm font-medium text-slate-100 transition hover:border-violet-400/60 focus:border-cyan-400 disabled:opacity-50"
              >
                {TTS_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code} className="bg-[#0a0f22]">
                    {lang.name} — {lang.nativeLabel}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="tts-speaker-select"
                className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400"
              >
                <UserRound className="h-3.5 w-3.5 text-violet-400" />
                Voice Persona
              </label>
              <select
                id="tts-speaker-select"
                value={speaker}
                disabled={isGenerating}
                onChange={(e) => setSpeaker(e.target.value)}
                className="w-full rounded-xl border border-slate-700/70 bg-midnight-900/90 px-4 py-3 text-sm font-medium text-slate-100 transition hover:border-cyan-400/60 focus:border-cyan-400 disabled:opacity-50"
              >
                {speakerList.map((item) => (
                  <option key={item.id} value={item.id} className="bg-[#0a0f22]">
                    {item.name} — {item.style}
                  </option>
                ))}
              </select>
              {activeSpeaker && (
                <p className="mt-1.5 text-[11px] text-slate-400">
                  {activeSpeaker.description}{' '}
                  <span className="font-mono text-slate-500">({activeSpeaker.id})</span>
                </p>
              )}
            </div>
          </div>

          {/* Text Input & Sample Prompt Pills */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="tts-text-input"
                className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400"
              >
                <Volume2 className="h-3.5 w-3.5 text-violet-400" />
                Survey Question / Prompt Text
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {SAMPLE_SURVEY_PROMPTS.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    disabled={isGenerating}
                    onClick={() => {
                      setText(sample.text);
                      setLanguageCode(sample.language_code);
                    }}
                    className="rounded-lg border border-slate-700/60 bg-midnight-950/60 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-40"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              id="tts-text-input"
              rows={3}
              value={text}
              disabled={isGenerating}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type a survey question for VoiceSathi to speak..."
              className="w-full resize-y rounded-2xl border border-slate-700/70 bg-midnight-950/75 px-4 py-3.5 text-sm leading-relaxed text-slate-100 placeholder-slate-500 transition hover:border-violet-400/50 focus:border-cyan-400 disabled:opacity-50"
            />
            <div className="mt-1.5 flex items-center justify-between text-[11px]">
              <span className="text-slate-500">
                Any verified Bulbul v4 Flash persona can speak all 11 supported languages.
              </span>
              <span className={overLimit ? 'font-semibold text-rose-400' : 'text-slate-400'}>
                {text.length} / {maxTextLength}
              </span>
            </div>
          </div>

          {/* Format, Pace & Generate Button */}
          <div className="flex flex-col gap-4 border-t border-slate-700/50 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-5">
              {/* Audio format toggle */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-400">Format</span>
                <div className="inline-flex rounded-lg border border-slate-700/60 bg-midnight-950/80 p-0.5">
                  {availableFormats.map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => setOutputFormat(fmt)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase transition ${
                        outputFormat === fmt
                          ? 'bg-violet-600/90 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Pace slider */}
              <div className="flex items-center gap-2.5">
                <label htmlFor="tts-pace-slider" className="text-xs font-medium text-slate-400">
                  Pace
                </label>
                <input
                  id="tts-pace-slider"
                  type="range"
                  min={0.75}
                  max={1.25}
                  step={0.05}
                  value={pace}
                  disabled={isGenerating}
                  onChange={(e) => setPace(Number(e.target.value))}
                  className="h-1.5 w-24 cursor-pointer accent-cyan-400"
                />
                <span className="w-10 font-mono text-xs text-cyan-300">{pace.toFixed(2)}×</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating || overLimit || !text.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-500 px-6 py-3 text-sm font-bold text-white shadow-[0_10px_30px_-10px_rgba(34,211,238,0.55)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating Voice...
                </>
              ) : (
                <>
                  <Wand2 className="h-4 w-4" />
                  Generate Voice
                </>
              )}
            </button>
          </div>

          {/* Error Display with Retry */}
          {errorMsg && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-950/35 p-4 text-sm text-rose-100"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div>
                  <p className="font-semibold text-rose-200">
                    {errorCode ? errorCode.replace(/_/g, ' ') : 'Generation Error'}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-rose-100/85">{errorMsg}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/25"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          )}

          {/* Audio Player Result */}
          {audioUrl && result && (
            <div className="rounded-2xl border border-cyan-400/25 bg-midnight-950/70 p-5">
              <audio
                ref={audioRef}
                src={audioUrl}
                preload="metadata"
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                  setIsPlaying(false);
                  setCurrentTime(0);
                }}
                onLoadedMetadata={(e) => {
                  const target = e.currentTarget;
                  if (Number.isFinite(target.duration)) {
                    setDuration(target.duration);
                  }
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onError={() =>
                  setPlaybackError(
                    'Unable to play this audio in the browser. You can still download the file or regenerate as WAV.'
                  )
                }
              />

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause generated audio' : 'Play generated audio'}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-cyan-500 text-white shadow-lg shadow-cyan-900/35 transition hover:scale-105 active:scale-95"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5 fill-white" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5 fill-white" />
                  )}
                </button>

                <div className="min-w-[180px] flex-1 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-cyan-200">
                      {result.language_name} &bull; {activeSpeaker?.name ?? result.speaker}
                    </span>
                    <span className="font-mono text-slate-400">
                      {formatTime(currentTime)} / {formatTime(duration)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={duration > 0 ? duration : 1}
                    step={0.05}
                    value={Math.min(currentTime, duration > 0 ? duration : 1)}
                    onChange={handleSeek}
                    aria-label="Audio playback position"
                    className="h-1.5 w-full cursor-pointer accent-violet-400"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-midnight-900/80 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5 text-cyan-400" />
                  Download
                </button>
              </div>

              {playbackError && (
                <p className="mt-3 text-xs text-amber-300">{playbackError}</p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-cyan-400" />
                  {(result.processing_time_ms / 1000).toFixed(2)}s
                </span>
                <span className="inline-flex items-center gap-1">
                  <FileAudio2 className="h-3 w-3 text-violet-400" />
                  {result.audio_format.toUpperCase()} &bull; {(result.sample_rate / 1000).toFixed(1)} kHz &bull;{' '}
                  {formatBytes(result.audio_size_bytes)}
                </span>
                <span className="font-mono text-slate-500">{result.model}</span>
                <span className="font-mono text-slate-500">ID: {result.request_id}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
