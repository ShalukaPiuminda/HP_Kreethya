'use client';

import { financeMoney } from '@/lib/finance';

/** "Financial structure" style card: what customers still owe, split by source. */
export function OutstandingStructure({
  hpOutstanding,
  receivables,
  loading,
}: {
  hpOutstanding: number;
  receivables: number;
  loading?: boolean;
}) {
  const total = hpOutstanding + receivables;
  const parts = [
    { label: 'HP outstanding', amount: hpOutstanding, className: 'bg-indigo-600' },
    { label: 'Customer receivable', amount: receivables, className: 'bg-indigo-300' },
  ].map((part) => ({ ...part, percent: total > 0 ? Math.round((part.amount / total) * 100) : 0 }));

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-5">
        <h2 className="text-base font-bold text-slate-900">Outstanding structure</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Total owed by customers · <span className="font-semibold text-slate-700">{financeMoney(total)}</span>
        </p>
      </div>

      {loading ? (
        <div className="h-28 animate-pulse rounded-xl bg-slate-50" />
      ) : total <= 0 ? (
        <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">Nothing outstanding.</p>
      ) : (
        <div className="flex gap-2">
            {parts.map((part) =>
              part.amount > 0 ? (
                <div key={part.label} className="min-w-0" style={{ flexGrow: Math.max(part.percent, 8), flexBasis: 0 }}>
                  <p className="truncate text-xs font-medium text-slate-500">{part.label}</p>
                  <p className="mt-1 truncate text-lg font-bold tabular-nums text-slate-950">{financeMoney(part.amount)}</p>
                  <div className="mt-2 h-6 border-l border-dashed border-slate-300" aria-hidden />
                  <div className={`h-12 rounded-xl ${part.className}`} />
                  <p className="mt-2 text-xs font-semibold tabular-nums text-slate-600">{part.percent}%</p>
                </div>
              ) : null
            )}
        </div>
      )}
    </section>
  );
}
