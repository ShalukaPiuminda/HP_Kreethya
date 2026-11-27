'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarRange,
  LoaderCircle,
  RefreshCcw,
} from 'lucide-react';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney } from '@/lib/finance';
import {
  currentPeriod,
  periodLabel,
  type MonthlySnapshotDashboard,
  type MonthlySnapshotPeriod,
  type SnapshotChequeGroup,
  type SnapshotExpenseRow,
} from '@/lib/monthly-snapshot';

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const sectionTitle = 'text-sm font-semibold uppercase tracking-wide text-slate-500';
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Monthly opening snapshot. Used as its own page and as a Dashboard tab
 * (`embedded` swaps the page header for a compact toolbar).
 */
export function MonthlySnapshotPanel({ embedded = false }: { embedded?: boolean }) {
  const { isSuperAdmin, hasPermission, loading: authLoading } = useAuth();
  const router = useRouter();
  const canView = isSuperAdmin || hasPermission('monthly-snapshot', 'can_read');

  const [period, setPeriod] = useState(currentPeriod());
  const [periods, setPeriods] = useState<MonthlySnapshotPeriod[]>([]);
  const [data, setData] = useState<MonthlySnapshotDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const load = useCallback(async (target: string) => {
    setLoading(true);
    setNotice(null);
    try {
      const [dashboard, list] = await Promise.all([
        api.get<MonthlySnapshotDashboard>(`/v1/monthly-snapshot?period=${target}`),
        api.get<MonthlySnapshotPeriod[]>('/v1/monthly-snapshot/periods'),
      ]);
      setData(dashboard.data ?? null);
      setPeriods(list.data ?? []);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Could not load the monthly snapshot.') });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!canView) {
      if (!embedded) router.replace('/dashboard');
      return;
    }
    const timer = window.setTimeout(() => void load(period), 0);
    return () => window.clearTimeout(timer);
  }, [authLoading, canView, embedded, load, period, router]);

  async function regenerate() {
    setRegenerating(true);
    setNotice(null);
    try {
      const response = await api.post<MonthlySnapshotDashboard>('/v1/monthly-snapshot/regenerate', { period });
      if (response.data) setData(response.data);
      setNotice({ type: 'success', message: 'Opening snapshot re-taken with the current figures.' });
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Could not regenerate the snapshot.') });
    } finally {
      setRegenerating(false);
    }
  }

  const periodOptions = useMemo(() => {
    const set = new Set([currentPeriod(), ...periods.map((p) => p.period)]);
    return [...set].sort().reverse();
  }, [periods]);

  const closingLabel = data?.is_current ? 'Now' : 'Month end';

  if (!canView) return null;

  const controls = (
          <>
            <select
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
              aria-label="Month"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              {periodOptions.map((option) => (
                <option key={option} value={option}>{periodLabel(option)}</option>
              ))}
            </select>
            {isSuperAdmin && data?.is_current && (
              <button
                type="button"
                onClick={() => void regenerate()}
                disabled={loading || regenerating}
                title="Re-take the opening figures for this month using today's balances"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {regenerating ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
                Regenerate
              </button>
            )}
          </>
  );

  return (
    <div className="space-y-6">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarRange className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-900">Monthly Snapshot</h2>
          </div>
          <div className="flex flex-wrap gap-2">{controls}</div>
        </div>
      ) : (
        <OperationHeader
          eyebrow="Administration"
          title="Monthly Snapshot"
          description="Opening position frozen on the 1st of the month, compared with where it stands now as sales, collections and expenses come in."
          icon={CalendarRange}
          actions={controls}
        />
      )}

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      {loading && !data ? (
        <div className={`${card} flex items-center gap-2 text-sm text-slate-500`}>
          <LoaderCircle className="h-4 w-4 animate-spin" /> Loading snapshot…
        </div>
      ) : data ? (
        <>
          <SnapshotMeta data={data} />

          <TwoSidedSummary data={data} closingLabel={closingLabel} />

          <section className="grid gap-4 xl:grid-cols-2">
            <CollectionsCard data={data} />
            <MovementCard data={data} closingLabel={closingLabel} />
          </section>

          <BanksCard data={data} closingLabel={closingLabel} />

          <section className="grid gap-4 xl:grid-cols-2">
            <ExpensesCard
              title={`Last month expenses · ${data.expenses.last_month ? periodLabel(data.expenses.last_month.from.slice(0, 7)) : ''}`}
              rows={data.expenses.last_month?.expenses ?? []}
              total={data.expenses.last_month?.expenses_total ?? 0}
              compareRows={data.expenses.this_month}
              compareTotal={data.expenses.this_month_total}
              compareLabel="This month so far"
            />
            <ChequesCard data={data} />
          </section>
        </>
      ) : null}
    </div>
  );
}

