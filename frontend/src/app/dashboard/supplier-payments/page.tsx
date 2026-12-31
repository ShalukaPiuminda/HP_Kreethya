'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Ban,
  FileText,
  HandCoins,
  LoaderCircle,
  Pencil,
  Plus,
  Printer,
  RefreshCcw,
  Search,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import {
  LoadingTableRow,
  OperationActions,
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { chequePrintHref } from '@/lib/cheques';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency } from '@/lib/inventory';
import {
  dateInputValue,
  displayDate,
  numeric,
  OutstandingInvoice,
  SupplierOption,
  SupplierOutstanding,
  SupplierPayment,
  SupplierPaymentCorrectionCheck,
  round2,
} from '@/lib/purchases';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import type { ChequeBank, PaymentBankAccount, PaymentOptions } from '@/lib/payment-options';
import { SearchSelect } from '@/components/search-select';

const CORRECTIONS_MODULE = 'supplier-payment-corrections';

interface ChequeLine {
  key: string;
  bank_id: string;
  bank_branch_id: string;
  cheque_no: string;
  account_no: string;
  date: string;
  amount: string;
}

interface PaymentForm {
  payment_date: string;
  supplier_code: string;
  payment_note: string;
  amount_to_pay: string;
  cash_payment: string;
  /** Cash follows "whatever the other methods don't cover" until the user types a cash amount. */
  cash_auto: boolean;
  card_payment: string;
  bank_transfer: string;
  bank_detail_id: string;
  cheques: ChequeLine[];
  allocations: Record<string, string>;
  reason: string;
  override_closed_day: boolean;
}

let chequeKey = 0;
function blankCheque(amount = ''): ChequeLine {
  chequeKey += 1;
  return {
    key: `chq-${chequeKey}`,
    bank_id: '',
    bank_branch_id: '',
    cheque_no: '',
    account_no: '',
    date: '',
    amount,
  };
}

function blankPaymentForm(): PaymentForm {
  return {
    payment_date: dateInputValue(),
    supplier_code: '',
    payment_note: '',
    amount_to_pay: '',
    cash_payment: '0',
    cash_auto: true,
    card_payment: '0',
    bank_transfer: '0',
    bank_detail_id: '',
    cheques: [],
    allocations: {},
    reason: '',
    override_closed_day: false,
  };
}


function sumAllocations(allocations: Record<string, string>): number {
  return round2(Object.values(allocations).reduce((sum, amount) => sum + numeric(amount), 0));
}

function sumCheques(cheques: ChequeLine[]): number {
  return round2(cheques.reduce((sum, cheque) => sum + numeric(cheque.amount), 0));
}

/** Spread an amount over the invoices oldest first, filling each up to its outstanding. */
function distribute(amount: number, invoices: OutstandingInvoice[]): Record<string, string> {
  let remaining = round2(Math.max(0, amount));
  const allocations: Record<string, string> = {};
  for (const invoice of invoices) {
    if (remaining <= 0) break;
    const take = round2(Math.min(remaining, invoice.outstanding));
    if (take > 0) {
      allocations[invoice.invoice_no] = String(take);
      remaining = round2(remaining - take);
    }
  }
  return allocations;
}

/** Keep cash in step with the allocation total while it is on auto. */
function withAutoCash(form: PaymentForm): PaymentForm {
  if (!form.cash_auto) return form;
  const nonCash = numeric(form.card_payment) + numeric(form.bank_transfer) + sumCheques(form.cheques);
  return {
    ...form,
    cash_payment: String(round2(Math.max(0, sumAllocations(form.allocations) - nonCash))),
  };
}

