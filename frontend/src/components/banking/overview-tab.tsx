'use client';

import { AlertTriangle, BookOpen, CalendarClock, Landmark, ListChecks, Scale } from 'lucide-react';
import { OperationMetric, OperationNotice } from '@/components/operation-ui';
import type { BankingSummary } from '@/lib/banking';
import { financeDate, financeMoney } from '@/lib/finance';
import { EmptyState, inputClass } from './shared';

export function OverviewTab({
  summary,
  loading,
  from,
  to,
  onPeriodChange,
  onOpenBook,
  onReconcile,
}: {
  summary: BankingSummary | null;
  loading: boolean;
  from: string;
  to: string;
  onPeriodChange: (from: string, to: string) => void;
  onOpenBook: (bankId: string) => void;
  onReconcile: (bankId: string) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <span className="font-semibold">Period for money in / out:</span>
        <input type="date" value={from} onChange={(event) => onPeriodChange(event.target.value, to)} className={`${inputClass} w-auto`} aria-label="From date" />
        <span>to</span>
        <input type="date" value={to} onChange={(event) => onPeriodChange(from, event.target.value)} className={`${inputClass} w-auto`} aria-label="To date" />
      </div>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Total in all banks" value={financeMoney(summary?.total_balance)} tone="indigo" help="Book balance as at today" />
        <OperationMetric label="Money in (period)" value={financeMoney(summary?.total_in)} tone="emerald" />
        <OperationMetric label="Money out (period)" value={financeMoney(summary?.total_out)} tone="amber" />
        <OperationMetric
          label="Customer cheques in hand"
          value={financeMoney(summary?.cheques_in_hand_amount)}
          tone="slate"
          help={`${summary?.cheques_in_hand_count ?? 0} cheques not yet deposited`}
        />
      </section>

      {summary && Math.abs(summary.unallocated) >= 0.01 && (
        <OperationNotice type="warning">
          <span className="inline-flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              The ledger Bank account (1002) shows {financeMoney(summary.gl_balance)}, which is {financeMoney(Math.abs(summary.unallocated))} {summary.unallocated > 0 ? 'more' : 'less'} than
              the total of the bank accounts. This usually means an opening balance was entered on ledger account 1002 but not on the bank accounts (Banks &amp; Branches),
              or some postings were saved without a bank account.
              {(summary.unassigned?.length ?? 0) > 0 && (
                <span className="mt-2 block">
                  <span className="block font-semibold">Postings without a bank account:</span>
                  <span className="mt-1 block space-y-0.5">
                    {summary.unassigned!.map((row) => (
                      <span key={`${row.source}-${row.ref}`} className="flex flex-wrap justify-between gap-x-4">
                        <span>{row.date} · {row.source_label} {row.ref}{row.party ? ` (${row.party})` : ''}</span>
                        <span className="tabular-nums">{financeMoney(row.amount)}</span>
                      </span>
                    ))}
                  </span>
                </span>
              )}
            </span>
          </span>
        </OperationNotice>
      )}

      {!loading && summary?.accounts.length === 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <EmptyState icon={Landmark} title="No bank accounts yet">Add your bank accounts under Banks &amp; Branches to start using banking.</EmptyState>
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {summary?.accounts.map((account) => (
          <article key={account.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"><Landmark className="h-5 w-5" /></span>
                <div>
                  <h3 className="font-bold text-slate-900">{account.bank_name}</h3>
                  <p className="text-xs text-slate-500">A/C {account.account_no}</p>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Balance</div>
                <div className={`text-xl font-bold tabular-nums ${account.balance < 0 ? 'text-rose-600' : 'text-slate-950'}`}>{financeMoney(account.balance)}</div>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-emerald-50 px-3 py-2">
                <dt className="text-xs text-emerald-700">Money in</dt>
                <dd className="font-semibold tabular-nums text-emerald-800">{financeMoney(account.period_in)}</dd>
              </div>
              <div className="rounded-xl bg-amber-50 px-3 py-2">
                <dt className="text-xs text-amber-700">Money out</dt>
                <dd className="font-semibold tabular-nums text-amber-800">{financeMoney(account.period_out)}</dd>
              </div>
            </dl>

            <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
              <li className="flex items-center gap-2">
                <Scale className="h-3.5 w-3.5 text-slate-400" />
                Cheques issued, not yet cleared: <span className="font-semibold">{account.unpresented_cheques_count}</span> · {financeMoney(account.unpresented_cheques_amount)}
              </li>
              {account.post_dated_cheques_count > 0 && (
                <li className="flex items-center gap-2">
                  <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                  Post-dated (future cheque date): <span className="font-semibold">{account.post_dated_cheques_count}</span> · {financeMoney(account.post_dated_cheques_amount)}
                </li>
              )}
              <li className="flex items-center gap-2">
                <ListChecks className="h-3.5 w-3.5 text-slate-400" />
                Last reconciled: <span className="font-semibold">{account.last_reconciled ? financeDate(account.last_reconciled) : 'Never'}</span>
              </li>
            </ul>

            <div className="mt-4 flex gap-2 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => onOpenBook(String(account.id))} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100">
                <BookOpen className="h-4 w-4" /> Bank book
              </button>
              <button type="button" onClick={() => onReconcile(String(account.id))} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700">
                <ListChecks className="h-4 w-4" /> Reconcile
              </button>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
