import React, { useCallback, useRef, useState } from 'react';
import { Play, Sparkles } from 'lucide-react';
import { LanguageSelector } from '../../components/LanguageSelector';
import { VoiceRecorder } from '../../components/VoiceRecorder';
import { TranscriptCard } from '../../components/TranscriptCard';
import { VoiceSynthesizer } from '../../components/VoiceSynthesizer';
import { DEFAULT_MAX_RECORDING_SECONDS } from '../../constants/languages';
import type {
  HealthResponse,
  MicPermissionState,
  RecorderStatus,
  TranscriptionMode,
  TranscriptionResult,
} from '../../types';

interface AdminSpeechLabPageProps {
  health: HealthResponse | null;
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
}

export const AdminSpeechLabPage: React.FC<AdminSpeechLabPageProps> = ({
  health,
  micPermission,
  onPermissionChange,
}) => {
  const [labMode, setLabMode] = useState<'stt' | 'tts'>('stt');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('unknown');
  const [mode, setMode] = useState<TranscriptionMode>('transcribe');
  const [recorderStatus, setRecorderStatus] = useState<RecorderStatus>('idle');
  const [transcript, setTranscript] = useState<TranscriptionResult | null>(null);
  const [autoStartSignal, setAutoStartSignal] = useState<number>(0);
  const [incomingTtsPrompt, setIncomingTtsPrompt] = useState<{
    text: string;
    languageCode?: string;
    nonce: number;
  } | null>(null);
  const ttsSectionRef = useRef<HTMLDivElement | null>(null);

  const handleSpeakTranscript = useCallback((text: string, langCode: string | null) => {
    setLabMode('tts');
    setIncomingTtsPrompt({ text, languageCode: langCode ?? undefined, nonce: Date.now() });
    window.setTimeout(() => {
      ttsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, []);

  const maxSeconds = health?.max_recording_seconds ?? DEFAULT_MAX_RECORDING_SECONDS;

  return (
    <div className="mx-auto max-w-4xl space-y-6 animate-page-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Speech Lab</h1>
          <p className="text-xs text-slate-400">
            Direct diagnostic utilities for Sarvam Saaras v4 (STT) and Bulbul v4 Flash (TTS).
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-slate-700/70 bg-[#0D1324] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setLabMode('stt')}
            className={`rounded-lg px-4 py-1.5 transition ${
              labMode === 'stt' ? 'sidebar-nav-active text-white' : 'text-slate-400'
            }`}
          >
            Speech-to-Text
          </button>
          <button
            type="button"
            onClick={() => setLabMode('tts')}
            className={`rounded-lg px-4 py-1.5 transition ${
              labMode === 'tts' ? 'sidebar-nav-active text-white' : 'text-slate-400'
            }`}
          >
            Text-to-Speech
          </button>
        </div>
      </div>

      {labMode === 'stt' ? (
        <section aria-label="Speech Recognition Lab" className="space-y-6">
          <div className="neon-panel rounded-3xl p-6 sm:p-8">
            <div className="grid gap-8 lg:grid-cols-[1fr_1.15fr] lg:items-center">
              <div className="space-y-5">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1 text-[11px] font-semibold text-violet-200">
                  <Sparkles className="h-3 w-3 text-cyan-300" />
                  Saaras v4 &bull; Native Script &amp; Code-Mix
                </div>
                <LanguageSelector
                  selectedLanguage={selectedLanguage}
                  onLanguageChange={setSelectedLanguage}
                  mode={mode}
                  onModeChange={setMode}
                  disabled={recorderStatus !== 'idle'}
                />
                <button
                  type="button"
                  onClick={() => {
                    setTranscript(null);
                    setAutoStartSignal((n) => n + 1);
                  }}
                  disabled={recorderStatus !== 'idle'}
                  className="cta-violet-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 fill-white" />
                  Quick Record
                </button>
              </div>
              <div className="rounded-2xl border border-slate-700/50 bg-[#080B18]/65 px-5 py-8">
                <VoiceRecorder
                  languageCode={selectedLanguage}
                  mode={mode}
                  maxDurationSeconds={maxSeconds}
                  micPermission={micPermission}
                  onPermissionChange={onPermissionChange}
                  onStatusChange={setRecorderStatus}
                  onTranscriptionSuccess={(res) => setTranscript(res)}
                  autoStartSignal={autoStartSignal}
                />
              </div>
            </div>
          </div>
          {transcript && (
            <TranscriptCard
              result={transcript}
              onRetry={() => {
                setTranscript(null);
                setAutoStartSignal((n) => n + 1);
              }}
              onClear={() => setTranscript(null)}
              onSpeak={handleSpeakTranscript}
            />
          )}
        </section>
      ) : (
        <div ref={ttsSectionRef}>
          <VoiceSynthesizer
            speakers={health?.tts_speakers}
            defaultSpeaker={health?.tts_default_speaker}
            maxTextLength={health?.tts_max_text_length}
            modelName={health?.tts_model}
            supportedFormats={health?.tts_supported_formats}
            incomingPrompt={incomingTtsPrompt}
          />
        </div>
      )}
    </div>
  );
};
