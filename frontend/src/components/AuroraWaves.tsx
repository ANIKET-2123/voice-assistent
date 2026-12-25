import React from 'react';

interface AuroraWavesProps {
  variant?: 'hero' | 'stage' | 'sidebar' | 'corner';
  className?: string;
}

/** Pure SVG flowing aurora wave ribbons inspired by VoiceSathi's visual identity. */
export const AuroraWaves: React.FC<AuroraWavesProps> = ({
  variant = 'hero',
  className = '',
}) => {
  if (variant === 'sidebar') {
    return (
      <svg
        viewBox="0 0 260 180"
        fill="none"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={`pointer-events-none select-none ${className}`}
      >
        <defs>
          <linearGradient id="vsSideWave1" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.65" />
            <stop offset="55%" stopColor="#3b82f6" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id="vsSideWave2" x1="0%" y1="100%" x2="100%" y2="20%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.55" />
            <stop offset="50%" stopColor="#6366f1" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#a855f7" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={`s1-${i}`}
            d={`M-20 ${168 - i * 8} C 55 ${105 - i * 5}, 125 ${158 - i * 6}, 265 ${62 + i * 7}`}
            stroke="url(#vsSideWave1)"
            strokeWidth={i === 0 ? '1.6' : '1'}
            opacity={0.75 - i * 0.1}
          />
        ))}
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={`s2-${i}`}
            d={`M-10 ${145 + i * 5} C 70 ${178 - i * 4}, 140 ${75 + i * 6}, 265 ${138 - i * 5}`}
            stroke="url(#vsSideWave2)"
            strokeWidth={i === 0 ? '1.4' : '0.9'}
            opacity={0.65 - i * 0.1}
          />
        ))}
      </svg>
    );
  }

  if (variant === 'stage') {
    return (
      <svg
        viewBox="0 0 1440 240"
        fill="none"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={`pointer-events-none select-none ${className}`}
      >
        <defs>
          <linearGradient id="vsStageGradA" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.65" />
            <stop offset="45%" stopColor="#6366f1" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.6" />
          </linearGradient>
          <linearGradient id="vsStageFill" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#080b18" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 130 C 240 20, 420 220, 720 155 C 1020 90, 1200 190, 1440 80 L1440 240 L0 240 Z"
          fill="url(#vsStageFill)"
          opacity="0.55"
        />
        {[0, 1, 2, 3].map((i) => (
          <path
            key={i}
            d={`M-20 ${138 + i * 10} C 260 ${32 + i * 16}, 460 ${228 - i * 8}, 740 ${160 + i * 6} C 1020 ${96 - i * 12}, 1210 ${192 - i * 8}, 1460 ${88 + i * 14}`}
            stroke="url(#vsStageGradA)"
            strokeWidth={i === 0 ? '1.8' : '1'}
            opacity={0.7 - i * 0.14}
          />
        ))}
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 920 260"
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    >
      <defs>
        <linearGradient id="vsHeroRibbon1" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="#a855f7" stopOpacity="0.05" />
          <stop offset="28%" stopColor="#8b5cf6" stopOpacity="0.7" />
          <stop offset="68%" stopColor="#3b82f6" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.7" />
        </linearGradient>
        <linearGradient id="vsHeroRibbon2" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="40%" stopColor="#22d3ee" stopOpacity="0.5" />
          <stop offset="80%" stopColor="#a855f7" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <path
          key={`h1-${i}`}
          d={`M0 ${148 + (i - 3) * 7} C 190 ${60 + i * 12}, 360 ${212 - i * 10}, 560 ${125 + (i - 3) * 8} C 710 ${55 + i * 9}, 830 ${160 - i * 6}, 920 ${118 + i * 6}`}
          stroke="url(#vsHeroRibbon1)"
          strokeWidth={i === 3 ? '1.8' : '0.9'}
          opacity={0.75 - Math.abs(i - 3) * 0.14}
        />
      ))}
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={`h2-${i}`}
          d={`M80 ${110 + i * 12} C 280 ${200 - i * 14}, 500 ${50 + i * 14}, 720 ${152 - i * 8} C 805 ${188 - i * 10}, 865 ${110 + i * 8}, 920 ${90 + i * 8}`}
          stroke="url(#vsHeroRibbon2)"
          strokeWidth="0.85"
          opacity={0.55 - i * 0.08}
        />
      ))}
    </svg>
  );
};
