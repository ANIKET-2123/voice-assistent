import React, { useMemo } from 'react';
import type { TrendPoint } from '../types';

const DONUT_COLORS = ['#a855f7', '#6366f1', '#22d3ee', '#38bdf8', '#818cf8', '#c084fc'];

function formatLocalDate(utcDay: string): string {
  const dt = new Date(`${utcDay}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return utcDay;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface GlowingTrendChartProps {
  points: TrendPoint[];
  height?: number;
  showLegend?: boolean;
}

export const GlowingTrendChart: React.FC<GlowingTrendChartProps> = ({
  points,
  height = 195,
  showLegend = true,
}) => {
  const maxVal = useMemo(
    () => Math.max(1, ...points.flatMap((p) => [p.sessions_started, p.sessions_completed])),
    [points]
  );

  if (points.length === 0) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center rounded-2xl border border-dashed border-slate-700/65 bg-[#080c1e]/50 text-xs text-slate-400"
      >
        No participation activity recorded in this period yet.
      </div>
    );
  }

  const width = 640;
  const padX = 24;
  const padY = 20;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const stepX = points.length > 1 ? innerW / (points.length - 1) : 0;

  const getXY = (vals: number[]) =>
    vals.map((v, i) => ({
      x: points.length > 1 ? padX + i * stepX : width / 2,
      y: padY + innerH - (v / maxVal) * innerH,
    }));

  const smoothPath = (pts: Array<{ x: number; y: number }>) => {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      d += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    return d;
  };

  const startedPts = getXY(points.map((p) => p.sessions_started));
  const completedPts = getXY(points.map((p) => p.sessions_completed));
  const startedLine = smoothPath(startedPts);
  const completedLine = smoothPath(completedPts);
  const bottomY = padY + innerH;
  const startedArea =
    startedPts.length > 1
      ? `${startedLine} L ${startedPts[startedPts.length - 1].x.toFixed(1)} ${bottomY} L ${startedPts[0].x.toFixed(1)} ${bottomY} Z`
      : '';

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        role="img"
        aria-label="Participation trend chart"
      >
        <defs>
          <linearGradient id="vsTrendStroke" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#c084fc" />
            <stop offset="48%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
          <linearGradient id="vsTrendArea" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.34" />
            <stop offset="55%" stopColor="#22d3ee" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#070a18" stopOpacity="0" />
          </linearGradient>
          <filter id="vsLineGlow" x="-10%" y="-20%" width="120%" height="140%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Subtle vertical gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const x = padX + innerW * t;
          return (
            <line
              key={`vg-${t}`}
              x1={x}
              y1={padY}
              x2={x}
              y2={bottomY}
              stroke="rgba(148,163,184,0.08)"
              strokeWidth="1"
            />
          );
        })}

        {/* Area fill */}
        {startedArea && <path d={startedArea} fill="url(#vsTrendArea)" />}

        {/* Smooth primary curve */}
        {points.length > 1 && (
          <>
            <path
              d={startedLine}
              fill="none"
              stroke="url(#vsTrendStroke)"
              strokeWidth="2.8"
              strokeLinecap="round"
              filter="url(#vsLineGlow)"
            />
            <path
              d={completedLine}
              fill="none"
              stroke="#22d3ee"
              strokeWidth="1.8"
              strokeDasharray="4 4"
              strokeLinecap="round"
              opacity="0.72"
            />
          </>
        )}

        {/* Luminous vertex dots */}
        {startedPts.map((pt, i) => {
          const p = points[i];
          const showDot = points.length <= 16 || i % Math.ceil(points.length / 8) === 0 || i === points.length - 1;
          if (!showDot) return null;
          return (
            <g key={p.date}>
              <circle cx={pt.x} cy={pt.y} r="7" fill="rgba(168,85,247,0.22)" />
              <circle cx={pt.x} cy={pt.y} r="3.2" fill="#e0f2fe">
                <title>{`${formatLocalDate(p.date)}: ${p.sessions_started} started, ${p.sessions_completed} completed`}</title>
              </circle>
            </g>
          );
        })}
      </svg>

      {showLegend && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>{formatLocalDate(points[0].date)}</span>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-violet-400 shadow-[0_0_8px_#a78bfa]" />
              Started
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
              Completed
            </span>
          </div>
          <span>{formatLocalDate(points[points.length - 1].date)}</span>
        </div>
      )}
    </div>
  );
};

interface DonutSegment {
  label: string;
  count: number;
  percentage: number;
}

interface LanguageDonutChartProps {
  total: number;
  centerLabel?: string;
  segments: DonutSegment[];
}

export const LanguageDonutChart: React.FC<LanguageDonutChartProps> = ({
  total,
  centerLabel = 'Sessions',
  segments,
}) => {
  const radius = 56;
  const stroke = 16;
  const circumference = 2 * Math.PI * radius;

  if (segments.length === 0 || total <= 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-2xl border border-dashed border-slate-700/65 bg-[#080c1e]/50 text-xs text-slate-400">
        No language records yet.
      </div>
    );
  }

  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="relative flex h-40 w-40 shrink-0 items-center justify-center">
        <svg viewBox="0 0 150 150" className="h-full w-full -rotate-90" role="img" aria-label="Language distribution donut chart">
          <circle
            cx="75"
            cy="75"
            r={radius}
            fill="none"
            stroke="rgba(30,41,59,0.75)"
            strokeWidth={stroke}
          />
          {segments.map((seg, idx) => {
            const pct = Math.max(0, seg.percentage) / 100;
            const dash = pct * circumference;
            const currentOffset = offset;
            offset += dash;
            const color = DONUT_COLORS[idx % DONUT_COLORS.length];
            return (
              <circle
                key={`${seg.label}-${idx}`}
                cx="75"
                cy="75"
                r={radius}
                fill="none"
                stroke={color}
                strokeWidth={stroke}
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={-currentOffset}
                strokeLinecap="butt"
              >
                <title>{`${seg.label}: ${seg.count} (${seg.percentage}%)`}</title>
              </circle>
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-display text-2xl font-extrabold text-white">
            {total.toLocaleString()}
          </span>
          <span className="text-[11px] font-medium text-slate-400">{centerLabel}</span>
        </div>
      </div>

      <div className="w-full flex-1 space-y-2.5">
        {segments.slice(0, 5).map((seg, idx) => (
          <div key={`${seg.label}-${idx}`} className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 truncate text-slate-200">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
              />
              <span className="truncate">{seg.label}</span>
            </span>
            <span className="font-mono text-xs font-medium text-slate-200">
              {seg.percentage.toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
