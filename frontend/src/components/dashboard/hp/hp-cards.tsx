'use client';

import Link from 'next/link';
import { CalendarClock, CalendarDays, CalendarRange, CircleCheck, Phone } from 'lucide-react';
import { financeMoney } from '@/lib/finance';
import type { HPDashboard } from '@/lib/hp-dashboard';

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';

function CardHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

function Skeleton({ className = 'h-32' }: { className?: string }) {
  return <div className={`${className} animate-pulse rounded-xl bg-slate-50`} />;
}

// Ordinal severity ramp for ageing buckets: newer arrears lighter, oldest darkest.
const AGEING_STYLES = [
  'bg-amber-200 text-amber-900',
  'bg-amber-400 text-amber-950',
  'bg-orange-500 text-white',
  'bg-rose-600 text-white',
];

/** "Financial structure" style bar of arrears by how long they have been overdue. */
export function ArrearsAgeingCard({ data }: { data: HPDashboard | null }) {
  const ageing = data?.arrears.ageing ?? [];
  const total = ageing.reduce((sum, bucket) => sum + bucket.amount, 0);

  return (
    <section className={card}>
      <CardHeader
        title="Arrears ageing"
        subtitle={
          data
            ? `${financeMoney(data.arrears.amount)} overdue across ${data.arrears.agreements} agreement${data.arrears.agreements === 1 ? '' : 's'} · by oldest unpaid instalment`
            : 'By oldest unpaid instalment'
        }
        action={
          <Link href="/dashboard/reminder-letters" className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50">
            Reminder letters
          </Link>
        }
      />
      {!data ? (
        <Skeleton className="h-36" />
      ) : total <= 0 ? (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-6 text-sm font-medium text-emerald-800">
          <CircleCheck className="h-4 w-4" /> No arrears — every active agreement is up to date.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {ageing.map((bucket, index) => (
              <div key={bucket.key} className="min-w-0">
                <p className="flex items-center gap-1.5 truncate text-xs font-medium text-slate-500">
                  <span className={`h-2.5 w-2.5 rounded-sm ${AGEING_STYLES[index].split(' ')[0]}`} aria-hidden />
                  {bucket.label}
                </p>
                <p className="mt-1 truncate text-lg font-bold tabular-nums text-slate-950">{financeMoney(bucket.amount)}</p>
                <p className="text-xs text-slate-500">{bucket.agreements} agreement{bucket.agreements === 1 ? '' : 's'}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 flex h-12 gap-1.5" role="img" aria-label="Share of arrears by age">
            {ageing.map((bucket, index) =>
              bucket.amount > 0 ? (
                <div
                  key={bucket.key}
                  className={`flex min-w-10 items-center justify-center rounded-xl text-xs font-semibold tabular-nums ${AGEING_STYLES[index]}`}
                  style={{ flexGrow: bucket.amount, flexBasis: 0 }}
                  title={`${bucket.label}: ${financeMoney(bucket.amount)}`}
                >
                  {Math.round((bucket.amount / total) * 100)}%
                </div>
              ) : null
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** Instalments coming due: today, next 7 days, next 30 days. */
export function DueSoonCard({ data }: { data: HPDashboard | null }) {
  const rows = data
    ? [
        { label: 'Due today', icon: CalendarClock, ...data.due.today, highlight: true },
        { label: 'Next 7 days', icon: CalendarDays, ...data.due.next_7_days, highlight: false },
        { label: 'Next 30 days', icon: CalendarRange, ...data.due.next_30_days, highlight: false },
      ]
    : [];

  return (
    <section className={card}>
      <CardHeader
        title="Upcoming collections"
        subtitle="Unpaid instalment balances coming due"
        action={
          <Link href="/dashboard/installments" className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50">
            Installments
          </Link>
        }
      />
      {!data ? (
        <Skeleton />
      ) : (
        <ul className="space-y-2">
          {rows.map(({ label, icon: Icon, instalments, amount, highlight }) => (
            <li
              key={label}
              className={`flex items-center gap-3 rounded-xl px-3 py-3 ${highlight ? 'bg-indigo-50 ring-1 ring-inset ring-indigo-100' : 'bg-slate-50'}`}
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white text-indigo-600 shadow-sm ring-1 ring-slate-200">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-800">{label}</span>
                <span className="block text-xs text-slate-500">{instalments} instalment{instalments === 1 ? '' : 's'}</span>
              </span>
              <span className="text-sm font-bold tabular-nums text-slate-950">{financeMoney(amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The ten agreements with the largest arrears. */
export function TopArrearsTable({ data }: { data: HPDashboard | null }) {
  const rows = data?.arrears.top ?? [];

  return (
    <section className={card}>
      <CardHeader
        title="Top arrears"
        subtitle="Agreements with the largest overdue balance"
        action={
          <Link href="/dashboard/reminder-letters" className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50">
            View all
          </Link>
        }
      />
      {!data ? (
        <Skeleton className="h-56" />
      ) : rows.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">No agreements in arrears.</p>
      ) : (
        <div className="-mx-2 overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-y-1.5 px-2 text-sm">
            <thead>
              <tr className="text-left text-xs font-medium text-slate-400">
                <th className="px-3 pb-1 font-medium">Agreement</th>
                <th className="px-3 pb-1 font-medium">Customer</th>
                <th className="px-3 pb-1 font-medium">Overdue</th>
                <th className="px-3 pb-1 font-medium">Days</th>
                <th className="px-3 pb-1 text-right font-medium">Arrears</th>
                <th className="px-3 pb-1 text-right font-medium">Outstanding</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const severe = row.days_overdue > 90;
                const warn = row.days_overdue > 30;
                return (
                  <tr key={row.invoice_no} className="bg-slate-50">
                    <td className="rounded-l-xl px-3 py-2.5">
                      <span className="block font-semibold text-slate-900">{row.agreement_no}</span>
                      <span className="block text-xs text-slate-500">{row.schema_type}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="block max-w-48 truncate font-medium text-slate-800">{row.customer_name || row.customer_code}</span>
                      {row.customer_phone && (
                        <a href={`tel:${row.customer_phone}`} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600">
                          <Phone className="h-3 w-3" aria-hidden /> {row.customer_phone}
                        </a>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {row.overdue_instalments} instalment{row.overdue_instalments === 1 ? '' : 's'}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${
                          severe
                            ? 'bg-rose-50 text-rose-700 ring-rose-200'
                            : warn
                              ? 'bg-amber-50 text-amber-700 ring-amber-200'
                              : 'bg-slate-100 text-slate-700 ring-slate-200'
                        }`}
                      >
                        {row.days_overdue}d
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-950">{financeMoney(row.arrears_amount)}</td>
                    <td className="rounded-r-xl px-3 py-2.5 text-right tabular-nums text-slate-600">{financeMoney(row.outstanding_amount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const STATUS_STYLES: Record<string, { label: string; className: string }> = {
  active: { label: 'Active', className: 'bg-indigo-600' },
  completed: { label: 'Completed', className: 'bg-indigo-400' },
  converted: { label: 'Converted to cash', className: 'bg-indigo-200' },
  returned: { label: 'Returned', className: 'bg-slate-300' },
  seized: { label: 'Seized', className: 'bg-rose-400' },
  rescheduled: { label: 'Rescheduled', className: 'bg-amber-400' },
};

/** Style for a status; unknown statuses get a neutral colour instead of crashing the card. */
function statusStyle(status: string): { label: string; className: string } {
  return STATUS_STYLES[status] ?? {
    label: status.replaceAll('_', ' ').replace(/^\w/, (letter) => letter.toUpperCase()),
    className: 'bg-slate-400',
  };
}

/** Agreements by status, plus active outstanding by scheme. */
export function PortfolioCard({ data }: { data: HPDashboard | null }) {
  const statuses = data?.portfolio.status_counts ?? [];
  const totalAgreements = statuses.reduce((sum, row) => sum + row.agreements, 0);
  const schemes = data?.schemes ?? [];
  const maxOutstanding = Math.max(1, ...schemes.map((row) => row.outstanding));
  const paidShare =
    data && data.portfolio.active_contract_value > 0
      ? Math.round((data.portfolio.active_paid / data.portfolio.active_contract_value) * 100)
      : null;

  return (
    <section className={card}>
      <CardHeader title="Portfolio" subtitle={`${totalAgreements} agreements in total`} />
      {!data ? (
        <Skeleton className="h-56" />
      ) : (
        <div className="space-y-6">
          {totalAgreements > 0 && (
            <div>
              <div className="flex h-3 gap-1 overflow-hidden rounded-full" role="img" aria-label="Agreements by status">
                {statuses.map((row) =>
                  row.agreements > 0 ? (
                    <span
                      key={row.status}
                      className={`${statusStyle(row.status).className} rounded-full`}
                      style={{ flexGrow: row.agreements, flexBasis: 0 }}
                    />
                  ) : null
                )}
              </div>
              <ul className="mt-3 grid grid-cols-2 gap-2 text-xs">
                {statuses.map((row) => (
                  <li key={row.status} className="flex items-center gap-2 text-slate-600">
                    <span className={`h-2.5 w-2.5 rounded-sm ${statusStyle(row.status).className}`} aria-hidden />
                    {statusStyle(row.status).label}
                    <span className="ml-auto font-semibold tabular-nums text-slate-900">{row.agreements}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {paidShare !== null && (
            <div>
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-medium text-slate-500">Active contracts recovered</span>
                <span className="font-semibold tabular-nums text-slate-900">{paidShare}%</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(paidShare, 100)}%` }} />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {financeMoney(data.portfolio.active_paid)} paid of {financeMoney(data.portfolio.active_contract_value)}
              </p>
            </div>
          )}

          <div>
            <p className="mb-2 text-xs font-medium text-slate-500">Active outstanding by scheme</p>
            {schemes.length === 0 ? (
              <p className="text-sm text-slate-500">No active agreements.</p>
            ) : (
              <ul className="space-y-2.5">
                {schemes.slice(0, 6).map((row) => (
                  <li key={row.schema_type}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate font-medium text-slate-800">
                        {row.schema_type}
                        <span className="ml-1.5 text-xs font-normal text-slate-500">{row.agreements}</span>
                      </span>
                      <span className="font-semibold tabular-nums text-slate-900">{financeMoney(row.outstanding)}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-indigo-500" style={{ width: `${(row.outstanding / maxOutstanding) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
