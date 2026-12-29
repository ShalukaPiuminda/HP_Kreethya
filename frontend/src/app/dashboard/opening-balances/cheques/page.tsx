'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, Plus, Trash2 } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeDate, financeMoney, financeToday } from '@/lib/finance';
import { customerLoader } from '@/lib/opening-balances';
import type { ChequeBank, ChequeEntryValue, PaymentOptions } from '@/lib/payment-options';
import { useConfirm } from '@/components/confirm-dialog';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { SearchSelect, type SearchSelectOption } from '@/components/search-select';
import { TablePagination } from '@/components/table-pagination';
import {
  LoadingTableRow,
  OperationField,
  OperationHeader,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';

type OpeningCheque = {
  id: number;
  trans_no: string;
  customer_code: string | null;
  customer_name: string | null;
  opening_reference_no: string | null;
  bank: string;
  branch_code: string;
  cheques_no: string;
  due_date: string;
  amount: string | number;
  status: string;
};

const EMPTY_CHEQUE: ChequeEntryValue = { bank_id: '', bank_branch_id: '', cheque_no: '', account_no: '', date: '' };

export default function OpeningChequesPage() {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('opening-balances', 'can_read');
  const canCreate = hasPermission('opening-balances', 'can_create');
  const canDelete = hasPermission('opening-balances', 'can_delete');

  const [rows, setRows] = useState<OpeningCheque[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [banks, setBanks] = useState<ChequeBank[]>([]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customer, setCustomer] = useState<SearchSelectOption | null>(null);
  const [form, setForm] = useState({ customer_code: '', amount: '', received_date: financeToday(), reference_no: '' });
  const [cheque, setCheque] = useState<ChequeEntryValue>(EMPTY_CHEQUE);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await api.getPage<OpeningCheque>('/v1/opening-balances/cheques', { page, perPage: pageSize, search });
        if (cancelled) return;
        setRows(response.data || []);
        setTotal(response.meta?.total ?? 0);
      } catch (loadError) {
        if (!cancelled) setError(getApiErrorMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [canRead, page, pageSize, search, user, version]);

  async function openForm() {
    setSuccess(null);
    setOpen(true);
    if (banks.length === 0) {
      try {
        const response = await api.get<PaymentOptions>('/v1/payment-options');
        setBanks(response.data?.cheque_banks ?? []);
      } catch (loadError) {
        setError(getApiErrorMessage(loadError));
      }
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post('/v1/opening-balances/cheques', {
        customer_code: form.customer_code,
        bank_id: Number(cheque.bank_id),
        bank_branch_id: Number(cheque.bank_branch_id),
        cheque_no: cheque.cheque_no,
        account_no: cheque.account_no,
        due_date: cheque.date,
        received_date: form.received_date,
        amount: Number(form.amount),
        reference_no: form.reference_no || null,
      });
      setSuccess(`Cheque ${cheque.cheque_no} of ${financeMoney(Number(form.amount))} added to Cheques in Hand.`);
      setForm({ customer_code: '', amount: '', received_date: form.received_date, reference_no: '' });
      setCheque(EMPTY_CHEQUE);
      setCustomer(null);
      setOpen(false);
      setPage(1);
      setVersion((value) => value + 1);
    } catch (saveError) {
      setError(getApiErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function voidRow(row: OpeningCheque) {
    const accepted = await confirm({
      title: `Void opening cheque ${row.cheques_no}?`,
      message: `${row.customer_name ?? row.customer_code} – ${financeMoney(row.amount)}. Only pending cheques can be voided.`,
      tone: 'danger',
      confirmLabel: 'Void',
    });
    if (!accepted) return;
    try {
      await api.delete(`/v1/opening-balances/cheques/${row.id}`);
      setSuccess(`Cheque ${row.cheques_no} voided.`);
      setVersion((value) => value + 1);
    } catch (deleteError) {
      setError(getApiErrorMessage(deleteError));
    }
  }

  if (!canRead) {
    return <OperationNotice type="warning">You do not have permission to view opening balances.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Cheques in Hand"
        icon={BadgeCheck}
        description="Customer cheques the shop already holds, including post-dated ones. Each posts Dr Cheques In Hand / Cr 3001 Opening Balance Equity. Pass or return them later in Cheque Clearing; a returned cheque puts the amount back on the customer's account."
        actions={canCreate && (
          <button type="button" onClick={openForm} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700">
            <Plus className="h-4 w-4" /> Add cheque
          </button>
        )}
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {success && <OperationNotice type="success">{success} <Link href="/dashboard/cheques" className="font-semibold underline">Open Cheque Clearing</Link></OperationNotice>}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Opening cheques</h2>
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search cheque no, customer, ref..." className={`${INPUT} sm:max-w-xs`} />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Cheque</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Bank / branch</th>
                <th className="px-5 py-3">Cheque date</th>
                <th className="px-5 py-3 text-right">Amount</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={7} label="Loading cheques..." />
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-10 text-center text-slate-500">No opening cheques entered yet.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-900">{row.cheques_no}</div>
                    <div className="text-xs text-slate-500">{row.trans_no}{row.opening_reference_no ? ` · ${row.opening_reference_no}` : ''}</div>
                  </td>
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-800">{row.customer_name}</div>
                    <div className="text-xs text-slate-500">{row.customer_code}</div>
                  </td>
                  <td className="px-5 py-3 text-slate-600">{row.bank} · {row.branch_code}</td>
                  <td className="px-5 py-3 text-slate-600">{financeDate(row.due_date)}</td>
                  <td className="px-5 py-3 text-right font-semibold tabular-nums">{financeMoney(row.amount)}</td>
                  <td className="px-5 py-3"><StatusPill status={row.status} /></td>
                  <td className="px-5 py-3 text-right">
                    {canDelete && row.status === 'pending' && (
                      <button type="button" onClick={() => voidRow(row)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">
                        <Trash2 className="h-3.5 w-3.5" /> Void
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} pageSize={pageSize} pageCount={Math.max(1, Math.ceil(total / pageSize))} total={total} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} itemLabel="cheques" />
      </div>

      {open && (
        <OperationModal title="Add opening cheque" description="No money is received today; the cheque is already in hand." icon={BadgeCheck} width="max-w-4xl" onClose={() => setOpen(false)}>
          <form onSubmit={submit} className="space-y-4 p-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <OperationField label="Customer" required className="lg:col-span-2">
                <SearchSelect
                  value={form.customer_code}
                  onChange={(value, option) => { setForm({ ...form, customer_code: value }); setCustomer(option ?? null); }}
                  loadOptions={customerLoader}
                  selectedOption={customer}
                  placeholder="Select customer"
                  searchPlaceholder="Search customers..."
                  className={INPUT}
                  required
                />
              </OperationField>
              <OperationField label="Amount" required>
                <input type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Received on" required>
                <input type="date" max={financeToday()} value={form.received_date} onChange={(event) => setForm({ ...form, received_date: event.target.value })} className={INPUT} required />
              </OperationField>
            </div>
            <ChequeEntryFields banks={banks} value={cheque} onChange={setCheque} dateLabel="Cheque Date" />
            {banks.length === 0 && <OperationNotice type="warning">No banks are set up. Add them under Banking → Banks &amp; Branches.</OperationNotice>}
            <OperationField label="Old receipt / reference">
              <input value={form.reference_no} maxLength={100} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} className={INPUT} />
            </OperationField>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{saving ? 'Saving…' : 'Save cheque'}</button>
            </div>
          </form>
        </OperationModal>
      )}
    </div>
  );
}
