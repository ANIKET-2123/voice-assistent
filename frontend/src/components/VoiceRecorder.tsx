import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  Square,
  Volume2,
  ShieldAlert,
} from 'lucide-react';
import { ApiClientError, transcribeAudio } from '../services/api';
import { DEFAULT_MAX_RECORDING_SECONDS } from '../constants/languages';
import type {
  MicPermissionState,
  RecorderStatus,
  TranscriptionMode,
  TranscriptionResult,
} from '../types';

interface VoiceRecorderProps {
  languageCode: string;
  mode: TranscriptionMode;
  maxDurationSeconds?: number;
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
  onStatusChange?: (status: RecorderStatus) => void;
  onTranscriptionSuccess: (result: TranscriptionResult) => void;
  onEmptyTranscript?: (result: TranscriptionResult) => void;
  onRecordingStart?: () => void;
  onErrorClear?: () => void;
  autoStartSignal?: number;
  disabled?: boolean;
}

const WAVE_BAR_COUNT = 28;
const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];
const MIN_AUDIO_BLOB_BYTES = 256;

function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

function formatDuration(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const VoiceRecorder: React.FC<VoiceRecorderProps> = ({
  languageCode,
  mode,
  maxDurationSeconds = DEFAULT_MAX_RECORDING_SECONDS,
  micPermission,
  onPermissionChange,
  onStatusChange,
  onTranscriptionSuccess,
  onEmptyTranscript,
  onRecordingStart,
  onErrorClear,
  autoStartSignal = 0,
  disabled = false,
}) => {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [activeMimeType, setActiveMimeType] = useState<string>('');
  const [waveLevels, setWaveLevels] = useState<number[]>(
    () => Array(WAVE_BAR_COUNT).fill(0.14)
  );

  // Refs prevent stale closures and race conditions across MediaRecorder events
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const isStoppingRef = useRef<boolean>(false);
  const stopHandledRef = useRef<boolean>(false);
  const uploadInFlightRef = useRef<boolean>(false);
  const recordingSessionIdRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const statusRef = useRef<RecorderStatus>('idle');

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastAutoStartRef = useRef<number>(0);

  const languageCodeRef = useRef(languageCode);
  const modeRef = useRef(mode);
  const onSuccessRef = useRef(onTranscriptionSuccess);
  const onEmptyRef = useRef(onEmptyTranscript);
  const onStatusRef = useRef(onStatusChange);
  const onStartRef = useRef(onRecordingStart);

  languageCodeRef.current = languageCode;
  modeRef.current = mode;
  onSuccessRef.current = onTranscriptionSuccess;
  onEmptyRef.current = onEmptyTranscript;
  onStatusRef.current = onStatusChange;
  onStartRef.current = onRecordingStart;

  const updateStatus = useCallback((next: RecorderStatus) => {
    statusRef.current = next;
    if (!unmountedRef.current) {
      setStatus(next);
    }
    onStatusRef.current?.(next);
  }, []);

  const stopTracksAndAnalyser = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during cleanup
        }
      });
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (!unmountedRef.current) {
      setWaveLevels(Array(WAVE_BAR_COUNT).fill(0.14));
    }
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      // Invalidate any in-flight callbacks or STT responses immediately
      recordingSessionIdRef.current += 1;
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignore stop error on unmount
          }
        }
        mediaRecorderRef.current = null;
      }
      stopTracksAndAnalyser();
      chunksRef.current = [];
    };
  }, [stopTracksAndAnalyser]);

  const startAnalyser = useCallback((stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const buffer = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!analyserRef.current || unmountedRef.current) return;
        analyserRef.current.getByteFrequencyData(buffer);

        const nextLevels: number[] = [];
        const step = Math.max(1, Math.floor(buffer.length / WAVE_BAR_COUNT));
        for (let i = 0; i < WAVE_BAR_COUNT; i++) {
          const val = buffer[(i * step) % buffer.length] / 255;
          const centerDist = Math.abs(i - (WAVE_BAR_COUNT - 1) / 2) / ((WAVE_BAR_COUNT - 1) / 2);
          const shaped = Math.max(0.12, val * (1.15 - centerDist * 0.45));
          nextLevels.push(Math.min(1, shaped));
        }
        setWaveLevels(nextLevels);
        rafRef.current = window.requestAnimationFrame(tick);
      };
      rafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Waveform gracefully degrades without breaking recording
    }
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive' || isStoppingRef.current) {
      return;
    }
    isStoppingRef.current = true;
    updateStatus('finalizing');

    // Stop elapsed timer immediately so duration freezes accurately
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    try {
      // Flush any buffered audio data before calling stop()
      if (recorder.state === 'recording') {
        try {
          recorder.requestData();
        } catch {
          // Some browsers throw if requestData is called just before stop
        }
      }
      recorder.stop();
    } catch {
      stopTracksAndAnalyser();
      mediaRecorderRef.current = null;
      isStoppingRef.current = false;
      updateStatus('error');
      if (!unmountedRef.current) {
        setErrorCode('RECORDER_STOP_FAILED');
        setErrorMsg('Could not finalize your recording. Please try recording again.');
      }
    }
  }, [stopTracksAndAnalyser, updateStatus]);

  const startRecording = useCallback(async () => {
    // Prevent duplicate simultaneous recordings or starting while upload is in progress
    if (disabled || uploadInFlightRef.current) return;
    if (statusRef.current !== 'idle' && statusRef.current !== 'error') return;

    // Assign unique session ID to reject any stale async callbacks
    const sessionId = recordingSessionIdRef.current + 1;
    recordingSessionIdRef.current = sessionId;

    onStartRef.current?.();
    onErrorClear?.();
    setErrorMsg(null);
    setErrorCode(null);
    setElapsedSeconds(0);
    chunksRef.current = [];
    isStoppingRef.current = false;
    stopHandledRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onPermissionChange('unsupported');
      updateStatus('error');
      setErrorCode('BROWSER_UNSUPPORTED');
      setErrorMsg(
        'Your browser does not support microphone recording. Please use a modern version of Chrome, Edge, Firefox, or Safari.'
      );
      return;
    }

    updateStatus('requesting_mic');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (unmountedRef.current || recordingSessionIdRef.current !== sessionId) return;
      updateStatus('error');
      if (err instanceof DOMException) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          onPermissionChange('denied');
          setErrorCode('MIC_PERMISSION_DENIED');
          setErrorMsg('Please allow microphone access and retry.');
          return;
        }
        if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
          setErrorCode('MIC_NOT_FOUND');
          setErrorMsg('No microphone device was detected. Connect a microphone and retry.');
          return;
        }
        if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
          setErrorCode('MIC_BUSY');
          setErrorMsg('Your microphone is busy in another app. Close it and retry.');
          return;
        }
      }
      setErrorCode('MIC_ERROR');
      setErrorMsg('Unable to start microphone recording. Please check your device settings.');
      return;
    }

    // If component unmounted or superseded while permission dialog was open, stop tracks immediately
    if (unmountedRef.current || recordingSessionIdRef.current !== sessionId) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    onPermissionChange('granted');
    mediaStreamRef.current = stream;
    const chosenMime = selectSupportedMimeType();
    setActiveMimeType(chosenMime || 'audio/webm');

    let recorder: MediaRecorder;
    try {
      recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        stopTracksAndAnalyser();
        updateStatus('error');
        setErrorCode('RECORDER_INIT_FAILED');
        setErrorMsg('Could not initialize audio recorder for this browser.');
        return;
      }
    }

    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (recordingSessionIdRef.current !== sessionId) return;
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      if (recordingSessionIdRef.current !== sessionId) return;
      stopTracksAndAnalyser();
      mediaRecorderRef.current = null;
      isStoppingRef.current = false;
      stopHandledRef.current = true;
      updateStatus('error');
      setErrorCode('RECORDER_ERROR');
      setErrorMsg('An error occurred while recording audio. Please try again.');
    };

    recorder.onstop = () => {
      // Strictly ignore duplicate stop callbacks or stale recording sessions
      if (stopHandledRef.current || recordingSessionIdRef.current !== sessionId) {
        return;
      }
      stopHandledRef.current = true;

      // Capture MIME before clearing recorder reference
      const recordedMime = recorder.mimeType || chosenMime || 'audio/webm';
      mediaRecorderRef.current = null;
      isStoppingRef.current = false;

      // Defer one tick so any trailing final `dataavailable` event appended in the
      // same task queue is guaranteed to be included before creating the Blob.
      window.setTimeout(async () => {
        if (unmountedRef.current || recordingSessionIdRef.current !== sessionId) {
          stopTracksAndAnalyser();
          return;
        }

        // Snapshot all collected chunks; keep chunksRef intact until upload settles
        const finalChunks = [...chunksRef.current];
        const blob = new Blob(finalChunks, { type: recordedMime });

        // Release mic tracks only after stop + final chunk flush completed
        stopTracksAndAnalyser();

        if (blob.size < MIN_AUDIO_BLOB_BYTES) {
          chunksRef.current = [];
          updateStatus('error');
          setErrorCode('EMPTY_RECORDING');
          setErrorMsg("I couldn't hear that clearly. Please speak for at least a second and try again.");
          return;
        }

        if (uploadInFlightRef.current) return;
        uploadInFlightRef.current = true;
        updateStatus('processing');

        try {
          const result = await transcribeAudio({
            audioBlob: blob,
            mimeType: recordedMime,
            languageCode: languageCodeRef.current,
            mode: modeRef.current,
          });

          if (unmountedRef.current || recordingSessionIdRef.current !== sessionId) {
            return;
          }

          if (!result.transcript || !result.transcript.trim()) {
            // Empty transcript is distinct from provider error: allow retry without advancing
            updateStatus('error');
            setErrorCode('EMPTY_TRANSCRIPT');
            setErrorMsg("I couldn't hear that clearly. Please try again.");
            onEmptyRef.current?.(result);
            return;
          }

          updateStatus('idle');
          onSuccessRef.current(result);
        } catch (err) {
          if (unmountedRef.current || recordingSessionIdRef.current !== sessionId) {
            return;
          }
          updateStatus('error');
          if (err instanceof ApiClientError) {
            setErrorCode(err.code);
            setErrorMsg(
              err.requestId ? `${err.message} (Ref: ${err.requestId})` : err.message
            );
          } else {
            setErrorCode('UNKNOWN_ERROR');
            setErrorMsg('Transcription failed unexpectedly. Please try again.');
          }
        } finally {
          uploadInFlightRef.current = false;
          // Clear chunks only after upload has finished
          if (recordingSessionIdRef.current === sessionId) {
            chunksRef.current = [];
          }
        }
      }, 0);
    };

    startAnalyser(stream);
    startedAtRef.current = Date.now();
    // Timeslice emits chunks steadily while speaking; final chunk flushes on requestData()+stop()
    recorder.start(250);
    updateStatus('recording');

    timerRef.current = window.setInterval(() => {
      if (recordingSessionIdRef.current !== sessionId) return;
      const secs = (Date.now() - startedAtRef.current) / 1000;
      setElapsedSeconds(secs);
      if (secs >= maxDurationSeconds) {
        stopRecording();
      }
    }, 100);
  }, [
    disabled,
    maxDurationSeconds,
    onErrorClear,
    onPermissionChange,
    startAnalyser,
    stopRecording,
    stopTracksAndAnalyser,
    updateStatus,
  ]);

  useEffect(() => {
    if (autoStartSignal > 0 && autoStartSignal !== lastAutoStartRef.current) {
      lastAutoStartRef.current = autoStartSignal;
      void startRecording();
    }
  }, [autoStartSignal, startRecording]);

  const progressRatio = Math.min(1, elapsedSeconds / maxDurationSeconds);
  const ringCircumference = 2 * Math.PI * 56;
  const ringOffset = ringCircumference * (1 - progressRatio);
  const isRecording = status === 'recording';
  const isFinalizing = status === 'finalizing';
  const isProcessing = status === 'processing';
  const isRequesting = status === 'requesting_mic';
  const isLocked = disabled || isFinalizing || isProcessing || isRequesting;

  return (
    <div className="flex flex-col items-center">
      {/* Status Label */}
      <div className="mb-5 flex items-center gap-2 rounded-full border border-slate-700/60 bg-[#080b18]/85 px-4 py-1.5 text-xs font-medium">
        {isRecording ? (
          <>
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400 shadow-[0_0_10px_#fb7185]" />
            <span className="text-rose-200">Listening...</span>
            <span className="ml-1 font-mono text-cyan-300">
              {formatDuration(elapsedSeconds)} / {formatDuration(maxDurationSeconds)}
            </span>
          </>
        ) : isFinalizing ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
            <span className="text-indigo-200">Processing your recording...</span>
          </>
        ) : isProcessing ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
            <span className="text-cyan-200">Understanding your answer...</span>
          </>
        ) : isRequesting ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
            <span className="text-violet-200">Allow microphone access</span>
          </>
        ) : (
          <>
            <Volume2 className="h-3.5 w-3.5 text-violet-400" />
            <span className="text-slate-300">
              Tap to speak &bull; Up to {maxDurationSeconds}s
            </span>
          </>
        )}
      </div>

      {/* Main Animated Mic Button with Circular Progress Ring */}
      <div className="relative flex h-40 w-40 items-center justify-center">
        {isRecording && (
          <>
            <span className="absolute inset-3 rounded-full border border-cyan-400/50 animate-pulse-ring" />
            <span
              className="absolute inset-3 rounded-full border border-violet-400/40 animate-pulse-ring"
              style={{ animationDelay: '0.6s' }}
            />
          </>
        )}

        <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 132 132" aria-hidden="true">
          <circle
            cx="66"
            cy="66"
            r="56"
            fill="none"
            stroke="rgba(148,163,184,0.14)"
            strokeWidth="4"
          />
          <circle
            cx="66"
            cy="66"
            r="56"
            fill="none"
            stroke={isRecording ? 'url(#vs-progress-grad)' : 'rgba(139,92,246,0.28)'}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={ringCircumference}
            strokeDashoffset={isRecording ? ringOffset : ringCircumference}
            className="transition-all duration-100"
          />
          <defs>
            <linearGradient id="vs-progress-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
        </svg>

        <button
          type="button"
          onClick={isRecording ? stopRecording : startRecording}
          disabled={isLocked}
          aria-label={
            isRecording
              ? 'Stop recording'
              : isFinalizing
              ? 'Finalizing audio recording'
              : isProcessing
              ? 'Transcribing audio'
              : isRequesting
              ? 'Allow microphone access'
              : 'Start voice recording'
          }
          className={`group relative z-10 flex h-24 w-24 items-center justify-center rounded-full transition-all duration-300 ${
            isRecording
              ? 'bg-gradient-to-br from-rose-500 via-violet-600 to-cyan-500 shadow-[0_0_45px_rgba(139,92,246,0.55)] hover:scale-105'
              : isLocked
              ? 'cursor-wait bg-gradient-to-br from-slate-700 to-slate-800 opacity-80'
              : 'bg-gradient-to-br from-violet-600 via-indigo-600 to-cyan-500 shadow-[0_0_40px_rgba(139,92,246,0.45)] hover:scale-105 hover:shadow-[0_0_55px_rgba(34,211,238,0.45)] active:scale-95'
          }`}
        >
          {isRecording ? (
            <Square className="h-8 w-8 fill-white text-white transition-transform group-hover:scale-95" />
          ) : isFinalizing || isProcessing || isRequesting ? (
            <Loader2 className="h-9 w-9 animate-spin text-cyan-200" />
          ) : (
            <Mic className="h-9 w-9 text-white transition-transform group-hover:scale-110" />
          )}
        </button>
      </div>

      {/* Live Audio Waveform */}
      <div
        className="mt-6 flex h-12 w-full max-w-sm items-center justify-center gap-1 px-2"
        aria-hidden="true"
      >
        {waveLevels.map((level, idx) => {
          const isEven = idx % 2 === 0;
          const heightPct = isRecording
            ? Math.round(level * 100)
            : isProcessing || isFinalizing
            ? 38
            : 14;
          return (
            <span
              key={idx}
              style={{
                height: `${heightPct}%`,
                animationDelay: isProcessing || isFinalizing ? `${idx * 0.05}s` : undefined,
              }}
              className={`w-1.5 rounded-full transition-all duration-75 ${
                isRecording
                  ? isEven
                    ? 'bg-gradient-to-t from-violet-500 to-cyan-300'
                    : 'bg-gradient-to-t from-indigo-500 to-violet-300'
                  : isProcessing || isFinalizing
                  ? 'animate-bar-wave bg-gradient-to-t from-cyan-500/60 to-violet-400/80'
                  : 'bg-slate-700/60'
              }`}
            />
          );
        })}
      </div>

      {/* Primary Action Helper */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        {isRecording ? (
          <button
            type="button"
            onClick={stopRecording}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-5 py-2.5 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/25"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            Stop &amp; Transcribe
          </button>
        ) : (
          <p className="text-center text-xs text-slate-400">
            {isFinalizing
              ? 'Processing your recording...'
              : isProcessing
              ? 'Understanding your answer with Sarvam Saaras v4...'
              : 'Tap the microphone, speak your answer, then tap Stop when finished.'}
          </p>
        )}
      </div>

      {activeMimeType && isRecording && (
        <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-slate-500">
          Capture format: {activeMimeType}
        </p>
      )}

      {/* Recoverable Error Display */}
      {errorMsg && (
        <div
          role="alert"
          className="mt-5 flex w-full max-w-md items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-950/30 p-4 text-left text-sm text-amber-100"
        >
          {micPermission === 'denied' || errorCode === 'MIC_PERMISSION_DENIED' ? (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          ) : (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          )}
          <div className="space-y-1">
            <p className="font-semibold text-amber-200">
              {errorCode ? errorCode.replace(/_/g, ' ') : 'Recording Error'}
            </p>
            <p className="text-xs leading-relaxed text-amber-100/85">{errorMsg}</p>
          </div>
        </div>
      )}
    </div>
  );
};
