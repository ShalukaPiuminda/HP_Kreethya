'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, LoaderCircle, RefreshCcw, Search, UserRoundCheck } from 'lucide-react';
import {
  LoadingTableRow,
  OperationHeader,
  OperationMetric,
  OperationNotice,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency } from '@/lib/inventory';
import { displayDate } from '@/lib/purchases';
import type { CreditCustomer, CustomerOutstanding } from '@/lib/sales';
import { useBranchScope } from '@/lib/branch-scope';

type AgeFilter = 'all' | '0-30' | '31-60' | '61-90' | '90+';

const AGE_FILTERS: { value: AgeFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: '0-30', label: '0–30 days' },
  { value: '31-60', label: '31–60' },
  { value: '61-90', label: '61–90' },
  { value: '90+', label: '90+' },
];

function inAgeBucket(days: number, filter: AgeFilter) {
  switch (filter) {
    case '0-30': return days <= 30;
    case '31-60': return days > 30 && days <= 60;
    case '61-90': return days > 60 && days <= 90;
    case '90+': return days > 90;
    default: return true;
  }
}

function ageTone(days: number) {
  if (days > 90) return 'bg-rose-50 text-rose-700 ring-rose-200';
  if (days > 60) return 'bg-orange-50 text-orange-700 ring-orange-200';
  if (days > 30) return 'bg-amber-50 text-amber-700 ring-amber-200';
  return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
}

