import React from 'react';
import { AlertTriangle, Loader2, Mic, Square } from 'lucide-react';

export type VoiceOrbState = 'idle' | 'listening' | 'processing' | 'speaking' | 'error';

interface AIVoiceOrbProps {
  state: VoiceOrbState;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  label?: string;
  hideLabel?: boolean;
  showFloorRings?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  centerIcon?: 'auto' | 'waveform' | 'mic' | 'stop';
}

const SIZE_MAP = {
  sm: { outer: 'h-24 w-24', core: 'h-16 w-16', icon: 'h-6 w-6', ringW: 'w-20 h-6' },
  md: { outer: 'h-36 w-36', core: 'h-24 w-24', icon: 'h-9 w-9', ringW: 'w-28 h-8' },
  lg: { outer: 'h-48 w-48', core: 'h-32 w-32', icon: 'h-11 w-11', ringW: 'w-40 h-10' },
  xl: { outer: 'h-56 w-56', core: 'h-36 w-36', icon: 'h-12 w-12', ringW: 'w-48 h-12' },
};

const STATE_LABELS: Record<VoiceOrbState, string> = {
  idle: 'Ready',
  listening: 'Listening...',
  processing: 'Processing...',
  speaking: 'AI Speaking...',
  error: 'Attention Needed',
};

