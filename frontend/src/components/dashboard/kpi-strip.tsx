'use client';

import Link from 'next/link';
import { ArrowUpRight, type LucideIcon } from 'lucide-react';
import { splitMoney } from './chart-theme';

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
}

/** One bordered panel split into equal columns by thin dividers. */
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
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <h2 className="border-b border-slate-100 px-5 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
        {title}
      </h2>
      {/* 1px gaps over a slate background draw the dividers at every breakpoint. */}
      <div className={`grid grid-cols-1 gap-px bg-slate-100 sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(odd)]:col-span-1 ${columns}`}>
        {cells.map((cell) => (
          <KpiCell key={cell.label} {...cell} loading={loading} />
        ))}
      </div>
    </section>
  );
}

function KpiCell({
  label,
  amount,
  format = 'money',
  tone = 'default',
  caption,
  sub,
  href,
  icon: Icon,
  loading,
}: KpiCellProps & { loading?: boolean }) {
  const { sign, whole, cents } = splitMoney(amount ?? 0);
  const body = (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-medium text-slate-600">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-100">
            <Icon className="h-3.5 w-3.5" />
          </span>
          {label}
        </p>
        {href && (
          <ArrowUpRight className="h-4 w-4 text-slate-300 transition group-hover:text-indigo-600" aria-hidden />
        )}
      </div>
      {loading ? (
        <div className="mt-4 h-8 w-36 animate-pulse rounded-lg bg-slate-100" />
      ) : (
        <p className="mt-3 flex items-baseline gap-2 text-[1.65rem] font-bold leading-tight tracking-tight tabular-nums text-slate-950">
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
      <p className="mt-1.5 text-xs text-slate-500">{caption}</p>
      {sub && !loading && <p className="mt-1 text-xs font-medium text-slate-600">{sub}</p>}
    </>
  );

  const className = 'group block bg-white px-5 py-4';
  return href ? (
    <Link
      href={href}
      aria-label={`View ${label.toLowerCase()}`}
      className={`${className} transition hover:bg-slate-50focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600`}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