export default function SupplierPaymentsPage() {
  const { hasPermission, isSuperAdmin } = useAuth();
  const canRead = hasPermission('purchases', 'can_read');
  const canCreate = hasPermission('purchases', 'can_create');
  const canEdit = hasPermission(CORRECTIONS_MODULE, 'can_update');
  const canCancel = hasPermission(CORRECTIONS_MODULE, 'can_delete');

  const [payments, setPayments] = useState<SupplierPayment[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [chequeBanks, setChequeBanks] = useState<ChequeBank[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PaymentBankAccount[]>([]);
  const [outstanding, setOutstanding] = useState<SupplierOutstanding | null>(null);
  const [form, setForm] = useState<PaymentForm>(blankPaymentForm);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<SupplierPayment | null>(null);
  const [check, setCheck] = useState<SupplierPaymentCorrectionCheck | null>(null);
  const [cancelling, setCancelling] = useState<SupplierPayment | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOverride, setCancelOverride] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'posted' | 'cancelled'>('all');
  const [loading, setLoading] = useState(true);
  const [loadingOutstanding, setLoadingOutstanding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [paymentResponse, supplierResponse, paymentOptionResponse] = await Promise.all([
        api.getAll<SupplierPayment>('/v1/supplier-payments'),
        api.getAll<SupplierOption>('/v1/suppliers'),
        api.get<PaymentOptions>('/v1/payment-options'),
      ]);
      setPayments(paymentResponse.data ?? []);
      setSuppliers(supplierResponse.data ?? []);
      setChequeBanks(paymentOptionResponse.data?.cheque_banks ?? []);
      setBankAccounts(paymentOptionResponse.data?.bank_accounts ?? []);
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to load supplier payments.'),
      });
    } finally {
      setLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    const timer = window.setTimeout(loadData, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  /** Outstanding invoices; when editing, this payment's own allocations are added back. */
  const loadOutstanding = useCallback(async (supplierCode: string, payment: SupplierPayment | null = null) => {
    if (!supplierCode) {
      setOutstanding(null);
      return null;
    }

    setLoadingOutstanding(true);
    try {
      const response = await api.get<SupplierOutstanding>(
        `/v1/supplier-payments/outstanding?supplier_code=${encodeURIComponent(supplierCode)}`
      );
      let data = response.data ?? null;
      if (data && payment) {
        const invoices = data.invoices.map((invoice) => ({ ...invoice }));
        for (const allocation of payment.allocations) {
          const amount = numeric(allocation.amount_allocated);
          const existing = invoices.find((invoice) => invoice.invoice_no === allocation.purchase_invoice_no);
          if (existing) {
            existing.outstanding = round2(existing.outstanding + amount);
          } else {
            invoices.push({
              invoice_no: allocation.purchase_invoice_no,
              invoice_date: allocation.purchase?.Invoice_date ?? '',
              reference_no: allocation.purchase?.Ref_no ?? null,
              net_amount: numeric(allocation.purchase?.Net_Amount),
              paid_amount: round2(numeric(allocation.purchase?.paid_amount) - amount),
              outstanding: amount,
              payment_status: 'partial',
            });
          }
        }
        invoices.sort((a, b) => (a.invoice_date || '').localeCompare(b.invoice_date || '') || a.invoice_no.localeCompare(b.invoice_no));
        data = {
          ...data,
          invoices,
          total_outstanding: round2(invoices.reduce((sum, invoice) => sum + invoice.outstanding, 0)),
        };
      }
      setOutstanding(data);
      return data;
    } catch (error) {
      setOutstanding(null);
      setFormError(getApiErrorMessage(error, 'Unable to load supplier outstanding invoices.'));
      return null;
    } finally {
      setLoadingOutstanding(false);
    }
  }, []);

  const filteredPayments = useMemo(() => {
    const term = search.trim().toLowerCase();
    return payments.filter((payment) => {
      const status = payment.status ?? 'posted';
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (!term) return true;
      return payment.Payment_no.toLowerCase().includes(term)
        || payment.Supplier_Code.toLowerCase().includes(term)
        || (payment.Supplier_Name ?? '').toLowerCase().includes(term)
        || (payment.cheques ?? []).some((cheque) => cheque.cheques_no.toLowerCase().includes(term));
    });
  }, [payments, search, statusFilter]);

  const metrics = useMemo(() => {
    const posted = payments.filter((payment) => (payment.status ?? 'posted') === 'posted');
    return {
      payments: posted.length,
      cancelled: payments.length - posted.length,
      total: posted.reduce((sum, payment) => sum + numeric(payment.Payment_Amount), 0),
      cash: posted.reduce((sum, payment) => sum + numeric(payment.cash_payment), 0),
      nonCash: posted.reduce(
        (sum, payment) =>
          sum
          + numeric(payment.card_payment)
          + numeric(payment.cheque_payment)
          + numeric(payment.bank_transfer),
        0
      ),
    };
  }, [payments]);

  const allocationTotal = useMemo(() => sumAllocations(form.allocations), [form.allocations]);
  const chequeTotal = useMemo(() => sumCheques(form.cheques), [form.cheques]);
  const methodTotal = round2(
    numeric(form.cash_payment)
    + numeric(form.card_payment)
    + chequeTotal
    + numeric(form.bank_transfer)
  );
  const needsBankAccount =
    numeric(form.card_payment) > 0 || numeric(form.bank_transfer) > 0;
  const totalsMatch = Math.abs(allocationTotal - methodTotal) < 0.01;
  const chequesComplete = form.cheques.every(
    (cheque) => cheque.bank_id && cheque.bank_branch_id && cheque.cheque_no.trim()
      && cheque.date && numeric(cheque.amount) > 0
  );
  const overpaid = outstanding !== null && numeric(form.amount_to_pay) > outstanding.total_outstanding + 0.009;
  const blocked = editing !== null && check !== null && !check.can_edit;
  const needsOverride = editing !== null && check?.day_closed === true;

  if (!canRead) {
    return (
      <OperationNotice type="error" popup={false}>
        You do not have permission to view supplier payments.
      </OperationNotice>
    );
  }

  const update = (patch: Partial<PaymentForm>) => {
    setForm((current) => withAutoCash({ ...current, ...patch }));
  };

  const openCreate = () => {
    setForm(blankPaymentForm());
    setEditing(null);
    setCheck(null);
    setNotice(null);
    setFormError(null);
    setOutstanding(null);
    setShowForm(true);
  };

  const openEdit = async (payment: SupplierPayment) => {
    setNotice(null);
    setFormError(null);
    setEditing(payment);
    setCheck(null);
    setOutstanding(null);

    const allocations = Object.fromEntries(
      payment.allocations.map((allocation) => [
        allocation.purchase_invoice_no,
        String(numeric(allocation.amount_allocated)),
      ])
    );
    const cheques = (payment.cheques ?? [])
      .filter((cheque) => cheque.status === 'pending')
      .map((cheque) => ({
        ...blankCheque(String(numeric(cheque.amount))),
        bank_id: cheque.source_bank_detail_id ? String(cheque.source_bank_detail_id) : '',
        bank_branch_id: cheque.source_bank_branch_id ? String(cheque.source_bank_branch_id) : '',
        cheque_no: cheque.cheques_no,
        account_no: cheque.acc_no,
        date: cheque.release_date?.slice(0, 10) ?? '',
      }));

    setForm({
      ...blankPaymentForm(),
      payment_date: payment.Payment_date.slice(0, 10),
      supplier_code: payment.Supplier_Code,
      payment_note: payment.Payment_note ?? '',
      amount_to_pay: String(numeric(payment.Payment_Amount)),
      cash_payment: String(numeric(payment.cash_payment)),
      cash_auto: false,
      card_payment: String(numeric(payment.card_payment)),
      bank_transfer: String(numeric(payment.bank_transfer)),
      bank_detail_id: payment.bank_detail_id ? String(payment.bank_detail_id) : '',
      cheques,
      allocations,
    });
    setShowForm(true);

    try {
      const [checkResponse] = await Promise.all([
        api.get<SupplierPaymentCorrectionCheck>(`/v1/supplier-payments/${payment.id}/correction-check`),
        loadOutstanding(payment.Supplier_Code, payment),
      ]);
      setCheck(checkResponse.data ?? null);
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Unable to check whether this payment can be edited.'));
    }
  };

  const closeForm = () => {
    if (saving) return;
    setShowForm(false);
    setEditing(null);
    setCheck(null);
  };

  const changeSupplier = (supplierCode: string) => {
    setForm({
      ...blankPaymentForm(),
      supplier_code: supplierCode,
      payment_date: form.payment_date,
    });
    setFormError(null);
    void loadOutstanding(supplierCode);
  };

  const changeAmountToPay = (value: string) => {
    const allocations = outstanding ? distribute(numeric(value), outstanding.invoices) : {};
    update({ amount_to_pay: value, allocations });
  };

  const updateAllocation = (invoiceNo: string, value: string) => {
    const allocations = { ...form.allocations, [invoiceNo]: value };
    update({ allocations, amount_to_pay: String(sumAllocations(allocations)) });
  };

  const allocateAll = () => {
    if (!outstanding) return;
    update({
      amount_to_pay: String(outstanding.total_outstanding),
      allocations: distribute(outstanding.total_outstanding, outstanding.invoices),
    });
  };

  const updateCheque = (key: string, patch: Partial<ChequeLine>) => {
    update({
      cheques: form.cheques.map((cheque) => (cheque.key === key ? { ...cheque, ...patch } : cheque)),
    });
  };

  const addCheque = () => {
    const remaining = round2(
      allocationTotal - numeric(form.card_payment) - numeric(form.bank_transfer) - chequeTotal
        - (form.cash_auto ? 0 : numeric(form.cash_payment))
    );
    update({ cheques: [...form.cheques, blankCheque(remaining > 0 ? String(remaining) : '')] });
  };

  const removeCheque = (key: string) => {
    update({ cheques: form.cheques.filter((cheque) => cheque.key !== key) });
  };

  const submitPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError(null);

    try {
      const allocations = Object.entries(form.allocations)
        .filter(([, amount]) => numeric(amount) > 0)
        .map(([purchaseInvoiceNo, amount]) => ({
          purchase_invoice_no: purchaseInvoiceNo,
          amount: numeric(amount),
        }));

      const body: Record<string, unknown> = {
        payment_date: form.payment_date,
        supplier_code: form.supplier_code,
        payment_note: form.payment_note || null,
        payment_amount: allocationTotal,
        cash_payment: numeric(form.cash_payment),
        card_payment: numeric(form.card_payment),
        cheque_payment: chequeTotal,
        bank_transfer: numeric(form.bank_transfer),
        bank_detail_id: needsBankAccount ? Number(form.bank_detail_id) : null,
        allocations,
        cheques: form.cheques.map((cheque) => ({
          bank_id: Number(cheque.bank_id),
          bank_branch_id: Number(cheque.bank_branch_id),
          cheque_no: cheque.cheque_no.trim(),
          account_no: cheque.account_no.trim() || null,
          release_date: cheque.date,
          amount: numeric(cheque.amount),
        })),
      };

      if (editing) {
        await api.put(`/v1/supplier-payments/${editing.id}`, {
          ...body,
          reason: form.reason.trim(),
          override_closed_day: form.override_closed_day,
        });
      } else {
        await api.post('/v1/supplier-payments', body);
      }

      const message = editing
        ? `Supplier payment ${editing.Payment_no} updated.`
        : 'Supplier payment posted and allocated successfully.';
      setShowForm(false);
      setEditing(null);
      setCheck(null);
      setOutstanding(null);
      await loadData();
      setNotice({ type: 'success', message });
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Unable to save the supplier payment.'));
    } finally {
      setSaving(false);
    }
  };

  const openCancel = async (payment: SupplierPayment) => {
    setNotice(null);
    setFormError(null);
    setCancelReason('');
    setCancelOverride(false);
    setCheck(null);
    setCancelling(payment);
    try {
      const response = await api.get<SupplierPaymentCorrectionCheck>(`/v1/supplier-payments/${payment.id}/correction-check`);
      setCheck(response.data ?? null);
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Unable to check whether this payment can be cancelled.'));
    }
  };

  const submitCancel = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!cancelling) return;
    setSaving(true);
    setFormError(null);
    try {
      await api.post(`/v1/supplier-payments/${cancelling.id}/cancel`, {
        reason: cancelReason.trim(),
        override_closed_day: cancelOverride,
      });
      const paymentNo = cancelling.Payment_no;
      setCancelling(null);
      setCheck(null);
      await loadData();
      setNotice({ type: 'success', message: `Supplier payment ${paymentNo} cancelled. Invoice balances were restored.` });
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Unable to cancel the supplier payment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Accounts Payable"
        title="Supplier Payments"
        description="Enter the amount to pay and it is spread across the oldest outstanding invoices. Pay by cash, card, bank transfer or several cheques."
        icon={HandCoins}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/dashboard/supplier-payments/statement"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
            >
              <FileText className="h-4 w-4" />
              Supplier Statement
            </Link>
            {canCreate && (
              <button
                type="button"
                onClick={openCreate}
                disabled={suppliers.length === 0}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
              >
                <Plus className="h-4 w-4" />
                New Supplier Payment
              </button>
            )}
          </div>
        }
      />

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      {suppliers.length === 0 && !loading && (
        <OperationNotice type="error" popup={false}>
          Create a supplier before recording supplier payments.
        </OperationNotice>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric
          label="Payments Posted"
          value={metrics.payments.toLocaleString()}
          tone="indigo"
          help={metrics.cancelled > 0 ? `${metrics.cancelled} cancelled (not counted)` : undefined}
        />
        <OperationMetric label="Total Settled" value={formatCurrency(metrics.total)} tone="emerald" />
        <OperationMetric label="Cash Settled" value={formatCurrency(metrics.cash)} />
        <OperationMetric label="Non-Cash Settled" value={formatCurrency(metrics.nonCash)} tone="amber" />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search payment, supplier or cheque number"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-300 focus:bg-white focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-indigo-300 focus:bg-white"
            >
              <option value="all">All statuses</option>
              <option value="posted">Posted</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="self-start rounded-xl border border-slate-200 p-2.5 text-slate-500 transition hover:bg-slate-50 hover:text-indigo-600 disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-left text-sm">
            <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Payment</th>
                <th className="px-5 py-3.5">Supplier</th>
                <th className="px-5 py-3.5">Allocations</th>
                <th className="px-5 py-3.5 text-right">Cash</th>
                <th className="px-5 py-3.5 text-right">Other Methods</th>
                <th className="px-5 py-3.5 text-right">Total</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={7} label="Loading supplier payments..." />
              ) : filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-14 text-center text-slate-400">
                    No supplier payments found.
                  </td>
                </tr>
              ) : filteredPayments.map((payment) => {
                const status = payment.status ?? 'posted';
                const isCancelled = status === 'cancelled';
                const activeCheques = (payment.cheques ?? []).filter((cheque) => cheque.status !== 'cancelled');
                const otherMethods =
                  numeric(payment.card_payment)
                  + numeric(payment.cheque_payment)
                  + numeric(payment.bank_transfer);

                return (
                  <tr key={payment.id} className={`transition hover:bg-slate-50/80 ${isCancelled ? 'opacity-60' : ''}`}>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-indigo-700">{payment.Payment_no}</span>
                        {isCancelled && <StatusPill status="cancelled" />}
                        {!isCancelled && (payment.edit_count ?? 0) > 0 && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                            Edited
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{displayDate(payment.Payment_date)}</div>
                      {isCancelled && payment.cancel_reason && (
                        <div className="mt-1 max-w-[14rem] truncate text-xs text-rose-600" title={payment.cancel_reason}>
                          {payment.cancel_reason}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-semibold text-slate-900">
                        {payment.supplier?.name ?? payment.Supplier_Name ?? payment.Supplier_Code}
                      </div>
                      <div className="mt-1 font-mono text-xs text-slate-400">{payment.Supplier_Code}</div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-semibold text-slate-800">{payment.allocations.length} invoices</div>
                      <div className="mt-1 max-w-xs truncate text-xs text-slate-400">
                        {payment.allocations.map((allocation) => allocation.purchase_invoice_no).join(', ')}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right font-semibold text-slate-700">
                      {formatCurrency(numeric(payment.cash_payment))}
                    </td>
                    <td className="px-5 py-4 text-right font-semibold text-slate-700">
                      {formatCurrency(otherMethods)}
                      {activeCheques.length > 0 && (
                        <div className="mt-1 text-xs font-normal text-slate-400">
                          {activeCheques.length} cheque{activeCheques.length > 1 ? 's' : ''}
                        </div>
                      )}
                      {!isCancelled && activeCheques.filter((cheque) => cheque.status !== 'returned').map((cheque) => (
                        <Link
                          key={cheque.id}
                          href={chequePrintHref(cheque.id)}
                          className="mt-1 ml-auto flex w-fit items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
                          title={`Print cheque ${cheque.cheques_no}`}
                        >
                          <Printer className="h-3.5 w-3.5" />
                          {cheque.cheques_no}
                        </Link>
                      ))}
                    </td>
                    <td className={`px-5 py-4 text-right text-base font-bold ${isCancelled ? 'text-slate-400 line-through' : 'text-slate-950'}`}>
                      {formatCurrency(numeric(payment.Payment_Amount))}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end gap-1.5">
                        {canEdit && !isCancelled && (
                          <button
                            type="button"
                            onClick={() => void openEdit(payment)}
                            className="rounded-lg p-2 text-slate-500 transition hover:bg-indigo-50 hover:text-indigo-600"
                            title="Edit payment"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {canCancel && !isCancelled && (
                          <button
                            type="button"
                            onClick={() => void openCancel(payment)}
                            className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
                            title="Cancel (delete) payment"
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {showForm && (
        <OperationModal
          title={editing ? `Edit Supplier Payment ${editing.Payment_no}` : 'New Supplier Payment'}
          description={editing
            ? 'The original payment is reversed and posted again with your changes under the same number.'
            : 'Type the amount to pay and it is split across the oldest invoices. Allocation and payment methods must match.'}
          onClose={closeForm}
          width="max-w-6xl"
        >
          <form onSubmit={submitPayment} className="space-y-6 p-6">
            {formError && <OperationNotice type="error">{formError}</OperationNotice>}
            {editing && check && check.blockers.length > 0 && (
              <OperationNotice type="error" popup={false}>
                This payment cannot be edited: {check.blockers.join(' ')}
              </OperationNotice>
            )}

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <OperationField label="Payment Date" required>
                <input
                  type="date"
                  value={form.payment_date}
                  onChange={(event) => setForm({ ...form, payment_date: event.target.value })}
                  className={inputClass}
                  required
                />
              </OperationField>
              <OperationField label="Supplier" required className="xl:col-span-2">
                {editing ? (
                  <div className={`${inputClass} bg-slate-50 text-slate-600`}>
                    {editing.Supplier_Code} - {editing.supplier?.name ?? editing.Supplier_Name}
                  </div>
                ) : (
                  <SearchSelect
                    value={form.supplier_code}
                    onChange={changeSupplier}
                    options={suppliers.map((supplier) => ({ value: supplier.Code, label: `${supplier.Code} - ${supplier.name}` }))}
                    placeholder="Select supplier"
                    searchPlaceholder="Search suppliers..."
                    className={inputClass}
                    required
                  />
                )}
              </OperationField>
              <OperationField label="Payment Note">
                <input
                  value={form.payment_note}
                  onChange={(event) => setForm({ ...form, payment_note: event.target.value })}
                  className={inputClass}
                  placeholder="Optional reference"
                />
              </OperationField>
            </div>

            <section className="overflow-hidden rounded-2xl border border-slate-200">
              <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Invoice Allocation</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    The amount to pay fills the oldest invoices first. You can still adjust each line.
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-700">Amount to Pay</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.amount_to_pay}
                      onChange={(event) => changeAmountToPay(event.target.value)}
                      disabled={!outstanding || outstanding.invoices.length === 0}
                      className={`${inputClass} w-48 text-right text-base font-bold`}
                      placeholder="0.00"
                    />
                  </label>
                  {outstanding && outstanding.invoices.length > 0 && (
                    <button
                      type="button"
                      onClick={allocateAll}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-slate-200 transition hover:bg-indigo-50"
                    >
                      <WandSparkles className="h-3.5 w-3.5" />
                      Pay All
                    </button>
                  )}
                </div>
              </div>

              {overpaid && outstanding && (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-800">
                  Only {formatCurrency(outstanding.total_outstanding)} is outstanding. The extra amount was not allocated.
                </div>
              )}

              {loadingOutstanding ? (
                <div className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400">
                  <LoaderCircle className="h-5 w-5 animate-spin text-indigo-600" />
                  Loading outstanding invoices...
                </div>
              ) : !form.supplier_code ? (
                <div className="py-14 text-center text-sm text-slate-400">
                  Select a supplier to load outstanding invoices.
                </div>
              ) : !outstanding || outstanding.invoices.length === 0 ? (
                <div className="py-14 text-center text-sm text-slate-400">
                  This supplier has no outstanding purchase invoices.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] text-sm">
                    <thead className="bg-white text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Invoice</th>
                        <th className="px-4 py-3">Date / Reference</th>
                        <th className="px-4 py-3 text-right">Net</th>
                        <th className="px-4 py-3 text-right">Outstanding</th>
                        <th className="px-4 py-3 text-right">Allocate</th>
                        <th className="px-4 py-3 text-right">Balance After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {outstanding.invoices.map((invoice) => {
                        const allocated = numeric(form.allocations[invoice.invoice_no]);
                        const balance = round2(invoice.outstanding - allocated);
                        return (
                          <tr key={invoice.invoice_no} className={allocated > 0 ? 'bg-indigo-50/40' : undefined}>
                            <td className="px-4 py-3 font-mono text-xs font-bold text-indigo-700">
                              {invoice.invoice_no}
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-slate-700">{displayDate(invoice.invoice_date)}</div>
                              <div className="mt-1 text-xs text-slate-400">{invoice.reference_no || 'No supplier reference'}</div>
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-slate-700">
                              {formatCurrency(invoice.net_amount)}
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-amber-700">
                              {formatCurrency(invoice.outstanding)}
                            </td>
                            <td className="px-4 py-3">
                              <input
                                type="number"
                                min="0"
                                max={invoice.outstanding}
                                step="0.01"
                                value={form.allocations[invoice.invoice_no] ?? ''}
                                onChange={(event) => updateAllocation(invoice.invoice_no, event.target.value)}
                                className={`${inputClass} ml-auto max-w-40 text-right`}
                                placeholder="0.00"
                              />
                            </td>
                            <td className={`px-4 py-3 text-right font-semibold ${balance < 0 ? 'text-rose-600' : balance === 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                              {formatCurrency(balance)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t border-slate-200 bg-slate-50">
                      <tr>
                        <td colSpan={3} className="px-4 py-4 text-right text-sm font-semibold text-slate-500">
                          Allocation Total
                        </td>
                        <td className="px-4 py-4 text-right text-xs text-slate-500">
                          Supplier total: {formatCurrency(outstanding.total_outstanding)}
                        </td>
                        <td className="px-4 py-4 text-right text-lg font-bold text-slate-950">
                          {formatCurrency(allocationTotal)}
                        </td>
                        <td className="px-4 py-4 text-right text-sm font-semibold text-slate-600">
                          {formatCurrency(round2(outstanding.total_outstanding - allocationTotal))}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>

            <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900">Payment Methods</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Cash fills automatically with whatever card, transfer and cheques do not cover. Type a cash amount to set it yourself.
                </p>
                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <OperationField label="Cash">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.cash_payment}
                      onChange={(event) => setForm({ ...form, cash_payment: event.target.value, cash_auto: false })}
                      className={inputClass}
                    />
                  </OperationField>
                  <OperationField label="Card">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.card_payment}
                      onChange={(event) => update({ card_payment: event.target.value })}
                      className={inputClass}
                    />
                  </OperationField>
                  <OperationField label="Bank Transfer">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.bank_transfer}
                      onChange={(event) => update({ bank_transfer: event.target.value })}
                      className={inputClass}
                    />
                  </OperationField>
                </div>
                {!form.cash_auto && (
                  <button
                    type="button"
                    onClick={() => update({ cash_auto: true })}
                    className="mt-2 text-xs font-semibold text-indigo-600 hover:underline"
                  >
                    Auto-fill cash again
                  </button>
                )}

                {needsBankAccount && (
                  <div className="mt-5 border-t border-slate-100 pt-5">
                    <OperationField label="Internal Bank Account" required>
                      <SearchSelect
                        value={form.bank_detail_id}
                        onChange={(value) => setForm({ ...form, bank_detail_id: value })}
                        options={bankAccounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))}
                        placeholder="Select account"
                        searchPlaceholder="Search bank accounts..."
                        className={inputClass}
                        required
                      />
                    </OperationField>
                    {bankAccounts.length === 0 && (
                      <OperationNotice type="error" popup={false}>
                        Add an internal bank account before using card or bank transfer.
                      </OperationNotice>
                    )}
                  </div>
                )}

                <div className="mt-5 border-t border-slate-100 pt-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">Cheques</h4>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {form.cheques.length === 0
                          ? 'No cheques. Add one or more if paying by cheque.'
                          : `${form.cheques.length} cheque${form.cheques.length > 1 ? 's' : ''} totalling ${formatCurrency(chequeTotal)}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addCheque}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 transition hover:bg-amber-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Cheque
                    </button>
                  </div>

                  <div className="mt-4 space-y-4">
                    {form.cheques.map((cheque, index) => (
                      <div key={cheque.key} className="rounded-2xl border border-amber-200 p-3">
                        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                          <span className="text-xs font-bold uppercase tracking-wide text-amber-800">
                            Cheque {index + 1}
                          </span>
                          <div className="flex items-end gap-2">
                            <label className="block">
                              <span className="mb-1 block text-xs font-semibold text-slate-700">Amount *</span>
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={cheque.amount}
                                onChange={(event) => updateCheque(cheque.key, { amount: event.target.value })}
                                className={`${inputClass} w-40 text-right font-semibold`}
                                required
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => removeCheque(cheque.key)}
                              className="rounded-lg p-2.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                              title="Remove cheque"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        <ChequeEntryFields
                          banks={chequeBanks}
                          dateLabel="Release Date"
                          ownAccount
                          value={{
                            bank_id: cheque.bank_id,
                            bank_branch_id: cheque.bank_branch_id,
                            cheque_no: cheque.cheque_no,
                            account_no: cheque.account_no,
                            date: cheque.date,
                          }}
                          onChange={(value) => updateCheque(cheque.key, value)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <aside className="space-y-4">
                <div className="rounded-2xl bg-slate-950 p-5 text-white shadow-sm">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Payment Check
                  </div>
                  <PaymentSummaryRow label="Allocated" value={formatCurrency(allocationTotal)} emphasis />
                  <PaymentSummaryRow label="Cash" value={formatCurrency(numeric(form.cash_payment))} />
                  <PaymentSummaryRow label="Card" value={formatCurrency(numeric(form.card_payment))} />
                  <PaymentSummaryRow label="Bank Transfer" value={formatCurrency(numeric(form.bank_transfer))} />
                  <PaymentSummaryRow label={`Cheques (${form.cheques.length})`} value={formatCurrency(chequeTotal)} />
                  <PaymentSummaryRow label="Methods Total" value={formatCurrency(methodTotal)} />
                  <div className="mt-4 border-t border-white/10 pt-4">
                    <PaymentSummaryRow
                      label="Difference"
                      value={formatCurrency(Math.abs(allocationTotal - methodTotal))}
                      emphasis
                    />
                  </div>
                  <div
                    className={`mt-4 rounded-xl px-3 py-2 text-xs font-semibold ${
                      totalsMatch && allocationTotal > 0
                        ? 'bg-emerald-500/15 text-emerald-200'
                        : 'bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {totalsMatch && allocationTotal > 0
                      ? 'Ready to post. Totals are balanced.'
                      : 'Allocation and payment methods must match.'}
                  </div>
                </div>

                {editing && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                    <OperationField label="Reason for Edit" required>
                      <textarea
                        value={form.reason}
                        onChange={(event) => setForm({ ...form, reason: event.target.value })}
                        className={`${inputClass} min-h-20`}
                        placeholder="Why is this payment being changed?"
                        required
                        minLength={3}
                      />
                    </OperationField>
                    {needsOverride && isSuperAdmin && (
                      <label className="mt-3 flex items-start gap-2 text-xs font-semibold text-amber-900">
                        <input
                          type="checkbox"
                          checked={form.override_closed_day}
                          onChange={(event) => setForm({ ...form, override_closed_day: event.target.checked })}
                          className="mt-0.5"
                        />
                        Day-end is closed for this date. Override as Super Admin.
                      </label>
                    )}
                  </div>
                )}
              </aside>
            </div>

            <OperationActions
              saving={saving}
              submitLabel={editing ? 'Save Changes' : 'Post Supplier Payment'}
              onCancel={closeForm}
              disabled={
                !form.supplier_code
                || allocationTotal <= 0
                || !totalsMatch
                || !chequesComplete
                || (needsBankAccount && !form.bank_detail_id)
                || (editing !== null && (check === null || blocked || form.reason.trim().length < 3))
                || (needsOverride && !form.override_closed_day)
              }
            />
          </form>
        </OperationModal>
      )}

      {cancelling && (
        <OperationModal
          title={`Cancel Supplier Payment ${cancelling.Payment_no}`}
          description="Invoice balances and the supplier ledger are reversed and pending cheques are cancelled. The payment stays in history marked Cancelled."
          onClose={() => !saving && setCancelling(null)}
          width="max-w-lg"
          icon={Ban}
        >
          <form onSubmit={submitCancel} className="space-y-4 p-6">
            {formError && <OperationNotice type="error">{formError}</OperationNotice>}
            {check && check.blockers.length > 0 && (
              <OperationNotice type="error" popup={false}>{check.blockers.join(' ')}</OperationNotice>
            )}
            <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              <div className="flex justify-between"><span>Supplier</span><span className="font-semibold">{cancelling.Supplier_Name ?? cancelling.Supplier_Code}</span></div>
              <div className="mt-1 flex justify-between"><span>Date</span><span className="font-semibold">{displayDate(cancelling.Payment_date)}</span></div>
              <div className="mt-1 flex justify-between"><span>Amount</span><span className="font-bold">{formatCurrency(numeric(cancelling.Payment_Amount))}</span></div>
            </div>
            <OperationField label="Reason" required>
              <textarea
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
                className={`${inputClass} min-h-24`}
                placeholder="Why is this payment being cancelled?"
                required
                minLength={3}
              />
            </OperationField>
            {check?.day_closed && isSuperAdmin && (
              <label className="flex items-start gap-2 text-xs font-semibold text-amber-900">
                <input
                  type="checkbox"
                  checked={cancelOverride}
                  onChange={(event) => setCancelOverride(event.target.checked)}
                  className="mt-0.5"
                />
                Day-end is closed for this date. Override as Super Admin.
              </label>
            )}
            <OperationActions
              saving={saving}
              submitLabel="Cancel Payment"
              onCancel={() => setCancelling(null)}
              disabled={
                check === null
                || !check.can_cancel
                || cancelReason.trim().length < 3
                || (check.day_closed && !cancelOverride)
              }
            />
          </form>
        </OperationModal>
      )}
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

function PaymentSummaryRow({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div className="mt-3 flex items-center justify-between gap-4">
      <span className={emphasis ? 'font-semibold text-white' : 'text-sm text-slate-400'}>{label}</span>
      <span className={emphasis ? 'text-lg font-bold text-white' : 'text-sm font-semibold text-slate-200'}>
        {value}
      </span>
    </div>
  );
}
