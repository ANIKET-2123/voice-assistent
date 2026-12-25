import React from 'react';

interface VoiceWaveformProps {
  active?: boolean;
  tone?: 'cyan' | 'violet' | 'aurora' | 'muted';
  bars?: number;
  height?: number;
  className?: string;
}

const DEFAULT_PROFILE = [
  0.22, 0.36, 0.52, 0.32, 0.72, 0.94, 0.58, 0.44, 0.84, 0.62, 0.38, 0.24,
];

export const VoiceWaveform: React.FC<VoiceWaveformProps> = ({
  active = false,
  tone = 'cyan',
  bars = 12,
  height = 46,
  className = '',
}) => {
  const barBg =
    tone === 'cyan'
      ? 'bg-gradient-to-t from-cyan-500 via-sky-300 to-cyan-200'
      : tone === 'violet'
      ? 'bg-gradient-to-t from-violet-600 via-indigo-400 to-fuchsia-300'
      : tone === 'aurora'
      ? 'bg-gradient-to-t from-violet-500 via-indigo-400 to-cyan-300'
      : 'bg-slate-600/60';

  const glow =
    active && tone === 'cyan'
      ? 'shadow-[0_0_10px_rgba(34,211,238,0.55)]'
      : active && tone === 'violet'
      ? 'shadow-[0_0_10px_rgba(139,92,246,0.55)]'
      : active && tone === 'aurora'
      ? 'shadow-[0_0_10px_rgba(99,102,241,0.5)]'
      : '';

  return (
    <div
      aria-hidden="true"
      className={`flex items-center gap-[4px] ${className}`}
      style={{ height }}
    >
      {Array.from({ length: bars }).map((_, idx) => {
        const base = DEFAULT_PROFILE[idx % DEFAULT_PROFILE.length];
        const barHeight = Math.max(16, Math.round((active ? base : base * 0.48) * 100));
        return (
          <span
            key={idx}
            className={`w-[3px] rounded-full transition-all duration-300 ${barBg} ${glow} ${
              active ? 'animate-wave-bar' : 'opacity-55'
            }`}
            style={{
              height: `${barHeight}%`,
              animationDelay: `${(idx * 0.09).toFixed(2)}s`,
              animationDuration: `${(0.85 + (idx % 4) * 0.14).toFixed(2)}s`,
            }}
          />
        );
      })}
    </div>
  );
};