export default function CreditCustomersPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('sales', 'can_read');
  const { withBranches } = useBranchScope();

  const [rows, setRows] = useState<CreditCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [age, setAge] = useState<AgeFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, CustomerOutstanding | 'loading' | 'error'>>({});

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<CreditCustomer[]>(withBranches('/v1/customer-payments/credit-customers'));
      setRows(response.data ?? []);
      setDetails({});
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load credit customers.'));
    } finally {
      setLoading(false);
    }
  }, [canRead, withBranches]);

  useEffect(() => {
    const timer = window.setTimeout(loadData, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const toggle = async (code: string) => {
    if (expanded === code) {
      setExpanded(null);
      return;
    }
    setExpanded(code);
    if (details[code] && details[code] !== 'error') return;
    setDetails((current) => ({ ...current, [code]: 'loading' }));
    try {
      const response = await api.get<CustomerOutstanding>(
        `/v1/customer-payments/outstanding?customer_code=${encodeURIComponent(code)}`
      );
      setDetails((current) => ({ ...current, [code]: response.data ?? 'error' }));
    } catch {
      setDetails((current) => ({ ...current, [code]: 'error' }));
    }
  };

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (!inAgeBucket(row.days_outstanding, age)) return false;
      if (!term) return true;
      return [row.customer_code, row.name, row.nic, row.phone, row.area, row.route]
        .some((value) => (value ?? '').toLowerCase().includes(term));
    });
  }, [rows, search, age]);

  const metrics = useMemo(() => ({
    customers: rows.length,
    outstanding: rows.reduce((sum, row) => sum + row.outstanding, 0),
    invoices: rows.reduce((sum, row) => sum + row.open_invoices, 0),
    overdue90: rows.filter((row) => row.days_outstanding > 90).reduce((sum, row) => sum + row.outstanding, 0),
  }), [rows]);

  const visibleTotal = visible.reduce((sum, row) => sum + row.outstanding, 0);

  if (!canRead) {
    return <OperationNotice type="error" popup={false}>You do not have permission to view credit customers.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Customer Accounts"
        title="Credit Customers"
        description="Customers with unpaid balances on credit sales invoices, oldest debt age and last payment. HP balances are tracked in the Hire Purchase module."
        icon={UserRoundCheck}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
          <Link href="/dashboard/customer-payments" className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700">
            Receive Payment
          </Link>
          </div>
        }
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Credit Customers" value={metrics.customers.toLocaleString()} tone="indigo" />
        <OperationMetric label="Total Outstanding" value={formatCurrency(metrics.outstanding)} tone="amber" />
        <OperationMetric label="Unpaid Invoices" value={metrics.invoices.toLocaleString()} />
        <OperationMetric label="Over 90 Days" value={formatCurrency(metrics.overdue90)} tone="rose" />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap rounded-xl bg-slate-100 p-1">
            {AGE_FILTERS.map((filter) => (
              <button
                key={filter.value}
                type="button"
                onClick={() => setAge(filter.value)}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${age === filter.value ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'}`}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <div className="flex w-full gap-2 lg:max-w-md">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, NIC, phone, area" className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none focus:border-indigo-300" />
            </div>
            <button type="button" onClick={loadData} title="Refresh" className="rounded-xl border border-slate-200 p-2.5 text-slate-500"><RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-10 px-3 py-3.5" />
                <th className="px-4 py-3.5">Customer</th>
                <th className="px-4 py-3.5">Area / Route</th>
                <th className="px-4 py-3.5 text-center">Invoices</th>
                <th className="px-4 py-3.5 text-right">Billed</th>
                <th className="px-4 py-3.5 text-right">Paid</th>
                <th className="px-4 py-3.5 text-right">Outstanding</th>
                <th className="px-4 py-3.5">Oldest Due</th>
                <th className="px-4 py-3.5">Last Payment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <LoadingTableRow columns={9} label="Loading credit customers..." /> : visible.length === 0 ? (
                <tr><td colSpan={9} className="px-5 py-14 text-center text-slate-400">No credit customers found.</td></tr>
              ) : visible.map((row) => {
                const open = expanded === row.customer_code;
                const detail = details[row.customer_code];
                return (
                  <Fragment key={row.customer_code}>
                    <tr onClick={() => toggle(row.customer_code)} className={`cursor-pointer ${open ? 'bg-indigo-50/40' : 'hover:bg-slate-50'}`}>
                      <td className="px-3 py-4 text-slate-400">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                      <td className="px-4 py-4">
                        <div className="font-semibold text-slate-900">{row.name || row.customer_code}</div>
                        <div className="mt-1 text-xs text-slate-400">{[row.customer_code, row.nic, row.phone].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="px-4 py-4 text-slate-600">{[row.area, row.route].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="px-4 py-4 text-center font-semibold">{row.open_invoices}</td>
                      <td className="px-4 py-4 text-right">{formatCurrency(row.invoice_total)}</td>
                      <td className="px-4 py-4 text-right text-emerald-700">{formatCurrency(row.paid_amount)}</td>
                      <td className="px-4 py-4 text-right text-base font-bold text-amber-700">
                        {formatCurrency(row.outstanding)}
                        {row.advance_balance > 0 && <div className="text-xs font-medium text-indigo-600">Advance {formatCurrency(row.advance_balance)}</div>}
                      </td>
                      <td className="px-4 py-4">
                        <div className="text-slate-700">{displayDate(row.oldest_invoice_date)}</div>
                        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${ageTone(row.days_outstanding)}`}>{row.days_outstanding} days</span>
                      </td>
                      <td className="px-4 py-4 text-slate-600">{row.last_payment_date ? displayDate(row.last_payment_date) : <span className="text-slate-400">Never</span>}</td>
                    </tr>
                    {open && (
                      <tr className="bg-slate-50/60">
                        <td />
                        <td colSpan={8} className="px-4 pb-5 pt-2">
                          {detail === 'loading' || detail === undefined ? (
                            <div className="flex items-center gap-2 py-4 text-sm text-slate-400"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading invoices...</div>
                          ) : detail === 'error' ? (
                            <div className="py-4 text-sm text-rose-600">Unable to load this customer&apos;s invoices.</div>
                          ) : (
                            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                              <table className="w-full text-sm">
                                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-400">
                                  <tr><th className="px-4 py-2.5">Invoice</th><th className="px-4 py-2.5">Date</th><th className="px-4 py-2.5">Reference</th><th className="px-4 py-2.5 text-right">Net</th><th className="px-4 py-2.5 text-right">Paid</th><th className="px-4 py-2.5 text-right">Outstanding</th></tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {detail.invoices.map((invoice) => (
                                    <tr key={invoice.invoice_no}>
                                      <td className="px-4 py-2.5 font-mono text-xs font-bold text-indigo-700">{invoice.invoice_no}</td>
                                      <td className="px-4 py-2.5">{displayDate(invoice.invoice_date)}</td>
                                      <td className="px-4 py-2.5 text-slate-500">{invoice.reference_no || '—'}</td>
                                      <td className="px-4 py-2.5 text-right">{formatCurrency(invoice.net_amount)}</td>
                                      <td className="px-4 py-2.5 text-right">{formatCurrency(invoice.paid_amount)}</td>
                                      <td className="px-4 py-2.5 text-right font-bold text-amber-700">{formatCurrency(invoice.outstanding)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              {detail.hp_outstanding > 0 && (
                                <div className="border-t border-slate-100 px-4 py-2.5 text-xs font-medium text-amber-600">Also has HP balance {formatCurrency(detail.hp_outstanding)} (Hire Purchase module).</div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            {!loading && visible.length > 0 && (
              <tfoot className="border-t border-slate-200 bg-slate-50 text-sm font-semibold">
                <tr>
                  <td colSpan={6} className="px-4 py-3 text-right text-slate-500">{visible.length} customers</td>
                  <td className="px-4 py-3 text-right text-base font-bold text-slate-900">{formatCurrency(visibleTotal)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
