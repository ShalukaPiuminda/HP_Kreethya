'use client';

import { ArrowDownLeft, ArrowUpRight, Wallet } from 'lucide-react';
import { financeMoney } from '@/lib/finance';

/** Secondary cash-flow summary for the selected period. */
export function CashFlowCard({
  collections,
  supplierPayments,
  expenses,
  netCashFlow,
  periodLabel,
  loading,
}: {
  collections: number;
  supplierPayments: number;
  expenses: number;
  netCashFlow: number;
  periodLabel: string;
  loading?: boolean;
}) {
  const positive = netCashFlow >= 0;
  const rows = [
    { label: 'Collections', amount: collections, icon: ArrowDownLeft, tone: 'text-emerald-600 bg-emerald-50 ring-emerald-100' },
    { label: 'Supplier payments', amount: -supplierPayments, icon: ArrowUpRight, tone: 'text-slate-600 bg-slate-100 ring-slate-200' },
    { label: 'Expenses', amount: -expenses, icon: ArrowUpRight, tone: 'text-slate-600 bg-slate-100 ring-slate-200' },
  ];

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4">
        <h2 className="text-base font-bold text-slate-900">Cash flow</h2>
        <p className="mt-0.5 text-xs text-slate-500">{periodLabel}</p>
      </div>

      {loading ? (
        <div className="h-36 animate-pulse rounded-xl bg-slate-50" />
      ) : (
        <>
          <ul className="space-y-2.5">
            {rows.map(({ label, amount, icon: Icon, tone }) => (
              <li key={label} className="flex items-center gap-3 text-sm">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ring-1 ring-inset ${tone}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <span className="text-slate-600">{label}</span>
                <span className="ml-auto font-semibold tabular-nums text-slate-900">{financeMoney(amount)}</span>
              </li>
            ))}
          </ul>
          <div
            className={`mt-4 flex items-center gap-3 rounded-xl px-3 py-3 ring-1 ring-inset ${
              positive ? 'bg-emerald-50 ring-emerald-100' : 'bg-amber-50 ring-amber-100'
            }`}
          >
            <Wallet className={`h-4 w-4 ${positive ? 'text-emerald-600' : 'text-amber-600'}`} aria-hidden />
            <span className="text-sm font-semibold text-slate-800">Net cash flow</span>
            <span className="ml-auto text-base font-bold tabular-nums text-slate-950">{financeMoney(netCashFlow)}</span>
          </div>
        </>
      )}
    </section>
  );
}