function SnapshotMeta({ data }: { data: MonthlySnapshotDashboard }) {
  const generated = data.snapshot.generated_at ? new Date(data.snapshot.generated_at).toLocaleString() : '—';
  const late = data.opening.captured_on && data.opening.captured_on !== data.opening.period;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
      <span>
        Branch <b className="text-slate-700">{data.branch}</b> · Opening as at end of{' '}
        <b className="text-slate-700">{data.opening.as_of}</b>
      </span>
      <span>
        Snapshot taken {generated} {data.snapshot.auto ? '(automatic)' : data.snapshot.generated_by ? `by ${data.snapshot.generated_by}` : ''}
      </span>
      <span>Compared with {data.is_current ? 'today' : 'month end'} ({data.current.as_of})</span>
      {late && (
        <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700 ring-1 ring-amber-100">
          Taken on {data.opening.captured_on}: stock, HP and credit balances are as of that day
        </span>
      )}
    </div>
  );
}

function Change({ value }: { value: number }) {
  if (Math.abs(value) < 0.005) return <span className="text-xs font-medium text-slate-400">No change</span>;
  const up = value > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums ${up ? 'text-emerald-600' : 'text-rose-600'}`}>
      <Icon className="h-3.5 w-3.5" />
      {up ? '+' : ''}{financeMoney(value)}
    </span>
  );
}

interface PlanRow {
  label: string;
  help?: string;
  /** Expected for the month; null when there is no estimate (shown as —). */
  expected: number | null;
  /** Actually received / paid so far this month. */
  actual: number;
}

const total = (rows: PlanRow[], key: 'expected' | 'actual') =>
  round2(rows.reduce((value, row) => value + (key === 'expected' ? (row.expected ?? 0) : row.actual), 0));

function PlanTable({
  title,
  subtitle,
  tone,
  rows,
  actualLabel,
  totalLabel,
}: {
  title: string;
  subtitle: string;
  tone: 'emerald' | 'rose';
  rows: PlanRow[];
  actualLabel: string;
  totalLabel: string;
}) {
  const head = tone === 'emerald' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800';
  const foot = tone === 'emerald' ? 'bg-emerald-50/70 text-emerald-900' : 'bg-rose-50/70 text-rose-900';
  const bar = tone === 'emerald' ? 'emerald' : 'indigo';
  const expectedTotal = total(rows, 'expected');
  const actualTotal = total(rows, 'actual');

  return (
    <div className="flex flex-col overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={`px-4 py-3 ${head}`}>
        <h2 className="text-base font-bold">{title}</h2>
        <p className="text-xs opacity-80">{subtitle}</p>
      </div>
      <table className="w-full min-w-[440px] text-sm">
        <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2 text-left">Item</th>
            <th className="px-4 py-2 text-right">Expected</th>
            <th className="px-4 py-2 text-right">{actualLabel}</th>
            <th className="px-4 py-2 text-right">Balance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => {
            const balance = row.expected === null ? null : round2(Math.max(0, row.expected - row.actual));
            return (
              <tr key={row.label}>
                <td className="px-4 py-2.5">
                  <span className="font-medium text-slate-700">{row.label}</span>
                  {row.help && <span className="block text-xs text-slate-400">{row.help}</span>}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                  {row.expected === null ? <span className="text-slate-400">—</span> : financeMoney(row.expected)}
                </td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">{financeMoney(row.actual)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">
                  {balance === null ? '—' : financeMoney(balance)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className={`border-t-2 border-slate-200 font-bold ${foot}`}>
            <td className="px-4 py-3">{totalLabel}</td>
            <td className="px-4 py-3 text-right tabular-nums">{financeMoney(expectedTotal)}</td>
            <td className="px-4 py-3 text-right tabular-nums">{financeMoney(actualTotal)}</td>
            <td className="px-4 py-3 text-right tabular-nums">{financeMoney(Math.max(0, round2(expectedTotal - actualTotal)))}</td>
          </tr>
        </tfoot>
      </table>
      <div className="mt-auto px-4 pb-3">
        <Progress value={actualTotal} total={expectedTotal} tone={bar} />
      </div>
    </div>
  );
}

function TwoSidedSummary({ data, closingLabel }: { data: MonthlySnapshotDashboard; closingLabel: string }) {
  const { opening, current, collections, expenses, sales } = data;
  const soFar = data.is_current ? 'Received so far' : 'Received';
  const paidSoFar = data.is_current ? 'Paid so far' : 'Paid';
  const chequesThisMonth = expenses.supplier_cheques_this_month;
  const carried = expenses.carried_cheques;

  const startMoney = round2(opening.cash_in_hand + opening.bank_total + opening.cheques_in_hand);
  const nowMoney = round2(current.cash_in_hand + current.bank_total + current.cheques_in_hand);

  const income: PlanRow[] = [
    {
      label: 'HP instalments',
      help: `${collections.hp.expected_count} instalments due this month · arrears ${financeMoney(collections.hp.overdue_carried)} not counted in expected`,
      expected: collections.hp.expected,
      actual: collections.hp.collected,
    },
    {
      label: 'Credit sales collections',
      help: 'Credit customers owed at the start of the month',
      expected: collections.credit.opening_outstanding,
      actual: collections.credit.collected,
    },
    {
      label: 'Cash / card sales',
      help: 'New invoice sales paid at the counter',
      expected: null,
      actual: Math.max(0, round2(sales.invoice_sales - collections.credit.new_credit_sales)),
    },
  ];

  const outgoing: PlanRow[] = [
    {
      label: 'Running expenses',
      help: 'Expected = same as last month',
      expected: expenses.last_month?.expenses_total ?? 0,
      actual: expenses.this_month_total,
    },
    {
      label: 'Supplier cheques due this month',
      help: `${chequesThisMonth.rows.length} cheques · paid = cheques passed`,
      expected: chequesThisMonth.total,
      actual: chequesThisMonth.by_status.passed?.amount ?? 0,
    },
    {
      label: 'Earlier supplier cheques to clear',
      help: `${carried.count} cheques still pending at the start of the month`,
      expected: carried.expected,
      actual: carried.passed,
    },
  ];

  const incomeExpected = total(income, 'expected');
  const incomeActual = total(income, 'actual');
  const outExpected = total(outgoing, 'expected');
  const outActual = total(outgoing, 'actual');
  const expectedEnd = round2(startMoney + incomeExpected - outExpected);
  const actualEnd = round2(startMoney + incomeActual - outActual);

  return (
    <section className="space-y-4">
      {/* Money available at the start of the month */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: 'Cash in hand', value: opening.cash_in_hand },
          { label: 'Bank balance', value: opening.bank_total },
          { label: 'Cheques in hand', value: opening.cheques_in_hand },
          { label: 'Starting money', value: startMoney, strong: true },
          { label: 'Stock value (cost)', value: opening.stock_value, muted: true },
        ].map((item) => (
          <div
            key={item.label}
            className={`rounded-2xl border px-4 py-3 shadow-sm ${
              item.strong ? 'border-indigo-200 bg-indigo-50' : 'border-slate-200 bg-white'
            }`}
          >
            <p className={`text-xs font-medium ${item.strong ? 'text-indigo-700' : 'text-slate-500'}`}>
              {item.label} {item.muted ? '· not counted as money' : 'on the 1st'}
            </p>
            <p className={`mt-0.5 text-lg font-bold tabular-nums ${item.strong ? 'text-indigo-800' : 'text-slate-900'}`}>
              {financeMoney(item.value)}
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <PlanTable
          title="Income this month"
          subtitle="Money expected to come in, and how much has come in"
          tone="emerald"
          rows={income}
          actualLabel={soFar}
          totalLabel="Total income"
        />
        <PlanTable
          title="Expenses this month"
          subtitle="Money expected to go out, and how much has gone out"
          tone="rose"
          rows={outgoing}
          actualLabel={paidSoFar}
          totalLabel="Total expenses"
        />
      </div>

      {/* Total of all */}
      <div className="overflow-x-auto rounded-2xl border border-indigo-200 bg-indigo-50/60 shadow-sm">
        <table className="w-full min-w-[440px] text-sm">
          <thead className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            <tr>
              <th className="px-5 py-3 text-left">Total of all</th>
              <th className="px-5 py-3 text-right">Expected for the month</th>
              <th className="px-5 py-3 text-right">{data.is_current ? 'Actual so far' : 'Actual'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-indigo-100">
            <tr>
              <td className="px-5 py-2.5 font-medium text-slate-700">Starting money (cash + bank + cheques)</td>
              <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(startMoney)}</td>
              <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(startMoney)}</td>
            </tr>
            <tr>
              <td className="px-5 py-2.5 font-medium text-slate-700">Add: income</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-emerald-700">+{financeMoney(incomeExpected)}</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-emerald-700">+{financeMoney(incomeActual)}</td>
            </tr>
            <tr>
              <td className="px-5 py-2.5 font-medium text-slate-700">Less: expenses</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-rose-700">−{financeMoney(outExpected)}</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-rose-700">−{financeMoney(outActual)}</td>
            </tr>
            <tr>
              <td className="px-5 py-2.5 font-medium text-slate-700">Income minus expenses</td>
              <td className={`px-5 py-2.5 text-right font-semibold tabular-nums ${incomeExpected >= outExpected ? 'text-emerald-700' : 'text-rose-700'}`}>
                {financeMoney(round2(incomeExpected - outExpected))}
              </td>
              <td className={`px-5 py-2.5 text-right font-semibold tabular-nums ${incomeActual >= outActual ? 'text-emerald-700' : 'text-rose-700'}`}>
                {financeMoney(round2(incomeActual - outActual))}
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-indigo-200 text-base font-bold text-indigo-900">
              <td className="px-5 py-3">Money at month end</td>
              <td className="px-5 py-3 text-right tabular-nums">{financeMoney(expectedEnd)}</td>
              <td className="px-5 py-3 text-right tabular-nums">{financeMoney(actualEnd)}</td>
            </tr>
          </tfoot>
        </table>
        <p className="px-5 pb-3 text-xs text-indigo-700/80">
          {closingLabel} the books show {financeMoney(nowMoney)} in cash, bank and cheques. The difference from the actual
          figure above comes from purchases, supplier payments and other movements listed under &ldquo;How cash + bank moved&rdquo;.
        </p>
      </div>
    </section>
  );
}

function Progress({ value, total, tone = 'indigo' }: { value: number; total: number; tone?: 'indigo' | 'emerald' }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="mt-2">
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full ${tone === 'emerald' ? 'bg-emerald-500' : 'bg-indigo-500'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-1 text-right text-xs font-semibold tabular-nums text-slate-500">{total > 0 ? `${pct}%` : '—'}</p>
    </div>
  );
}

function Line({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className={muted ? 'text-slate-400' : 'text-slate-600'}>{label}</span>
      <span className={`tabular-nums ${strong ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}`}>{value}</span>
    </div>
  );
}

function CollectionsCard({ data }: { data: MonthlySnapshotDashboard }) {
  const { hp, credit } = data.collections;
  return (
    <div className={card}>
      <h2 className={sectionTitle}>Collections this month</h2>

      <div className="mt-4">
        <p className="font-semibold text-slate-800">Hire purchase</p>
        <Line label={`Due this month (${hp.expected_count} instalments)`} value={financeMoney(hp.expected)} />
        <Line label="Collected so far" value={financeMoney(hp.collected)} strong />
        <Progress value={hp.collected} total={hp.expected} />
        <Line label={`Still unpaid from this month (${hp.remaining_count})`} value={financeMoney(hp.remaining_due_month)} />
        <Line label="Overdue carried from earlier months" value={financeMoney(hp.overdue_carried)} muted />
      </div>

      <div className="mt-5 border-t border-slate-100 pt-4">
        <p className="font-semibold text-slate-800">Credit sales</p>
        <Line label="Outstanding at opening" value={financeMoney(credit.opening_outstanding)} />
        <Line label="Collected so far" value={financeMoney(credit.collected)} strong />
        <Progress value={credit.collected} total={credit.opening_outstanding} tone="emerald" />
        <Line label="New credit given this month" value={financeMoney(credit.new_credit_sales)} />
        <Line
          label="Outstanding now"
          value={credit.current_outstanding === null ? '—' : financeMoney(credit.current_outstanding)}
        />
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4">
        <div>
          <p className="text-xs text-slate-400">Invoice sales</p>
          <p className="font-bold tabular-nums text-slate-900">{financeMoney(data.sales.invoice_sales)}</p>
        </div>
        <div>
          <p className="text-xs text-slate-400">HP sales</p>
          <p className="font-bold tabular-nums text-slate-900">{financeMoney(data.sales.hp_sales)}</p>
        </div>
      </div>
    </div>
  );
}

function MovementCard({ data, closingLabel }: { data: MonthlySnapshotDashboard; closingLabel: string }) {
  const opening = round2(data.opening.cash_in_hand + data.opening.bank_total);
  const closing = round2(data.current.cash_in_hand + data.current.bank_total);
  const rows = data.movements.rows;
  const max = Math.max(1, ...rows.map((row) => Math.abs(row.net)));

  return (
    <div className={card}>
      <h2 className={sectionTitle}>How cash + bank moved</h2>
      <p className="mt-1 text-xs text-slate-400">Ledger movements on cash in hand and bank. Transfers between them cancel out.</p>

      <div className="mt-4 flex items-baseline justify-between rounded-xl bg-slate-50 px-3 py-2">
        <span className="text-sm font-medium text-slate-600">Opening cash + bank</span>
        <span className="font-bold tabular-nums text-slate-900">{financeMoney(opening)}</span>
      </div>

      <ul className="mt-2 space-y-1.5">
        {rows.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">No money movements yet this month.</li>}
        {rows.map((row) => {
          const positive = row.net >= 0;
          return (
            <li key={row.label} className="px-3 py-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-slate-600">{row.label}</span>
                <span className={`font-semibold tabular-nums ${positive ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {positive ? '+' : ''}{financeMoney(row.net)}
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full ${positive ? 'bg-emerald-400' : 'bg-rose-400'}`}
                  style={{ width: `${Math.max(2, (Math.abs(row.net) / max) * 100)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex items-baseline justify-between rounded-xl bg-indigo-50 px-3 py-2">
        <span className="text-sm font-semibold text-indigo-700">{closingLabel} cash + bank</span>
        <span className="flex items-baseline gap-2">
          <Change value={round2(closing - opening)} />
          <span className="font-bold tabular-nums text-indigo-700">{financeMoney(closing)}</span>
        </span>
      </div>
    </div>
  );
}

function BanksCard({ data, closingLabel }: { data: MonthlySnapshotDashboard; closingLabel: string }) {
  const { banks } = data;
  const showUnallocated = Math.abs(banks.unallocated_opening) >= 0.01 || Math.abs(banks.unallocated_current) >= 0.01;

  return (
    <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="px-5 pt-5">
        <h2 className={sectionTitle}>Bank accounts</h2>
      </div>
      <table className="mt-3 w-full min-w-[560px] text-sm">
        <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-5 py-2.5 text-left">Account</th>
            <th className="px-5 py-2.5 text-right">Opening</th>
            <th className="px-5 py-2.5 text-right">{closingLabel}</th>
            <th className="px-5 py-2.5 text-right">Change</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {banks.accounts.length === 0 && (
            <tr><td colSpan={4} className="px-5 py-3 text-slate-400">No bank accounts set up.</td></tr>
          )}
          {banks.accounts.map((row) => (
            <tr key={row.id}>
              <td className="px-5 py-2.5">
                <span className="font-medium text-slate-800">{row.bank_name}</span>
                <span className="ml-2 text-xs text-slate-400">{row.account_no}</span>
              </td>
              <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(row.opening)}</td>
              <td className="px-5 py-2.5 text-right font-semibold tabular-nums">{financeMoney(row.current)}</td>
              <td className="px-5 py-2.5 text-right"><Change value={row.change} /></td>
            </tr>
          ))}
          {showUnallocated && (
            <tr className="text-slate-500">
              <td className="px-5 py-2.5" title="Opening balances and bank postings saved without a bank account. Keeps the total equal to the ledger.">
                Not linked to an account (ledger reconciliation)
              </td>
              <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(banks.unallocated_opening)}</td>
              <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(banks.unallocated_current)}</td>
              <td className="px-5 py-2.5 text-right"><Change value={round2(banks.unallocated_current - banks.unallocated_opening)} /></td>
            </tr>
          )}
        </tbody>
        <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
          <tr>
            <td className="px-5 py-2.5 text-slate-700">Total bank</td>
            <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(banks.opening_total)}</td>
            <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(banks.current_total)}</td>
            <td className="px-5 py-2.5 text-right"><Change value={round2(banks.current_total - banks.opening_total)} /></td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function ExpensesCard({
  title,
  rows,
  total,
  compareRows,
  compareTotal,
  compareLabel,
}: {
  title: string;
  rows: SnapshotExpenseRow[];
  total: number;
  compareRows: SnapshotExpenseRow[];
  compareTotal: number;
  compareLabel: string;
}) {
  const key = (row: SnapshotExpenseRow) => row.code || row.category;
  const compare = new Map(compareRows.map((row) => [key(row), row.amount]));
  const all = [...rows];
  for (const row of compareRows) if (!rows.some((r) => key(r) === key(row))) all.push({ ...row, amount: 0, entries: 0 });

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="px-5 pt-5">
        <h2 className={sectionTitle}>{title}</h2>
      </div>
      <table className="mt-3 w-full min-w-[420px] text-sm">
        <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-5 py-2.5 text-left">Category</th>
            <th className="px-5 py-2.5 text-right">Last month</th>
            <th className="px-5 py-2.5 text-right">{compareLabel}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {all.length === 0 && (
            <tr><td colSpan={3} className="px-5 py-3 text-slate-400">No expenses recorded.</td></tr>
          )}
          {all.map((row) => {
            const now = compare.get(key(row)) ?? 0;
            return (
              <tr key={key(row)}>
                <td className="px-5 py-2.5 text-slate-700">
                  {row.category}
                  {row.code && <span className="ml-2 text-xs text-slate-400">{row.code}</span>}
                </td>
                <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(row.amount)}</td>
                <td className={`px-5 py-2.5 text-right tabular-nums ${now > row.amount && row.amount > 0 ? 'font-semibold text-rose-600' : ''}`}>
                  {financeMoney(now)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
          <tr>
            <td className="px-5 py-2.5 text-slate-700">Total</td>
            <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(total)}</td>
            <td className="px-5 py-2.5 text-right tabular-nums">
              {financeMoney(compareTotal)}
              {total > 0 && <Progress value={compareTotal} total={total} />}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 ring-amber-100',
  passed: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  returned: 'bg-rose-50 text-rose-700 ring-rose-100',
};

function ChequeTable({ group, empty }: { group: SnapshotChequeGroup | null | undefined; empty: string }) {
  const rows = group?.rows ?? [];
  return (
    <table className="mt-2 w-full min-w-[420px] text-sm">
      <tbody className="divide-y divide-slate-100">
        {rows.length === 0 && <tr><td className="py-2 text-slate-400">{empty}</td></tr>}
        {rows.map((row) => (
          <tr key={row.id}>
            <td className="py-2 pr-3">
              <span className="font-medium text-slate-800">{row.cheque_no}</span>
              <span className="ml-2 text-xs text-slate-400">{row.bank}</span>
            </td>
            <td className="py-2 pr-3 text-slate-500">{row.release_date}</td>
            <td className="py-2 pr-3">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ${STATUS_STYLE[row.status] ?? ''}`}>
                {row.status}
              </span>
            </td>
            <td className="py-2 text-right font-semibold tabular-nums">{financeMoney(row.amount)}</td>
          </tr>
        ))}
      </tbody>
      {rows.length > 0 && (
        <tfoot className="border-t border-slate-200 font-semibold">
          <tr>
            <td colSpan={3} className="py-2 text-slate-700">Total</td>
            <td className="py-2 text-right tabular-nums">{financeMoney(group?.total ?? 0)}</td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

function ChequesCard({ data }: { data: MonthlySnapshotDashboard }) {
  const last = data.expenses.last_month;
  const byStatus = last?.supplier_cheques_by_status ?? {};
  const thisMonth = data.expenses.supplier_cheques_this_month;
  const passedNow = thisMonth.by_status.passed?.amount ?? 0;
  const dueTotal = thisMonth.total;

  return (
    <div className={`${card} overflow-x-auto`}>
      <h2 className={sectionTitle}>Supplier cheques</h2>

      <div className="mt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-semibold text-slate-800">Last month</p>
          <p className="text-xs text-slate-500">
            Passed {financeMoney(byStatus.passed?.amount ?? 0)} · Pending {financeMoney(byStatus.pending?.amount ?? 0)}
            {byStatus.returned ? ` · Returned ${financeMoney(byStatus.returned.amount)}` : ''}
          </p>
        </div>
        <ChequeTable
          group={last ? { rows: last.supplier_cheques, total: last.supplier_cheques_total, by_status: byStatus } : null}
          empty="No supplier cheques last month."
        />
      </div>

      <div className="mt-5 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-semibold text-slate-800">Due this month</p>
          <p className="text-xs text-slate-500">Paid {financeMoney(passedNow)} of {financeMoney(dueTotal)}</p>
        </div>
        <Progress value={passedNow} total={dueTotal} tone="emerald" />
        <ChequeTable group={thisMonth} empty="No supplier cheques due this month." />
      </div>
    </div>
  );
}
