'use client';

import Link from 'next/link';
import { ArrowUpRight, type LucideIcon } from 'lucide-react';
import { splitMoney } from './chart-theme';

export type KpiAccent = 'indigo' | 'sky' | 'violet' | 'emerald' | 'amber' | 'rose';

export interface KpiCellProps {
  label: string;
  /** Money by default; `count` and `percent` render plain numbers. `null` shows a dash. */
  amount: number | null;
  format?: 'money' | 'count' | 'percent';
  /** Colour the value for a status (amounts stay in text colour otherwise). */
  tone?: 'default' | 'warning' | 'critical';
  caption: string;
  sub?: string;
  href?: string;
  icon: LucideIcon;
  /**
   * Fills the ring in the top-right corner (0–100). The ring is hidden when omitted.
   * `label` overrides the text in the middle (defaults to the rounded percentage).
   */
  progress?: { value: number; label?: string };
  /** Edge tab and ring colour. Cycles through the palette by position when omitted. */
  accent?: KpiAccent;
}

const ACCENT_CYCLE: KpiAccent[] = ['indigo', 'sky', 'violet', 'emerald'];

const ACCENTS: Record<KpiAccent, { from: string; to: string; text: string }> = {
  indigo: { from: '#818cf8', to: '#4f46e5', text: 'text-indigo-600' },
  sky: { from: '#7dd3fc', to: '#0ea5e9', text: 'text-sky-600' },
  violet: { from: '#a78bfa', to: '#6d28d9', text: 'text-violet-600' },
  emerald: { from: '#6ee7b7', to: '#059669', text: 'text-emerald-600' },
  amber: { from: '#fcd34d', to: '#d97706', text: 'text-amber-600' },
  rose: { from: '#fda4af', to: '#e11d48', text: 'text-rose-600' },
};

/** A titled row of separate KPI cards. */
export function KpiStrip({
  title,
  cells,
  loading,
}: {
  title: string;
  cells: KpiCellProps[];
  loading?: boolean;
}) {
  if (cells.length === 0) return null;
  const columns = {
    1: 'lg:grid-cols-1',
    2: 'lg:grid-cols-2',
    3: 'lg:grid-cols-3',
    4: 'lg:grid-cols-4',
  }[Math.min(cells.length, 4) as 1 | 2 | 3 | 4];

  return (
    <section>
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</h2>
      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(odd)]:col-span-1 ${columns}`}
      >
        {cells.map((cell, index) => (
          <KpiCard
            key={cell.label}
            {...cell}
            accent={cell.accent ?? ACCENT_CYCLE[index % ACCENT_CYCLE.length]}
            loading={loading}
          />
        ))}
      </div>
    </section>
  );
}

function KpiCard({
  label,
  amount,
  format = 'money',
  tone = 'default',
  caption,
  sub,
  href,
  icon: Icon,
  progress,
  accent = 'indigo',
  loading,
}: KpiCellProps & { loading?: boolean }) {
  const { sign, whole, cents } = splitMoney(amount ?? 0);
  const colors = ACCENTS[accent];

  const body = (
    <>
      {/* Coloured tab hugging the right edge. */}
      <span
        aria-hidden
        className="absolute right-0 top-1/2 h-[55%] w-2 -translate-y-1/4 rounded-l-xl shadow-[-2px_0_8px_rgba(15,23,42,0.12)]"
        style={{ background: `linear-gradient(180deg, ${colors.from}, ${colors.to})` }}
      />

      <div className="flex items-start justify-between gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-slate-700 shadow-sm ring-1 ring-slate-900/5">
          <Icon className="h-5 w-5" strokeWidth={1.75} />
        </span>
        {progress && !loading ? (
          <ProgressRing value={progress.value} label={progress.label} accent={accent} />
        ) : href ? (
          <ArrowUpRight className="mt-1 h-4 w-4 text-slate-300 transition group-hover:text-indigo-600" aria-hidden />
        ) : null}
      </div>

      <p className="mt-4 pr-3 text-sm font-medium text-slate-600">{label}</p>

      {loading ? (
        <div className="mt-2 h-8 w-36 animate-pulse rounded-lg bg-slate-200/70" />
      ) : (
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 pr-3 text-[1.65rem] font-bold leading-tight tracking-tight tabular-nums text-slate-950">
          <span>
            {amount === null ? (
              <span className="text-slate-300">—</span>
            ) : format === 'count' ? (
              amount.toLocaleString('en-LK')
            ) : format === 'percent' ? (
              <>
                {amount.toLocaleString('en-LK', { maximumFractionDigits: 1 })}
                <span className="font-semibold text-slate-400">%</span>
              </>
            ) : (
              <>
                <span className="mr-1 text-base font-semibold text-slate-400">Rs</span>
                {sign}{whole}
                <span className="font-semibold text-slate-400">.{cents}</span>
              </>
            )}
          </span>
          {tone !== 'default' && amount !== null && amount > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-normal ring-1 ring-inset ${
                tone === 'critical' ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-amber-50 text-amber-700 ring-amber-200'
              }`}
            >
              {tone === 'critical' ? 'Needs action' : 'Watch'}
            </span>
          )}
        </p>
      )}

      <p className="mt-1.5 pr-3 text-xs text-slate-500">{caption}</p>
      {sub && !loading && <p className="mt-1 pr-3 text-xs font-medium text-slate-600">{sub}</p>}
    </>
  );

  const className =
    'group relative block overflow-hidden rounded-2xl bg-gradient-to-br from-white via-slate-50 to-indigo-50/60 p-5 shadow-[0_8px_24px_-12px_rgba(79,70,229,0.25)] ring-1 ring-slate-900/5';
  return href ? (
    <Link
      href={href}
      aria-label={`View ${label.toLowerCase()}`}
      className={`${className} transition hover:-translate-y-0.5 hover:shadow-[0_14px_30px_-12px_rgba(79,70,229,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600`}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Small circular gauge with the value in a raised white centre. */
function ProgressRing({ value, label, accent }: { value: number; label?: string; accent: KpiAccent }) {
  const size = 52;
  const stroke = 4;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const colors = ACCENTS[accent];
  const gradientId = `kpi-ring-${accent}`;

  return (
    <div className="relative h-[52px] w-[52px] shrink-0" role="img" aria-label={`${label ?? `${Math.round(clamped)}%`}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={colors.from} />
            <stop offset="100%" stopColor={colors.to} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--chart-grid)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradientId})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped / 100)}
          className="transition-[stroke-dashoffset] duration-700"
        />
      </svg>
      <span
        className={`absolute inset-[7px] flex items-center justify-center rounded-full bg-white text-[10px] font-bold tabular-nums shadow-[0_2px_6px_rgba(15,23,42,0.12)] ${colors.text}`}
      >
        {label ?? `${Math.round(clamped)}%`}
      </span>
    </div>
  );
}
