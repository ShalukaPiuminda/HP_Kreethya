'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { PackageX, Plus, Trash2, X } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeDate, financeMoney, financeToday } from '@/lib/finance';
import { customerLoader } from '@/lib/opening-balances';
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

type Store = { id: number; name: string };
type ItemOption = { item_code: string; item_description: string; is_batch: boolean; is_serialized: boolean };

type SeizedDetail = { id: number; item_code: string; item_description: string | null; qty: number; sold_qty: number; purchase_value: string | number; resale_price: string | number; serial_numbers: string[] | null };
type OpeningSeizure = {
  id: number;
  seizure_no: string;
  agreement_no: string | null;
  customer_code: string | null;
  customer_name: string | null;
  collected_date: string;
  outstanding_at_seizure: string | number;
  purchase_value_total: string | number;
  resale_value_total: string | number;
  store: Store | null;
  details: SeizedDetail[];
};

type Line = { item_code: string; item: SearchSelectOption | null; is_serialized: boolean; qty: string; purchase_value: string; resale_price: string; serials: string; condition_note: string };

const EMPTY_LINE: Line = { item_code: '', item: null, is_serialized: false, qty: '1', purchase_value: '', resale_price: '', serials: '', condition_note: '' };
const EMPTY_FORM = { agreement_no: '', customer_code: '', customer_name: '', seized_date: financeToday(), store_id: '', outstanding_at_seizure: '', note: '' };

