'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, type LucideIcon } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeDate, financeMoney, financeToday } from '@/lib/finance';
import { useConfirm } from '@/components/confirm-dialog';
import { SearchSelect, type SearchSelectLoader, type SearchSelectOption } from '@/components/search-select';
import { TablePagination } from '@/components/table-pagination';
import {
  LoadingTableRow,
  OperationField,
  OperationHeader,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';

type Party = { Code: string; name: string; phone?: string | null; NIC?: string | null };

type OpeningRow = {
  id: number;
  Invoice_no: string;
  Invoice_date: string;
  due_date: string | null;
  opening_reference_no: string | null;
  opening_note: string | null;
  customer_code?: string;
  supplier_code?: string;
  Customer_Name: string | null;
  Net_Amount: string | number;
  paid_amount: string | number;
  returned_amount: string | number | null;
  payment_status: string;
};

type Form = {
  party_code: string;
  reference_no: string;
  invoice_date: string;
  due_date: string;
  amount: string;
  note: string;
};

const EMPTY_FORM: Form = { party_code: '', reference_no: '', invoice_date: financeToday(), due_date: '', amount: '', note: '' };

/**
 * Customer or supplier balances brought in from the old system. Each entry is a detail-less
 * opening invoice posted against 3001 Opening Balance Equity, later settled through the
 * normal Customer Payments / Supplier Payments screens.
 */
export function OpeningPartyBalances({ kind, icon }: { kind: 'customers' | 'suppliers'; icon: LucideIcon }) {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('opening-balances', 'can_read');
  const canCreate = hasPermission('opening-balances', 'can_create');
  const canDelete = hasPermission('opening-balances', 'can_delete');
  const isCustomer = kind === 'customers';
  const partyLabel = isCustomer ? 'Customer' : 'Supplier';
  const endpoint = `/v1/opening-balances/${kind}`;

  const [rows, setRows] = useState<OpeningRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [selected, setSelected] = useState<SearchSelectOption | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await api.getPage<OpeningRow>(endpoint, { page, perPage: pageSize, search });
        if (cancelled) return;
        setRows(response.data || []);
        setTotal(response.meta?.total ?? 0);
      } catch (loadError) {
        if (!cancelled) setError(getApiErrorMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canRead, endpoint, page, pageSize, search, user, version]);

  const loadParties: SearchSelectLoader = useCallback(
    async (query, pageNo, perPage) => {
      const response = await api.getPage<Party>(`/v1/${kind}`, { page: pageNo, perPage, search: query });
      return {
        options: (response.data || []).map((party) => ({
          value: party.Code,
          label: `${party.Code} - ${party.name}`,
          description: [party.NIC, party.phone].filter(Boolean).join(' · ') || null,
        })),
        total: response.meta?.total ?? 0,
      };
    },
    [kind],
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post(endpoint, {
        [isCustomer ? 'customer_code' : 'supplier_code']: form.party_code,
        reference_no: form.reference_no || null,
        invoice_date: form.invoice_date,
        due_date: form.due_date || null,
        amount: Number(form.amount),
        note: form.note || null,
      });
      setSuccess(`${partyLabel} opening balance of ${financeMoney(Number(form.amount))} recorded for ${selected?.label ?? form.party_code}.`);
      setForm({ ...EMPTY_FORM, invoice_date: form.invoice_date });
      setSelected(null);
      setOpen(false);
      setPage(1);
      setVersion((value) => value + 1);
    } catch (saveError) {
      setError(getApiErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function voidRow(row: OpeningRow) {
    const accepted = await confirm({
      title: `Void opening balance ${row.Invoice_no}?`,
      message: `${row.Customer_Name ?? ''} – ${financeMoney(row.Net_Amount)}. The ledger posting is reversed. Only possible while no payment has been applied.`,
      tone: 'danger',
      confirmLabel: 'Void',
    });
    if (!accepted) return;
    setError(null);
    try {
      await api.delete(`${endpoint}/${row.id}`);
      setSuccess(`${row.Invoice_no} voided.`);
      setVersion((value) => value + 1);
    } catch (deleteError) {
      setError(getApiErrorMessage(deleteError));
    }
  }

  if (!canRead) {
    return <OperationNotice type="warning">You do not have permission to view opening balances.</OperationNotice>;
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title={`${partyLabel} Outstanding`}
        icon={icon}
        description={
          isCustomer
            ? 'Credit-sale balances customers still owe from the old system. Each entry posts Dr Accounts Receivable / Cr 3001 Opening Balance Equity without touching stock, and is collected later through Customer Payments.'
            : 'Amounts owed to suppliers from the old system. Each entry posts Dr 3001 Opening Balance Equity / Cr Accounts Payable without adding stock, and is paid later through Supplier Payments.'
        }
        actions={
          canCreate && (
            <button
              type="button"
              onClick={() => { setOpen(true); setSuccess(null); }}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" /> Add {partyLabel.toLowerCase()} balance
            </button>
          )
        }
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {success && <OperationNotice type="success">{success}</OperationNotice>}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Entered opening balances</h2>
          <input
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            placeholder={`Search number, old ref, ${partyLabel.toLowerCase()}...`}
            className={`${INPUT} sm:max-w-xs`}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Number</th>
                <th className="px-5 py-3">{partyLabel}</th>
                <th className="px-5 py-3">Old ref</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Due</th>
                <th className="px-5 py-3 text-right">Amount</th>
                <th className="px-5 py-3 text-right">Paid</th>
                <th className="px-5 py-3 text-right">Outstanding</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={9} label="Loading opening balances..." />
              ) : rows.length === 0 ? (
                <tr><td colSpan={9} className="px-5 py-10 text-center text-slate-500">No {partyLabel.toLowerCase()} opening balances entered yet.</td></tr>
              ) : (
                rows.map((row) => {
                  const outstanding = Number(row.Net_Amount) - Number(row.paid_amount || 0) - Number(row.returned_amount || 0);
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-medium text-slate-900">{row.Invoice_no}</td>
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-800">{row.Customer_Name}</div>
                        <div className="text-xs text-slate-500">{row.customer_code ?? row.supplier_code}</div>
                      </td>
                      <td className="px-5 py-3 text-slate-600">{row.opening_reference_no || '—'}</td>
                      <td className="px-5 py-3 text-slate-600">{financeDate(row.Invoice_date)}</td>
                      <td className="px-5 py-3 text-slate-600">{row.due_date ? financeDate(row.due_date) : '—'}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{financeMoney(row.Net_Amount)}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{financeMoney(row.paid_amount)}</td>
                      <td className="px-5 py-3 text-right font-semibold tabular-nums">{financeMoney(outstanding)}</td>
                      <td className="px-5 py-3 text-right">
                        {canDelete && Number(row.paid_amount || 0) <= 0.009 && (
                          <button
                            type="button"
                            onClick={() => voidRow(row)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Void
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          pageCount={pageCount}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          itemLabel="balances"
        />
      </div>

      {open && (
        <OperationModal title={`Add ${partyLabel.toLowerCase()} opening balance`} description="Posts against 3001 Opening Balance Equity. No stock or cash moves." icon={icon} width="max-w-2xl" onClose={() => setOpen(false)}>
          <form onSubmit={submit} className="space-y-4 p-6">
            <OperationField label={partyLabel} required>
              <SearchSelect
                value={form.party_code}
                onChange={(value, option) => { setForm({ ...form, party_code: value }); setSelected(option ?? null); }}
                loadOptions={loadParties}
                selectedOption={selected}
                placeholder={`Select ${partyLabel.toLowerCase()}`}
                searchPlaceholder={`Search ${kind}...`}
                className={INPUT}
                required
              />
            </OperationField>
            <div className="grid gap-4 sm:grid-cols-2">
              <OperationField label="Old invoice / bill no" help="Reference from the old system.">
                <input value={form.reference_no} maxLength={100} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} className={INPUT} />
              </OperationField>
              <OperationField label="Outstanding amount" required>
                <input type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Invoice / balance date" required help="Usually the go-live date or the old invoice date.">
                <input type="date" max={financeToday()} value={form.invoice_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Due date">
                <input type="date" min={form.invoice_date} value={form.due_date} onChange={(event) => setForm({ ...form, due_date: event.target.value })} className={INPUT} />
              </OperationField>
            </div>
            <OperationField label="Note">
              <textarea rows={2} maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} className={INPUT} />
            </OperationField>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                {saving ? 'Saving…' : 'Save opening balance'}
              </button>
            </div>
          </form>
        </OperationModal>
      )}
    </div>
  );
}
