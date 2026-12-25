import React from 'react';

interface BrandMarkProps {
  showAiBadge?: boolean;
  compact?: boolean;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  showAiBadge = false,
  compact = false,
  className = '',
}) => {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {/* Custom gradient waveform emblem */}
      <svg
        width="32"
        height="28"
        viewBox="0 0 36 30"
        fill="none"
        aria-hidden="true"
        className="shrink-0 drop-shadow-[0_0_10px_rgba(139,92,246,0.45)]"
      >
        <defs>
          <linearGradient id="vsBrandGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#a855f7" />
            <stop offset="50%" stopColor="#6366f1" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <rect x="2" y="12" width="3.5" height="6" rx="1.75" fill="url(#vsBrandGrad)" opacity="0.85" />
        <rect x="8.5" y="7" width="3.5" height="16" rx="1.75" fill="url(#vsBrandGrad)" />
        <rect x="15" y="2" width="3.8" height="26" rx="1.9" fill="url(#vsBrandGrad)" />
        <rect x="22" y="6.5" width="3.5" height="17" rx="1.75" fill="url(#vsBrandGrad)" />
        <rect x="28.5" y="11" width="3.5" height="8" rx="1.75" fill="url(#vsBrandGrad)" opacity="0.85" />
      </svg>

      {!compact && (
        <span className="inline-flex items-center gap-2">
          <span className="font-display text-lg font-extrabold tracking-tight text-white">
            Voice<span className="text-slate-100">Sathi</span>
          </span>
          {showAiBadge && (
            <span className="rounded-md border border-indigo-400/35 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-200">
              AI
            </span>
          )}
        </span>
      )}
    </span>
  );
};
