'use client';

import { useEffect, useState } from 'react';
import { Plus, Trash2, WalletCards } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeDate, financeMoney, financeToday } from '@/lib/finance';
import { customerLoader } from '@/lib/opening-balances';
import { useConfirm } from '@/components/confirm-dialog';
import { SearchSelect, type SearchSelectOption } from '@/components/search-select';
import { TablePagination } from '@/components/table-pagination';
import {
  LoadingTableRow,
  OperationField,
  OperationHeader,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';

type OpeningAdvance = {
  id: number;
  payment_no: string;
  payment_date: string;
  customer_code: string;
  customer_name: string | null;
  opening_reference_no: string | null;
  amount: string | number;
  remaining_amount: string | number;
};

const EMPTY = { customer_code: '', payment_date: financeToday(), amount: '', reference_no: '', note: '' };

export default function OpeningAdvancesPage() {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('opening-balances', 'can_read');
  const canCreate = hasPermission('opening-balances', 'can_create');
  const canDelete = hasPermission('opening-balances', 'can_delete');

  const [rows, setRows] = useState<OpeningAdvance[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [customer, setCustomer] = useState<SearchSelectOption | null>(null);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await api.getPage<OpeningAdvance>('/v1/opening-balances/advances', { page, perPage: pageSize, search });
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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post('/v1/opening-balances/advances', {
        customer_code: form.customer_code,
        payment_date: form.payment_date,
        amount: Number(form.amount),
        reference_no: form.reference_no || null,
        note: form.note || null,
      });
      setSuccess(`Opening advance of ${financeMoney(Number(form.amount))} recorded for ${customer?.label ?? form.customer_code}.`);
      setForm({ ...EMPTY, payment_date: form.payment_date });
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

  async function voidRow(row: OpeningAdvance) {
    const accepted = await confirm({
      title: `Void opening advance ${row.payment_no}?`,
      message: `${row.customer_name ?? row.customer_code} – ${financeMoney(row.amount)}. Only possible while none of it has been used.`,
      tone: 'danger',
      confirmLabel: 'Void',
    });
    if (!accepted) return;
    try {
      await api.delete(`/v1/opening-balances/advances/${row.id}`);
      setSuccess(`${row.payment_no} voided.`);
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
        title="Customer Advances"
        icon={WalletCards}
        description="Advances customers already paid in the old system. No money is received today: each posts Dr 3001 Opening Balance Equity / Cr Customer Advances and raises the customer's advance balance, ready to apply to invoices and agreements."
        actions={canCreate && (
          <button type="button" onClick={() => { setOpen(true); setSuccess(null); }} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700">
            <Plus className="h-4 w-4" /> Add advance
          </button>
        )}
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {success && <OperationNotice type="success">{success}</OperationNotice>}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Opening advances</h2>
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search number, customer, ref..." className={`${INPUT} sm:max-w-xs`} />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Number</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Old ref</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3 text-right">Amount</th>
                <th className="px-5 py-3 text-right">Unused</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={7} label="Loading advances..." />
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-10 text-center text-slate-500">No opening advances entered yet.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-medium text-slate-900">{row.payment_no}</td>
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-800">{row.customer_name}</div>
                    <div className="text-xs text-slate-500">{row.customer_code}</div>
                  </td>
                  <td className="px-5 py-3 text-slate-600">{row.opening_reference_no || '—'}</td>
                  <td className="px-5 py-3 text-slate-600">{financeDate(row.payment_date)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{financeMoney(row.amount)}</td>
                  <td className="px-5 py-3 text-right font-semibold tabular-nums">{financeMoney(row.remaining_amount)}</td>
                  <td className="px-5 py-3 text-right">
                    {canDelete && Math.abs(Number(row.remaining_amount) - Number(row.amount)) < 0.01 && (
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
        <TablePagination page={page} pageSize={pageSize} pageCount={Math.max(1, Math.ceil(total / pageSize))} total={total} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} itemLabel="advances" />
      </div>

      {open && (
        <OperationModal title="Add opening advance" description="Posts against 3001 Opening Balance Equity. No cash or bank moves." icon={WalletCards} width="max-w-2xl" onClose={() => setOpen(false)}>
          <form onSubmit={submit} className="space-y-4 p-6">
            <OperationField label="Customer" required>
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
            <div className="grid gap-4 sm:grid-cols-2">
              <OperationField label="Unused advance amount" required>
                <input type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Date" required>
                <input type="date" max={financeToday()} value={form.payment_date} onChange={(event) => setForm({ ...form, payment_date: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Old receipt / reference">
                <input value={form.reference_no} maxLength={100} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} className={INPUT} />
              </OperationField>
              <OperationField label="Note">
                <input value={form.note} maxLength={500} onChange={(event) => setForm({ ...form, note: event.target.value })} className={INPUT} />
              </OperationField>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{saving ? 'Saving…' : 'Save advance'}</button>
            </div>
          </form>
        </OperationModal>
      )}
    </div>
  );
}
