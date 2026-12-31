'use client';

import Link from 'next/link';
import { InvoiceDetails } from '@/components/sales-record-details';
import { useCallback, useEffect, useState } from 'react';
import {
  PencilLine,
  Plus,
  Printer,
  ReceiptText,
  RefreshCcw,
  Search,
  Truck,
} from 'lucide-react';
import {
  LoadingTableRow,
  OperationHeader,
  OperationMetric,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { BranchBadge } from '@/components/branch-switcher';
import { useBranchScope } from '@/lib/branch-scope';
import { useUrlQuery } from '@/lib/url-query';
import { SalesBlockers } from '@/components/sales/sales-blockers';
import { salesCreateBlockers, salesFormOptions, type SalesFormOptions, salesFormResult } from '@/lib/sales-options';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency } from '@/lib/inventory';
import { displayDate, numeric } from '@/lib/purchases';
import { SalesInvoice } from '@/lib/sales';
import { SALES_INVOICE_EDIT_MODULE } from '@/lib/record-edit';

const INVOICES_PER_PAGE = 25;

export default function SalesPage() {
  const [detailRecord, setDetailRecord] = useState<SalesInvoice | null>(null);
  const { hasPermission, featureEnabled } = useAuth();
  // Managers may list several branches' invoices (read only); edits stay in the working branch.
  const { withBranches, current: workingBranch } = useBranchScope();
  const canRead = hasPermission('sales', 'can_read');
  const canCreate = hasPermission('sales', 'can_create');
  const canEditInvoice = featureEnabled('sales_invoice_edit') && hasPermission(SALES_INVOICE_EDIT_MODULE, 'can_update');

  const [invoices, setInvoices] = useState<SalesInvoice[]>([]);
  // For the create button, and kept as the starting copy for the form page.
  const [options, setOptions] = useState<SalesFormOptions | null>(salesFormOptions.saved);
  const [search, setSearch] = useState('');
  useUrlQuery(setSearch);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [pagination, setPagination] = useState({ current_page: 1, last_page: 1, per_page: INVOICES_PER_PAGE, total: 0 });
  const [metrics, setMetrics] = useState({ invoices: 0, sales: 0, received: 0, credit: 0 });
  const [loading, setLoading] = useState(true);
  const createBlockers = options ? salesCreateBlockers(options) : [];
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const loadInvoices = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const query = new URLSearchParams({
        page: String(currentPage),
        per_page: String(INVOICES_PER_PAGE),
      });
      if (debouncedSearch.trim()) query.set('search', debouncedSearch.trim());
      if (statusFilter !== 'all') query.set('payment_status', statusFilter);
      if (dateFrom) query.set('date_from', dateFrom);
      if (dateTo) query.set('date_to', dateTo);

      const response = await api.get<SalesInvoice[]>(withBranches(`/v1/sales-invoices?${query.toString()}`));
      setInvoices(response.data ?? []);
      setPagination(response.meta ?? {
        current_page: currentPage,
        last_page: 1,
        per_page: INVOICES_PER_PAGE,
        total: response.data?.length ?? 0,
      });
      setMetrics({
        invoices: response.summary?.invoices ?? 0,
        sales: response.summary?.sales ?? 0,
        received: response.summary?.received ?? 0,
        credit: response.summary?.credit ?? 0,
      });
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to load sales invoices.'),
      });
    } finally {
      setLoading(false);
    }
  }, [canRead, currentPage, dateFrom, dateTo, debouncedSearch, statusFilter, withBranches]);

  const loadOptions = useCallback(async () => {
    if (!canRead) return;
    try {
      setOptions(await salesFormOptions.load());
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to load sales data.'),
      });
    }
  }, [canRead]);

  useEffect(() => {
    const timer = window.setTimeout(loadOptions, 0);
    return () => window.clearTimeout(timer);
  }, [loadOptions]);

  useEffect(() => {
    const timer = window.setTimeout(loadInvoices, 0);
    return () => window.clearTimeout(timer);
  }, [loadInvoices, reloadKey]);

  // Back from the invoice form: show what was saved.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const result = salesFormResult.take();
      if (result) setNotice({ type: 'success', message: result.text });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Wait for typing to pause before searching on the server.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setCurrentPage(1);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [search]);

  const reloadInvoices = (page = currentPage) => {
    setCurrentPage(page);
    setReloadKey((key) => key + 1);
  };

  const firstShown = pagination.total === 0 ? 0 : (pagination.current_page - 1) * pagination.per_page + 1;
  const lastShown = Math.min(pagination.current_page * pagination.per_page, pagination.total);

  if (!canRead) {
    return <OperationNotice type="error" popup={false}>You do not have permission to view sales invoices.</OperationNotice>;
  }

  const openPrint = (invoiceId: number) => {
    if (typeof window === 'undefined') return;
    window.open(`/dashboard/sales/${invoiceId}/print`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Sales"
        title="Sales Invoices"
        description="Create cash or credit invoices from live store stock, choose the batch pricing basis, track funding accounts, and open the printable bill immediately."
        icon={ReceiptText}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
          {canCreate ? (
            createBlockers.length > 0 ? (
              <button
                type="button"
                disabled
                title={createBlockers.map((blocker) => blocker.text).join(' ')}
                className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl bg-slate-300 px-4 py-2.5 text-sm font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                New Sales Invoice
              </button>
            ) : (
              <Link
                href="/dashboard/sales/new"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700"
              >
                <Plus className="h-4 w-4" />
                New Sales Invoice
              </Link>
            )
          ) : null}
          </div>
        }
      />

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      {canCreate && createBlockers.length > 0 && (
        <OperationNotice type="error" popup={false}>
          <SalesBlockers blockers={createBlockers} branch={workingBranch} />
        </OperationNotice>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Invoices" value={metrics.invoices.toLocaleString()} tone="indigo" />
        <OperationMetric label="Net Sales" value={formatCurrency(metrics.sales)} />
        <OperationMetric label="Collected" value={formatCurrency(metrics.received)} tone="emerald" />
        <OperationMetric label="Credit Outstanding" value={formatCurrency(metrics.credit)} tone="amber" />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search invoice, customer, or NIC"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-300 focus:bg-white focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              From
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(event) => { setDateFrom(event.target.value); setCurrentPage(1); }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              To
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(event) => { setDateTo(event.target.value); setCurrentPage(1); }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700"
              />
            </label>
            <select
              value={statusFilter}
              onChange={(event) => { setStatusFilter(event.target.value); setCurrentPage(1); }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            >
              <option value="all">All payment statuses</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
            </select>
            {(search || dateFrom || dateTo || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => { setSearch(''); setDateFrom(''); setDateTo(''); setStatusFilter('all'); setCurrentPage(1); }}
                className="rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-500 transition hover:text-indigo-600"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => { reloadInvoices(); loadOptions(); }}
              className="rounded-xl border border-slate-200 p-2.5 text-slate-500 transition hover:text-indigo-600"
            >
              <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1160px] text-left text-sm">
            <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Invoice</th>
                <th className="px-5 py-3.5">Customer</th>
                <th className="px-5 py-3.5">Store / Salesperson</th>
                <th className="px-5 py-3.5 text-right">Units</th>
                <th className="px-5 py-3.5 text-right">Net</th>
                <th className="px-5 py-3.5 text-right">Credit</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={8} label="Loading sales invoices..." />
              ) : invoices.length === 0 ? (
                <tr><td colSpan={8} className="px-5 py-14 text-center text-slate-400">No sales invoices found.</td></tr>
              ) : invoices.map((invoice) => (
                <tr key={invoice.id} onClick={() => setDetailRecord(invoice)} className="cursor-pointer hover:bg-slate-50/80">
                  <td className="px-5 py-4">
                    <button type="button" aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); setDetailRecord(invoice); }} className="font-mono text-xs font-bold text-indigo-700 underline-offset-2 hover:underline">{invoice.Invoice_no}</button>
                    <BranchBadge code={invoice.BC} />
                    <div className="mt-1 text-xs text-slate-500">{displayDate(invoice.Invoice_date)}</div>
                    {(invoice.edit_count ?? 0) > 0 && (
                      <div
                        className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700"
                        title={invoice.last_edited_by ? `Last edited by ${invoice.last_edited_by}` : undefined}
                      >
                        <PencilLine className="h-3 w-3" />
                        Edited{(invoice.edit_count ?? 0) > 1 ? ` ×${invoice.edit_count}` : ''}
                      </div>
                    )}
                    {invoice.reference_no && <div className="mt-1 text-xs text-slate-400">Ref: {invoice.reference_no}</div>}
                  </td>
                  <td className="px-5 py-4">
                    <div className="font-semibold text-slate-900">{invoice.Customer_Name || invoice.customer_code}</div>
                    <div className="mt-1 text-xs text-slate-400">{invoice.Customer_NIC}</div>
                  </td>
                  <td className="px-5 py-4">
                    <div className="font-semibold text-slate-700">{invoice.store?.name ?? `Store ${invoice.store_id}`}</div>
                    <div className="mt-1 text-xs text-slate-400">{invoice.salesman?.name || 'No salesperson'}</div>
                  </td>
                  <td className="px-5 py-4 text-right font-bold text-slate-900">
                    {invoice.details.reduce((sum, line) => sum + line.QTY, 0)}
                  </td>
                  <td className="px-5 py-4 text-right font-bold text-slate-900">{formatCurrency(numeric(invoice.Net_Amount))}</td>
                  <td className="px-5 py-4 text-right font-semibold text-amber-700">{formatCurrency(numeric(invoice.Credite))}</td>
                  <td className="px-5 py-4"><StatusPill status={invoice.payment_status} /></td>
                  <td onClick={(event) => event.stopPropagation()} className="whitespace-nowrap px-5 py-4 text-right">
                    {canEditInvoice && invoice.status === 'posted' && (!invoice.BC || invoice.BC === workingBranch) && (
                      <Link
                        href={`/dashboard/sales/${invoice.id}/edit`}
                        className="mr-2 inline-flex items-center gap-2 rounded-lg border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-50"
                      >
                        <PencilLine className="h-3.5 w-3.5" />
                        Edit
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => openPrint(invoice.id)}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() => window.open(`/dashboard/sales/${invoice.id}/delivery-order`, '_blank', 'noopener,noreferrer')}
                      className="ml-2 inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Delivery Order
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs font-medium text-slate-500">
            Showing {firstShown}-{lastShown} of {pagination.total.toLocaleString()} invoices · Page {pagination.current_page} of {pagination.last_page}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              disabled={loading || pagination.current_page <= 1}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.min(pagination.last_page, page + 1))}
              disabled={loading || pagination.current_page >= pagination.last_page}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </section>

      {detailRecord && <InvoiceDetails invoice={detailRecord} onClose={() => setDetailRecord(null)} />}

    </div>
  );
}