export const AIVoiceOrb: React.FC<AIVoiceOrbProps> = ({
  state,
  size = 'md',
  label,
  hideLabel = false,
  showFloorRings = false,
  onClick,
  disabled = false,
  centerIcon = 'auto',
}) => {
  const dims = SIZE_MAP[size];
  const displayLabel = label ?? STATE_LABELS[state];
  const isInteractive = typeof onClick === 'function';

  // Luminous glassmorphic orb surface matching the reference spheres
  const orbSurface =
    state === 'error'
      ? {
          background:
            'radial-gradient(circle at 30% 24%, rgba(251, 191, 36, 0.85) 0%, rgba(225, 29, 72, 0.72) 48%, rgba(24, 15, 42, 0.94) 100%)',
          boxShadow:
            '0 0 60px rgba(244, 63, 94, 0.42), inset 0 0 28px rgba(253, 224, 71, 0.25), inset 0 2px 12px rgba(255,255,255,0.45)',
        }
      : state === 'listening'
      ? {
          background:
            'radial-gradient(circle at 28% 22%, rgba(165, 243, 252, 0.92) 0%, rgba(34, 211, 238, 0.78) 28%, rgba(99, 102, 241, 0.82) 64%, rgba(139, 92, 246, 0.95) 100%)',
          boxShadow:
            '0 0 75px rgba(34, 211, 238, 0.62), 0 0 110px rgba(139, 92, 246, 0.42), inset 0 0 32px rgba(255,255,255,0.32), inset -12px -16px 32px rgba(88, 28, 135, 0.55)',
        }
      : state === 'speaking'
      ? {
          background:
            'radial-gradient(circle at 26% 24%, rgba(233, 213, 255, 0.95) 0%, rgba(168, 85, 247, 0.88) 32%, rgba(56, 189, 248, 0.84) 72%, rgba(30, 27, 75, 0.96) 100%)',
          boxShadow:
            '0 0 80px rgba(139, 92, 246, 0.65), 0 0 115px rgba(34, 211, 238, 0.4), inset 0 0 34px rgba(255,255,255,0.35), inset -10px -16px 28px rgba(15, 23, 42, 0.55)',
        }
      : state === 'processing'
      ? {
          background:
            'radial-gradient(circle at 30% 25%, rgba(196, 181, 253, 0.8) 0%, rgba(99, 102, 241, 0.82) 45%, rgba(15, 23, 52, 0.95) 100%)',
          boxShadow:
            '0 0 58px rgba(139, 92, 246, 0.52), inset 0 0 28px rgba(34, 211, 238, 0.25)',
        }
      : {
          background:
            'radial-gradient(circle at 28% 22%, rgba(240, 171, 252, 0.85) 0%, rgba(139, 92, 246, 0.85) 34%, rgba(59, 130, 246, 0.78) 68%, rgba(34, 211, 238, 0.82) 100%)',
          boxShadow:
            '0 0 65px rgba(139, 92, 246, 0.48), 0 0 100px rgba(34, 211, 238, 0.28), inset 0 0 32px rgba(255,255,255,0.32), inset -12px -18px 34px rgba(24, 15, 58, 0.6)',
        };

  const renderGlyph = () => {
    if (centerIcon === 'waveform' || (centerIcon === 'auto' && (state === 'idle' || state === 'speaking'))) {
      const heights = [26, 46, 78, 52, 92, 64, 38];
      return (
        <div className="flex h-11 items-center gap-[5px]" aria-hidden="true">
          {heights.map((h, i) => (
            <span
              key={i}
              style={{
                height: `${h}%`,
                animationDelay: `${i * 0.1}s`,
              }}
              className={`w-[4px] rounded-full bg-white/95 drop-shadow-[0_0_8px_rgba(255,255,255,0.7)] ${
                state === 'speaking' ? 'animate-speak-bar' : ''
              }`}
            />
          ))}
        </div>
      );
    }
    if (centerIcon === 'stop') {
      return <Square className="h-8 w-8 fill-white text-white" aria-hidden="true" />;
    }
    if (state === 'processing') {
      return <Loader2 className={`${dims.icon} animate-spin text-cyan-100`} aria-hidden="true" />;
    }
    if (state === 'error') {
      return <AlertTriangle className={`${dims.icon} text-amber-100`} aria-hidden="true" />;
    }
    return <Mic className={`${dims.icon} text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.45)]`} aria-hidden="true" />;
  };

  return (
    <div className="flex flex-col items-center">
      <div className={`relative flex ${dims.outer} items-center justify-center`}>
        {/* Soft ambient back-glow */}
        <span
          aria-hidden="true"
          className={`absolute inset-1 rounded-full blur-2xl ${
            state === 'listening'
              ? 'bg-cyan-400/35'
              : state === 'error'
              ? 'bg-rose-500/25'
              : 'bg-violet-500/32'
          }`}
        />

        {/* Expanding pulse rings for LISTENING / SPEAKING */}
        {(state === 'listening' || state === 'speaking') && (
          <>
            <span
              className={`absolute inset-3 rounded-full border ${
                state === 'listening' ? 'border-cyan-300/60' : 'border-violet-300/55'
              } animate-ring-expand`}
              aria-hidden="true"
            />
            <span
              className={`absolute inset-3 rounded-full border ${
                state === 'listening' ? 'border-indigo-400/45' : 'border-cyan-300/45'
              } animate-ring-expand`}
              style={{ animationDelay: '0.7s' }}
              aria-hidden="true"
            />
          </>
        )}

        {/* Rotating conic ring for PROCESSING */}
        {state === 'processing' && (
          <span
            aria-hidden="true"
            className="absolute inset-2 rounded-full p-[3px] animate-orb-spin"
            style={{
              background:
                'conic-gradient(from 0deg, rgba(168,85,247,0.95), rgba(99,102,241,0.4), rgba(34,211,238,0.95), transparent 72%)',
              WebkitMask:
                'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))',
              mask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))',
            }}
          />
        )}

        {/* Outer crisp specular glass rim */}
        {isInteractive ? (
          <button
            type="button"
            onClick={onClick}
            disabled={disabled || state === 'processing'}
            aria-label={displayLabel}
            style={orbSurface}
            className={`relative z-10 flex ${dims.core} items-center justify-center rounded-full border border-white/30 transition-transform duration-200 hover:scale-[1.04] active:scale-95 disabled:cursor-wait disabled:opacity-85 ${
              state === 'idle' ? 'animate-orb-breathe' : ''
            }`}
          >
            {/* Top-left specular highlight */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-3 h-1/3 w-1/2 rounded-full bg-white/25 blur-md"
            />
            <span className="relative z-10">{renderGlyph()}</span>
          </button>
        ) : (
          <div
            role="status"
            aria-label={displayLabel}
            style={orbSurface}
            className={`relative z-10 flex ${dims.core} items-center justify-center rounded-full border border-white/30 ${
              state === 'idle' ? 'animate-orb-breathe' : ''
            }`}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-3 h-1/3 w-1/2 rounded-full bg-white/25 blur-md"
            />
            <span className="relative z-10">{renderGlyph()}</span>
          </div>
        )}

        {/* Perspective concentric neon floor rings */}
        {showFloorRings && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-3 left-1/2 -translate-x-1/2"
          >
            <svg width="240" height="44" viewBox="0 0 240 44" fill="none">
              <ellipse cx="120" cy="22" rx="112" ry="16" stroke="rgba(34,211,238,0.22)" strokeWidth="1" />
              <ellipse cx="120" cy="22" rx="84" ry="11.5" stroke="rgba(56,189,248,0.34)" strokeWidth="1.2" />
              <ellipse cx="120" cy="22" rx="56" ry="7.5" stroke="rgba(167,139,250,0.45)" strokeWidth="1.2" />
            </svg>
          </div>
        )}
      </div>

      {!hideLabel && (
        <span
          className={`mt-4 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold tracking-wide ${
            state === 'listening'
              ? 'border-cyan-400/45 bg-cyan-500/12 text-cyan-200'
              : state === 'processing'
              ? 'border-violet-400/45 bg-violet-500/12 text-violet-200'
              : state === 'speaking'
              ? 'border-indigo-400/45 bg-indigo-500/15 text-indigo-100'
              : state === 'error'
              ? 'border-amber-400/45 bg-amber-500/12 text-amber-200'
              : 'border-slate-700/70 bg-[#0d1326]/80 text-slate-300'
          }`}
        >
          {displayLabel}
        </span>
      )}
    </div>
  );
};
