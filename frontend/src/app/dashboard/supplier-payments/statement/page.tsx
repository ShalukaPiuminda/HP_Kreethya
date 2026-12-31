'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  LoaderCircle,
  Printer,
  Search,
} from 'lucide-react';
import {
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency } from '@/lib/inventory';
import {
  displayDate,
  numeric,
  SupplierOption,
  SupplierPaymentRevision,
  SupplierPaymentStatement,
  SupplierPaymentStatementRow,
} from '@/lib/purchases';
import { SearchSelect } from '@/components/search-select';

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

function displayDateTime(value: string | null | undefined): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-LK', {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

export default function SupplierPaymentStatementPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('purchases', 'can_read');

  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [supplierCode, setSupplierCode] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [includeCancelled, setIncludeCancelled] = useState(true);
  const [statement, setStatement] = useState<SupplierPaymentStatement | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canRead) return;
    api.getAll<SupplierOption>('/v1/suppliers')
      .then((response) => setSuppliers(response.data ?? []))
      .catch((err) => setError(getApiErrorMessage(err, 'Unable to load suppliers.')));
  }, [canRead]);

  const loadStatement = useCallback(async () => {
    if (!supplierCode) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        supplier_code: supplierCode,
        include_cancelled: includeCancelled ? '1' : '0',
      });
      if (dateFrom) params.set('date_from', dateFrom);
      if (dateTo) params.set('date_to', dateTo);
      const response = await api.get<SupplierPaymentStatement>(`/v1/supplier-payments/statement?${params}`);
      setStatement(response.data ?? null);
      setExpanded(new Set());
    } catch (err) {
      setStatement(null);
      setError(getApiErrorMessage(err, 'Unable to load the supplier statement.'));
    } finally {
      setLoading(false);
    }
  }, [supplierCode, dateFrom, dateTo, includeCancelled]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadStatement(), 0);
    return () => window.clearTimeout(timer);
  }, [loadStatement]);

  const allExpanded = useMemo(
    () => statement !== null && statement.payments.length > 0 && expanded.size === statement.payments.length,
    [statement, expanded]
  );

  if (!canRead) {
    return <OperationNotice type="error" popup={false}>You do not have permission to view supplier payments.</OperationNotice>;
  }

  const toggle = (id: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (!statement) return;
    setExpanded(allExpanded ? new Set() : new Set(statement.payments.map((payment) => payment.id)));
  };

  const printStatement = () => {
    if (!statement) return;
    setExpanded(new Set(statement.payments.map((payment) => payment.id)));
    window.setTimeout(() => window.print(), 150);
  };

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <OperationHeader
          eyebrow="Accounts Payable"
          title="Supplier Payment Statement"
          description="Every payment made to a supplier with the invoices it covered, the payment methods, each cheque and its status, and the full edit and cancel history."
          icon={FileText}
          actions={
            <div className="flex flex-wrap gap-2">
              <Link
                href="/dashboard/supplier-payments"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Supplier Payments
              </Link>
              <button
                type="button"
                onClick={printStatement}
                disabled={!statement}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
              >
                <Printer className="h-4 w-4" />
                Print
              </button>
            </div>
          }
        />
      </div>

      <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_auto] print:hidden">
        <OperationField label="Supplier" required>
          <SearchSelect
            value={supplierCode}
            onChange={setSupplierCode}
            options={suppliers.map((supplier) => ({ value: supplier.Code, label: `${supplier.Code} - ${supplier.name}` }))}
            placeholder="Select supplier"
            searchPlaceholder="Search suppliers..."
            className={inputClass}
          />
        </OperationField>
        <OperationField label="From">
          <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} className={inputClass} />
        </OperationField>
        <OperationField label="To">
          <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} className={inputClass} />
        </OperationField>
        <label className="flex items-center gap-2 self-end pb-3 text-sm font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={includeCancelled}
            onChange={(event) => setIncludeCancelled(event.target.checked)}
          />
          Show cancelled
        </label>
      </section>

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      {!supplierCode ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center text-sm text-slate-400">
          <Search className="mx-auto mb-2 h-6 w-6" />
          Select a supplier to see their payment history.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
          <LoaderCircle className="h-5 w-5 animate-spin text-indigo-600" />
          Loading statement...
        </div>
      ) : statement && (
        <>
          <div className="hidden print:block">
            <h1 className="text-xl font-bold">Supplier Payment Statement</h1>
            <p className="text-sm">
              {statement.supplier.Code} - {statement.supplier.name}
              {' · '}
              {statement.date_from ? displayDate(statement.date_from) : 'Beginning'} to {statement.date_to ? displayDate(statement.date_to) : 'Today'}
            </p>
          </div>

          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <OperationMetric
              label="Total Paid"
              value={formatCurrency(statement.summary.total_paid)}
              tone="emerald"
              help={`${statement.summary.payment_count} payments${statement.summary.cancelled_count ? ` · ${statement.summary.cancelled_count} cancelled` : ''}`}
            />
            <OperationMetric
              label="Cash / Card / Transfer"
              value={formatCurrency(statement.summary.cash + statement.summary.card + statement.summary.bank_transfer)}
              tone="indigo"
              help={`Cash ${formatCurrency(statement.summary.cash)} · Card ${formatCurrency(statement.summary.card)} · Transfer ${formatCurrency(statement.summary.bank_transfer)}`}
            />
            <OperationMetric
              label="Cheques"
              value={formatCurrency(statement.summary.cheque)}
              tone="amber"
              help={`${formatCurrency(statement.summary.pending_cheques)} still pending`}
            />
            <OperationMetric
              label="Current Outstanding"
              value={formatCurrency(statement.summary.current_outstanding)}
              tone="rose"
              help={`Total purchases ${formatCurrency(statement.summary.total_purchases)}`}
            />
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 print:hidden">
              <h2 className="text-sm font-bold text-slate-900">
                Payments ({statement.payments.length})
              </h2>
              {statement.payments.length > 0 && (
                <button type="button" onClick={toggleAll} className="text-xs font-semibold text-indigo-600 hover:underline">
                  {allExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-sm">
                <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-10 px-3 py-3 print:hidden" />
                    <th className="px-4 py-3">Payment</th>
                    <th className="px-4 py-3">Invoices</th>
                    <th className="px-4 py-3 text-right">Cash</th>
                    <th className="px-4 py-3 text-right">Card</th>
                    <th className="px-4 py-3 text-right">Transfer</th>
                    <th className="px-4 py-3 text-right">Cheques</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Running Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {statement.payments.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-5 py-14 text-center text-slate-400">
                        No payments for this supplier in the selected period.
                      </td>
                    </tr>
                  ) : statement.payments.map((payment) => (
                    <PaymentRows
                      key={payment.id}
                      payment={payment}
                      open={expanded.has(payment.id)}
                      onToggle={() => toggle(payment.id)}
                    />
                  ))}
                </tbody>
                {statement.payments.length > 0 && (
                  <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                    <tr>
                      <td className="print:hidden" />
                      <td colSpan={2} className="px-4 py-3">Total (posted only)</td>
                      <td className="px-4 py-3 text-right">{formatCurrency(statement.summary.cash)}</td>
                      <td className="px-4 py-3 text-right">{formatCurrency(statement.summary.card)}</td>
                      <td className="px-4 py-3 text-right">{formatCurrency(statement.summary.bank_transfer)}</td>
                      <td className="px-4 py-3 text-right">{formatCurrency(statement.summary.cheque)}</td>
                      <td className="px-4 py-3 text-right">{formatCurrency(statement.summary.total_paid)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function PaymentRows({
  payment,
  open,
  onToggle,
}: {
  payment: SupplierPaymentStatementRow;
  open: boolean;
  onToggle: () => void;
}) {
  const cancelled = payment.status === 'cancelled';
  const cheques = payment.cheques ?? [];
  const amountClass = cancelled ? 'text-slate-400 line-through' : '';

  return (
    <Fragment>
      <tr className={`cursor-pointer transition hover:bg-slate-50/80 ${cancelled ? 'bg-rose-50/30' : ''}`} onClick={onToggle}>
        <td className="px-3 py-3 text-slate-400 print:hidden">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </td>
        <td className="px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold text-indigo-700">{payment.Payment_no}</span>
            <StatusPill status={payment.status ?? 'posted'} />
            {(payment.edit_count ?? 0) > 0 && !cancelled && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                Edited {payment.edit_count}×
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">{displayDate(payment.Payment_date)}</div>
        </td>
        <td className="px-4 py-3 text-xs text-slate-600">
          {payment.allocations.map((allocation) => allocation.purchase_invoice_no).join(', ') || '-'}
        </td>
        <td className={`px-4 py-3 text-right ${amountClass}`}>{formatCurrency(numeric(payment.cash_payment))}</td>
        <td className={`px-4 py-3 text-right ${amountClass}`}>{formatCurrency(numeric(payment.card_payment))}</td>
        <td className={`px-4 py-3 text-right ${amountClass}`}>{formatCurrency(numeric(payment.bank_transfer))}</td>
        <td className={`px-4 py-3 text-right ${amountClass}`}>
          {formatCurrency(numeric(payment.cheque_payment))}
          {cheques.length > 0 && <div className="text-[11px] text-slate-400">{cheques.filter((c) => c.status !== 'cancelled').length || cheques.length} chq</div>}
        </td>
        <td className={`px-4 py-3 text-right font-bold ${cancelled ? 'text-slate-400 line-through' : 'text-slate-950'}`}>
          {formatCurrency(numeric(payment.Payment_Amount))}
        </td>
        <td className="px-4 py-3 text-right font-semibold text-slate-700">{formatCurrency(payment.running_total)}</td>
      </tr>
      {open && (
        <tr className="bg-slate-50/60">
          <td colSpan={9} className="px-4 py-4 sm:px-8">
            <div className="grid gap-4 lg:grid-cols-2">
              <DetailCard title="Invoices Paid">
                <table className="w-full text-xs">
                  <thead className="text-left text-slate-400">
                    <tr>
                      <th className="py-1">Invoice</th>
                      <th className="py-1">Date</th>
                      <th className="py-1">Reference</th>
                      <th className="py-1 text-right">Invoice Net</th>
                      <th className="py-1 text-right">Paid Here</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payment.allocations.map((allocation) => (
                      <tr key={allocation.id}>
                        <td className="py-1.5 font-mono font-semibold text-indigo-700">{allocation.purchase_invoice_no}</td>
                        <td className="py-1.5">{displayDate(allocation.purchase?.Invoice_date)}</td>
                        <td className="py-1.5">{allocation.purchase?.Ref_no || '-'}</td>
                        <td className="py-1.5 text-right">{formatCurrency(numeric(allocation.purchase?.Net_Amount))}</td>
                        <td className="py-1.5 text-right font-semibold">{formatCurrency(numeric(allocation.amount_allocated))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DetailCard>

              <DetailCard title="Payment Details">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  <dt className="text-slate-500">Cash</dt><dd className="text-right font-semibold">{formatCurrency(numeric(payment.cash_payment))}</dd>
                  <dt className="text-slate-500">Card</dt><dd className="text-right font-semibold">{formatCurrency(numeric(payment.card_payment))}</dd>
                  <dt className="text-slate-500">Bank Transfer</dt><dd className="text-right font-semibold">{formatCurrency(numeric(payment.bank_transfer))}</dd>
                  <dt className="text-slate-500">Cheques</dt><dd className="text-right font-semibold">{formatCurrency(numeric(payment.cheque_payment))}</dd>
                  <dt className="text-slate-500">Bank Account</dt>
                  <dd className="text-right">{payment.bank_account ? `${payment.bank_account.bank_name} (${payment.bank_account.account_no})` : '-'}</dd>
                  <dt className="text-slate-500">Note</dt><dd className="text-right">{payment.Payment_note || '-'}</dd>
                  <dt className="text-slate-500">Entered By</dt><dd className="text-right">{payment.UID || '-'}</dd>
                  {cancelled && (
                    <>
                      <dt className="text-rose-600">Cancelled</dt>
                      <dd className="text-right text-rose-700">
                        {displayDateTime(payment.cancelled_at)} by {payment.cancelled_by || '-'}
                        <div className="font-semibold">{payment.cancel_reason}</div>
                      </dd>
                    </>
                  )}
                </dl>
              </DetailCard>

              {cheques.length > 0 && (
                <DetailCard title="Cheques" className="lg:col-span-2">
                  <table className="w-full text-xs">
                    <thead className="text-left text-slate-400">
                      <tr>
                        <th className="py-1">Cheque No</th>
                        <th className="py-1">Bank</th>
                        <th className="py-1">Branch</th>
                        <th className="py-1">Account</th>
                        <th className="py-1">Release Date</th>
                        <th className="py-1">Status</th>
                        <th className="py-1 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cheques.map((cheque) => (
                        <tr key={cheque.id} className={cheque.status === 'cancelled' ? 'text-slate-400' : undefined}>
                          <td className="py-1.5 font-mono font-semibold">{cheque.cheques_no}</td>
                          <td className="py-1.5">{cheque.bank}</td>
                          <td className="py-1.5">{cheque.source_branch?.branch_name ?? cheque.branch_code ?? '-'}</td>
                          <td className="py-1.5">{cheque.acc_no}</td>
                          <td className="py-1.5">{displayDate(cheque.release_date)}</td>
                          <td className="py-1.5"><StatusPill status={cheque.status} /></td>
                          <td className="py-1.5 text-right font-semibold">{formatCurrency(numeric(cheque.amount))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DetailCard>
              )}

              {(payment.revisions ?? []).length > 0 && (
                <DetailCard title="History" className="lg:col-span-2">
                  <ol className="space-y-2">
                    {(payment.revisions ?? []).map((revision) => (
                      <RevisionItem key={revision.id} revision={revision} />
                    ))}
                  </ol>
                </DetailCard>
              )}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function RevisionItem({ revision }: { revision: SupplierPaymentRevision }) {
  const snapshot = revision.snapshot;
  const tone = revision.action === 'cancelled'
    ? 'bg-rose-500'
    : revision.action === 'edited' ? 'bg-amber-500' : 'bg-emerald-500';

  return (
    <li className="flex gap-3 text-xs">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone}`} />
      <div className="min-w-0">
        <div className="font-semibold capitalize text-slate-800">
          {revision.action}
          <span className="ml-2 font-normal text-slate-500">
            {displayDateTime(revision.created_at)} · {revision.UID || '-'}
          </span>
        </div>
        {revision.reason && <div className="text-slate-600">Reason: {revision.reason}</div>}
        {snapshot && revision.action !== 'cancelled' && (
          <div className="text-slate-500">
            {displayDate(snapshot.payment_date)} · Total {formatCurrency(snapshot.amount ?? 0)}
            {' '}(Cash {formatCurrency(snapshot.cash ?? 0)}, Card {formatCurrency(snapshot.card ?? 0)}, Transfer {formatCurrency(snapshot.bank_transfer ?? 0)}, Cheques {formatCurrency(snapshot.cheque ?? 0)})
            {snapshot.allocations && snapshot.allocations.length > 0 && (
              <> · {snapshot.allocations.map((allocation) => `${allocation.invoice_no}: ${formatCurrency(allocation.amount)}`).join(', ')}</>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function DetailCard({
  title,
  children,
  className = '',
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-3 ${className}`}>
      <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h4>
      {children}
    </div>
  );
}