export default function OpeningSeizedGoodsPage() {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('opening-balances', 'can_read');
  const canCreate = hasPermission('opening-balances', 'can_create');
  const canDelete = hasPermission('opening-balances', 'can_delete');

  const [rows, setRows] = useState<OpeningSeizure[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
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
  const [form, setForm] = useState(EMPTY_FORM);
  const [customer, setCustomer] = useState<SearchSelectOption | null>(null);
  const [lines, setLines] = useState<Line[]>([EMPTY_LINE]);
  const [itemsMeta, setItemsMeta] = useState<Record<string, ItemOption>>({});

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await api.getPage<OpeningSeizure>('/v1/opening-balances/seized', { page, perPage: pageSize, search });
        if (cancelled) return;
        setRows(response.data || []);
        setTotal(response.meta?.total ?? 0);
        setStores((response as unknown as { stores?: Store[] }).stores ?? []);
      } catch (loadError) {
        if (!cancelled) setError(getApiErrorMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [canRead, page, pageSize, search, user, version]);

  const loadItems: SearchSelectLoader = useCallback(async (query, pageNo, perPage) => {
    const response = await api.getPage<ItemOption>('/v1/items', { page: pageNo, perPage, search: query });
    const items = response.data || [];
    setItemsMeta((current) => ({ ...current, ...Object.fromEntries(items.map((item) => [item.item_code, item])) }));
    return {
      options: items.map((item) => ({ value: item.item_code, label: `${item.item_code} - ${item.item_description}`, description: [item.is_batch && 'Batch', item.is_serialized && 'Serial'].filter(Boolean).join(' · ') || null })),
      total: response.meta?.total ?? 0,
    };
  }, []);

  const setLine = (index: number, patch: Partial<Line>) => setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post('/v1/opening-balances/seized', {
        agreement_no: form.agreement_no,
        customer_code: form.customer_code || null,
        customer_name: form.customer_code ? null : form.customer_name || null,
        seized_date: form.seized_date,
        store_id: Number(form.store_id),
        outstanding_at_seizure: form.outstanding_at_seizure === '' ? null : Number(form.outstanding_at_seizure),
        note: form.note || null,
        items: lines.map((line) => ({
          item_code: line.item_code,
          qty: Number(line.qty),
          purchase_value: Number(line.purchase_value),
          resale_price: Number(line.resale_price),
          serial_numbers: line.is_serialized ? line.serials.split(/[\n,]/).map((serial) => serial.trim()).filter(Boolean) : [],
          condition_note: line.condition_note || null,
        })),
      });
      setSuccess(`Seized goods from agreement ${form.agreement_no} added to stock.`);
      setForm({ ...EMPTY_FORM, seized_date: form.seized_date, store_id: form.store_id });
      setCustomer(null);
      setLines([EMPTY_LINE]);
      setOpen(false);
      setPage(1);
      setVersion((value) => value + 1);
    } catch (saveError) {
      setError(getApiErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function voidRow(row: OpeningSeizure) {
    const accepted = await confirm({
      title: `Remove ${row.seizure_no}?`,
      message: `Takes the goods of agreement ${row.agreement_no} back out of stock and reverses ${financeMoney(row.purchase_value_total)}. Only possible while none have been sold.`,
      tone: 'danger',
      confirmLabel: 'Remove',
    });
    if (!accepted) return;
    try {
      await api.delete(`/v1/opening-balances/seized/${row.id}`);
      setSuccess(`${row.seizure_no} removed.`);
      setVersion((value) => value + 1);
    } catch (deleteError) {
      setError(getApiErrorMessage(deleteError));
    }
  }

  if (!canRead) {
    return <OperationNotice type="warning">You do not have permission to view opening balances.</OperationNotice>;
  }

  const formValue = lines.reduce((sum, line) => sum + Number(line.qty || 0) * Number(line.purchase_value || 0), 0);

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Seized Goods"
        icon={PackageX}
        description="Goods already repossessed in the old system and still held. They go into stock at the value you enter (Dr Inventory / Cr 3001 Opening Balance Equity), linked to the old agreement number, and appear under Seized Items for resale."
        actions={canCreate && (
          <button type="button" onClick={() => { setOpen(true); setSuccess(null); }} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700">
            <Plus className="h-4 w-4" /> Add seized goods
          </button>
        )}
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {success && <OperationNotice type="success">{success} <Link href="/dashboard/hp-seizures" className="font-semibold underline">Open Seized Items</Link></OperationNotice>}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Opening seized goods</h2>
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search agreement, customer..." className={`${INPUT} sm:max-w-xs`} />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Number / old agreement</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Items</th>
                <th className="px-5 py-3">Seized</th>
                <th className="px-5 py-3 text-right">Stock value</th>
                <th className="px-5 py-3 text-right">Resale value</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={7} label="Loading seized goods..." />
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-10 text-center text-slate-500">No opening seized goods entered yet.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id} className="align-top hover:bg-slate-50/60">
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-900">{row.agreement_no}</div>
                    <div className="text-xs text-slate-500">{row.seizure_no} · {row.store?.name}</div>
                  </td>
                  <td className="px-5 py-3">
                    <div className="font-medium text-slate-800">{row.customer_name || '—'}</div>
                    <div className="text-xs text-slate-500">{row.customer_code}</div>
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-600">
                    {row.details.map((detail) => (
                      <div key={detail.id}>{detail.qty} × {detail.item_description ?? detail.item_code}{detail.sold_qty ? ` (${detail.sold_qty} sold)` : ''}</div>
                    ))}
                  </td>
                  <td className="px-5 py-3 text-slate-600">{financeDate(row.collected_date)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{financeMoney(row.purchase_value_total)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{financeMoney(row.resale_value_total)}</td>
                  <td className="px-5 py-3 text-right">
                    {canDelete && row.details.every((detail) => !detail.sold_qty) && (
                      <button type="button" onClick={() => voidRow(row)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">
                        <Trash2 className="h-3.5 w-3.5" /> Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} pageSize={pageSize} pageCount={Math.max(1, Math.ceil(total / pageSize))} total={total} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} itemLabel="seizures" />
      </div>

      {open && (
        <OperationModal title="Add seized goods from the old system" description="No agreement is needed in this system; the old agreement number is kept for reference." icon={PackageX} width="max-w-5xl" onClose={() => setOpen(false)}>
          <form onSubmit={submit} className="space-y-5 p-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <OperationField label="Old agreement no" required>
                <input value={form.agreement_no} maxLength={50} onChange={(event) => setForm({ ...form, agreement_no: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Customer" help="Optional. Pick the customer if they exist in this system.">
                <SearchSelect
                  value={form.customer_code}
                  onChange={(value, option) => { setForm({ ...form, customer_code: value }); setCustomer(option ?? null); }}
                  loadOptions={customerLoader}
                  selectedOption={customer}
                  placeholder="Select customer"
                  searchPlaceholder="Search customers..."
                  className={INPUT}
                />
              </OperationField>
              {!form.customer_code && (
                <OperationField label="Customer name (if not in system)">
                  <input value={form.customer_name} maxLength={255} onChange={(event) => setForm({ ...form, customer_name: event.target.value })} className={INPUT} />
                </OperationField>
              )}
              <OperationField label="Seized date" required>
                <input type="date" max={financeToday()} value={form.seized_date} onChange={(event) => setForm({ ...form, seized_date: event.target.value })} className={INPUT} required />
              </OperationField>
              <OperationField label="Store holding the goods" required>
                <SearchSelect value={form.store_id} onChange={(value) => setForm({ ...form, store_id: value })} options={stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" className={INPUT} required />
              </OperationField>
              <OperationField label="Balance owed when seized" help="For reference only; nothing is posted for it.">
                <input type="number" min="0" step="0.01" value={form.outstanding_at_seizure} onChange={(event) => setForm({ ...form, outstanding_at_seizure: event.target.value })} className={INPUT} />
              </OperationField>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Items</h3>
                <span className="text-xs text-slate-500">Stock value: {financeMoney(formValue)}</span>
              </div>
              {lines.map((line, index) => (
                <div key={index} className="grid gap-3 rounded-2xl border border-slate-200 p-4 md:grid-cols-12">
                  <OperationField label="Item" required className="md:col-span-4">
                    <SearchSelect
                      value={line.item_code}
                      onChange={(value, option) => setLine(index, { item_code: value, item: option ?? null, is_serialized: Boolean(itemsMeta[value]?.is_serialized) })}
                      loadOptions={loadItems}
                      selectedOption={line.item}
                      placeholder="Select item"
                      searchPlaceholder="Search items..."
                      className={INPUT}
                      required
                    />
                  </OperationField>
                  <OperationField label="Qty" required className="md:col-span-2">
                    <input type="number" min="1" value={line.qty} onChange={(event) => setLine(index, { qty: event.target.value })} className={INPUT} required />
                  </OperationField>
                  <OperationField label="Value (cost) each" required className="md:col-span-3">
                    <input type="number" min="0" step="0.01" value={line.purchase_value} onChange={(event) => setLine(index, { purchase_value: event.target.value })} className={INPUT} required />
                  </OperationField>
                  <OperationField label="Resale price" required className="md:col-span-3">
                    <div className="flex gap-2">
                      <input type="number" min="0" step="0.01" value={line.resale_price} onChange={(event) => setLine(index, { resale_price: event.target.value })} className={INPUT} required />
                      {lines.length > 1 && (
                        <button type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, i) => i !== index))} className="rounded-xl border border-slate-200 px-2 text-slate-400 hover:text-rose-600">
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </OperationField>
                  {line.is_serialized && (
                    <OperationField label={`Serial numbers (${line.qty || 0} required)`} help="One per line or separated by commas." className="md:col-span-6">
                      <textarea rows={2} value={line.serials} onChange={(event) => setLine(index, { serials: event.target.value })} className={INPUT} required />
                    </OperationField>
                  )}
                  <OperationField label="Condition" className={line.is_serialized ? 'md:col-span-6' : 'md:col-span-12'}>
                    <input value={line.condition_note} maxLength={500} onChange={(event) => setLine(index, { condition_note: event.target.value })} className={INPUT} />
                  </OperationField>
                </div>
              ))}
              <button type="button" onClick={() => setLines([...lines, EMPTY_LINE])} className="inline-flex items-center gap-1 rounded-xl border border-dashed border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:border-indigo-300 hover:text-indigo-700">
                <Plus className="h-3.5 w-3.5" /> Add item
              </button>
            </div>

            <OperationField label="Note">
              <textarea rows={2} maxLength={1000} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} className={INPUT} />
            </OperationField>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{saving ? 'Saving…' : 'Add to stock'}</button>
            </div>
          </form>
        </OperationModal>
      )}
    </div>
  );
}
