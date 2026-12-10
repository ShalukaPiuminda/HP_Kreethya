'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Ban, Eye, PackageCheck, PackageX, Pencil, Printer, RefreshCcw, ShieldAlert } from 'lucide-react';
import {
  LoadingTableRow,
  OperationActions,
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { CurrentItemPrices, SeizureFinancialsGrid } from '@/components/hp/seized-unit-details';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { money, shortDate, today } from '@/lib/hp';
import { STATUS_LABELS } from '@/lib/reminder-letters';
import {
  HP_SEIZURE_MODULE,
  orderOutstanding,
  STOCK_STATUS_LABELS,
  type Seizure,
  type SeizureDetail,
  type SeizureList,
  seizureApiPath,
  seizurePrintPath,
} from '@/lib/hp-seizures';

type Tab = 'candidates' | 'orders' | 'seized';

const TABS: { key: Tab; label: string }[] = [
  { key: 'candidates', label: 'In arrears' },
  { key: 'orders', label: 'Seizing orders' },
  { key: 'seized', label: 'Seized items' },
];

const inputClass = 'w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm';
const round2 = (value: number) => Math.round(value * 100) / 100;

/** What the issue-order dialog needs to know about the agreement. */
export type SeizureTarget = { id: number; agreement_no: string; customer_name: string; outstanding: number };

/**
 * Seized Items: agreements in arrears, open seizing orders waiting for collection, and goods
 * brought back to the shop (re-valued into stock for resale).
 */
export function HpSeizurePanel() {
  const { hasPermission } = useAuth();
  const router = useRouter();
  const canCreate = hasPermission(HP_SEIZURE_MODULE, 'can_create');
  const canUpdate = hasPermission(HP_SEIZURE_MODULE, 'can_update');

  const [tab, setTab] = useState<Tab>('orders');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<SeizureList | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [issuing, setIssuing] = useState<SeizureTarget | null>(null);
  const [collecting, setCollecting] = useState<Seizure | null>(null);
  const [cancelling, setCancelling] = useState<Seizure | null>(null);
  const [viewing, setViewing] = useState<Seizure | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = search ? `?search=${encodeURIComponent(search)}` : '';
      const response = await api.get<SeizureList>(`/v1/hp-seizures${query}`);
      setData(response.data || null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error, 'Unable to load seizures.') });
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(load, search ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  const summary = data?.summary;
  const counts: Record<Tab, number> = {
    candidates: data?.candidates.length ?? 0,
    orders: data?.orders.length ?? 0,
    seized: data?.seized.length ?? 0,
  };

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Credit Operations"
        title="Seized Items"
        description="Issue seizing orders for unpaid agreements, record goods brought back to the shop with their new value, and track them until they are sold again."
        icon={PackageX}
        actions={
          <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        }
      />

      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Ready for seizure" value={String(summary?.seizure_ready ?? 0)} tone={summary?.seizure_ready ? 'rose' : 'slate'} help="Reminder letters finished" />
        <OperationMetric label="Open seizing orders" value={String(summary?.orders ?? 0)} tone="amber" help={`${money(summary?.orders_outstanding)} outstanding`} />
        <OperationMetric label="Seized, in stock" value={`${summary?.seized_in_stock ?? 0} / ${summary?.seized ?? 0}`} tone="indigo" />
        <OperationMetric label="Written off" value={money(summary?.written_off)} tone="slate" />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {TABS.map((item) => (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${tab === item.key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {item.label} <span className="ml-1 text-xs text-slate-400">{counts[item.key]}</span>
              </button>
            ))}
          </div>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search agreement, order or customer" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-indigo-400" />
        </div>

        <div className="content-scrollbar overflow-x-auto">
          {tab === 'candidates' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Agreement</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Arrears</th>
                  <th className="px-5 py-3">Outstanding</th>
                  <th className="px-5 py-3">Letters</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data ? <LoadingTableRow columns={6} label="Loading agreements in arrears..." /> : data?.candidates.length ? data.candidates.map((row) => (
                  <tr key={row.invoice_no} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4"><div className="font-semibold text-slate-900">{row.agreement_no}</div><div className="text-xs text-slate-500">{row.items}</div></td>
                    <td className="px-5 py-4"><div className="font-medium text-slate-800">{row.customer_name}</div><div className="text-xs text-slate-500">{row.customer_phone || row.customer_nic}</div></td>
                    <td className="px-5 py-4"><div className="font-semibold text-rose-700">{money(row.arrears_amount)}</div><div className="text-xs text-slate-500">{row.overdue_installments} installment(s) · {row.days_overdue} days</div></td>
                    <td className="px-5 py-4 font-semibold text-amber-700">{money(row.outstanding_amount)}</td>
                    <td className="px-5 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${row.status === 'seizure_ready' || row.status === 'seizure_issued' ? 'bg-rose-50 text-rose-700 ring-rose-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{STATUS_LABELS[row.status]}</span><div className="mt-1 text-xs text-slate-500">{row.last_stage_label ? `Last: ${row.last_stage_label}` : 'No letters yet'}</div></td>
                    <td className="px-5 py-4 text-right">
                      {canCreate && (
                        <button onClick={() => setIssuing({ id: row.id, agreement_no: row.agreement_no, customer_name: row.customer_name, outstanding: row.outstanding_amount })} className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700">
                          <ShieldAlert className="h-4 w-4" /> Issue seizing order
                        </button>
                      )}
                    </td>
                  </tr>
                )) : <EmptyRow columns={6} text="No agreements in arrears." />}
              </tbody>
            </table>
          )}

          {tab === 'orders' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Order</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Goods</th>
                  <th className="px-5 py-3">Outstanding</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data ? <LoadingTableRow columns={5} label="Loading seizing orders..." /> : data?.orders.length ? data.orders.map((seizure) => (
                  <tr key={seizure.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4"><div className="font-semibold text-slate-900">{seizure.seizure_no}</div><div className="text-xs text-slate-500">{seizure.agreement_no} · {shortDate(seizure.order_date)}{seizure.collector_name ? ` · ${seizure.collector_name}` : ''}</div>{seizure.print_count === 0 && <div className="mt-1 text-[11px] font-semibold text-amber-700">Not printed yet</div>}</td>
                    <td className="px-5 py-4"><div className="font-medium text-slate-800">{seizure.customer_name}</div><div className="max-w-xs truncate text-xs text-slate-500">{seizure.agreement?.customer_address || seizure.agreement?.customer_phone}</div></td>
                    <td className="px-5 py-4"><GoodsList seizure={seizure} /></td>
                    <td className="px-5 py-4 font-semibold text-amber-700">{money(orderOutstanding(seizure))}</td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Link href={seizurePrintPath(seizure.seizure_no)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Printer className="h-4 w-4" /> {seizure.print_count > 0 ? 'Reprint' : 'Print'}</Link>
                        {canUpdate && <button onClick={() => setCollecting(seizure)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"><PackageCheck className="h-4 w-4" /> Collect</button>}
                        {canUpdate && <button onClick={() => setCancelling(seizure)} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"><Ban className="h-4 w-4" /> Cancel</button>}
                      </div>
                    </td>
                  </tr>
                )) : <EmptyRow columns={5} text="No open seizing orders." />}
              </tbody>
            </table>
          )}

          {tab === 'seized' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Order</th>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">Goods back in stock</th>
                  <th className="px-5 py-3">Balance closed</th>
                  <th className="px-5 py-3">Interest</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data ? <LoadingTableRow columns={7} label="Loading seized items..." /> : data?.seized.length ? data.seized.map((seizure) => (
                  <tr key={seizure.id} className="align-top hover:bg-slate-50/70">
                    <td className="px-5 py-4"><div className="font-semibold text-slate-900">{seizure.seizure_no}</div><div className="text-xs text-slate-500">{seizure.agreement_no} · collected {shortDate(seizure.collected_date)}</div><div className="text-xs text-slate-500">{seizure.store?.name}</div></td>
                    <td className="px-5 py-4 font-medium text-slate-800">{seizure.customer_name}</td>
                    <td className="px-5 py-4">
                      <div className="space-y-1.5">
                        {seizure.details.map((detail) => (
                          <div key={detail.id}>
                            <div className="font-medium text-slate-800">{detail.item_description || detail.item_code} × {detail.qty}</div>
                            <div className="text-xs text-slate-500">
                              Sold at {money(detail.original_unit_price)} · stock value {money(detail.purchase_value)} · resale <span className="font-semibold text-emerald-700">{money(detail.resale_price)}</span>
                            </div>
                            <div className="text-xs text-slate-500">
                              {detail.qty_in_stock ?? 0} of {detail.qty} in stock{detail.new_batch_no ? ` · batch ${detail.new_batch_no}` : ''}{detail.serial_numbers?.length ? ` · ${detail.serial_numbers.join(', ')}` : ''}
                            </div>
                            {detail.condition_note && <div className="text-xs italic text-slate-500">{detail.condition_note}</div>}
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="px-5 py-4"><div className="font-semibold text-slate-900">{money(seizure.outstanding_at_seizure)}</div><div className="text-xs text-slate-500">Valued {money(seizure.purchase_value_total)}</div><div className="text-xs font-semibold text-rose-700">Written off {money(seizure.written_off_amount)}</div></td>
                    <td className="px-5 py-4">
                      {seizure.financials ? (
                        <>
                          <div className="text-xs text-slate-500">{seizure.financials.instalments_paid} / {seizure.financials.instalments_total} installments paid</div>
                          <div className="text-xs font-semibold text-emerald-700">Paid {money(seizure.financials.interest_paid)}</div>
                          <div className="text-xs font-semibold text-rose-700">Unpaid {money(seizure.financials.interest_unpaid)}</div>
                        </>
                      ) : <span className="text-xs text-slate-400">—</span>}
                    </td>
                    <td className="px-5 py-4"><StockBadge status={seizure.stock_status ?? 'in_stock'} /></td>
                    <td className="px-5 py-4 text-right">
                      <button onClick={() => setViewing(seizure)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Eye className="h-4 w-4" /> Details</button>
                    </td>
                  </tr>
                )) : <EmptyRow columns={7} text="No goods have been seized yet." />}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {issuing && (
        <IssueSeizureOrderModal
          target={issuing}
          onClose={() => setIssuing(null)}
          onIssued={(seizure) => {
            setIssuing(null);
            router.push(seizurePrintPath(seizure.seizure_no));
          }}
        />
      )}
      {collecting && data && (
        <CollectSeizureModal
          seizure={collecting}
          stores={data.stores}
          onClose={() => setCollecting(null)}
          onSaved={(seizure, message) => {
            setCollecting(null);
            setTab('seized');
            setNotice({ type: 'success', text: message || `${seizure.seizure_no} collected into stock.` });
            void load();
          }}
        />
      )}
      {viewing && (
        <SeizureDetailsModal
          seizure={viewing}
          canUpdate={canUpdate}
          onClose={() => setViewing(null)}
          onChanged={(seizure, message) => {
            setViewing(seizure);
            setNotice({ type: 'success', text: message });
            void load();
          }}
        />
      )}
      {cancelling && (
        <CancelSeizureModal
          seizure={cancelling}
          onClose={() => setCancelling(null)}
          onSaved={(message) => {
            setCancelling(null);
            setNotice({ type: 'success', text: message });
            void load();
          }}
        />
      )}
    </div>
  );
}

/** Also used from the agreement view on the HP Agreements page. */
export function IssueSeizureOrderModal({ target, onClose, onIssued }: { target: SeizureTarget; onClose: () => void; onIssued: (seizure: Seizure) => void }) {
  const [date, setDate] = useState(today());
  const [collectorId, setCollectorId] = useState('');
  const [collectors, setCollectors] = useState<{ id: number; name: string; phone: string | null }[]>([]);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getAll<{ id: number; name: string; phone: string | null }>('/v1/collectors')
      .then((response) => setCollectors(response.data ?? []))
      .catch(() => setCollectors([]));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<Seizure>('/v1/hp-seizures', {
        agreement_id: target.id,
        order_date: date,
        collector_id: collectorId ? Number(collectorId) : null,
        reason: reason || null,
      });
      if (response.data) onIssued(response.data);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title="Issue seizing order" description={`${target.agreement_no} · ${target.customer_name}`} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          The agreement stays active until the goods are collected, so the customer can still pay. Outstanding now: <span className="font-semibold">{money(target.outstanding)}</span>.
        </p>
        <OperationField label="Order date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} /></OperationField>
        <OperationField label="Collector" help="Person sent to bring the goods back (printed on the order). Add collectors under Operations Setup → Collectors."><SearchSelect value={collectorId} onChange={setCollectorId} options={collectors.map((collector) => ({ value: String(collector.id), label: collector.name, description: collector.phone }))} placeholder="Select collector" searchPlaceholder="Search collectors..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>
        <OperationField label="Reason"><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className={inputClass} /></OperationField>
        <OperationActions saving={saving} submitLabel="Issue & print" onCancel={onClose} />
      </form>
    </OperationModal>
  );
}

/** `serial_numbers`: entered at collection for serialized units the agreement has no serial for. */
type CollectLine = { id: number; purchase_value: string; resale_price: string; condition_note: string; serial_numbers: string[] };

/** Serialized units on a seized line with no serial number on record (e.g. opening agreements). */
function missingSerialCount(detail: SeizureDetail): number {
  if (!detail.current_prices?.is_serialized) return 0;
  return Math.max(0, detail.qty - (detail.serial_numbers ?? []).filter(Boolean).length);
}

function CollectSeizureModal({ seizure, stores, onClose, onSaved }: { seizure: Seizure; stores: { id: number; name: string }[]; onClose: () => void; onSaved: (seizure: Seizure, message?: string) => void }) {
  const [date, setDate] = useState(today());
  const [storeId, setStoreId] = useState(stores.length === 1 ? String(stores[0].id) : '');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<CollectLine[]>(seizure.details.map((detail) => ({
    id: detail.id,
    purchase_value: '',
    resale_price: '',
    condition_note: '',
    serial_numbers: Array.from({ length: missingSerialCount(detail) }, () => ''),
  })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Where the agreement stands today (installments, interest), so the value can be judged.
  const [financials, setFinancials] = useState<Seizure['financials']>(undefined);

  useEffect(() => {
    let active = true;
    api.get<Seizure>(seizureApiPath(seizure.seizure_no))
      .then((response) => { if (active) setFinancials(response.data?.financials ?? null); })
      .catch(() => { if (active) setFinancials(null); });
    return () => { active = false; };
  }, [seizure.seizure_no]);

  const outstanding = orderOutstanding(seizure);
  const totals = useMemo(() => seizure.details.reduce((sum, detail, index) => ({
    cost: sum.cost + Number(lines[index]?.purchase_value || 0) * detail.qty,
    resale: sum.resale + Number(lines[index]?.resale_price || 0) * detail.qty,
  }), { cost: 0, resale: 0 }), [lines, seizure.details]);
  const writeOff = Math.max(0, round2(outstanding - totals.cost));
  const complete = storeId !== '' && lines.every((line) =>
    line.purchase_value !== '' && line.resale_price !== '' && line.serial_numbers.every((serial) => serial.trim() !== ''));

  const update = (index: number, patch: Partial<CollectLine>) =>
    setLines((current) => current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<Seizure>(seizureApiPath(seizure.seizure_no, 'collect'), {
        collected_date: date,
        store_id: Number(storeId),
        collection_note: note || null,
        items: lines.map((line) => ({
          id: line.id,
          purchase_value: Number(line.purchase_value),
          resale_price: Number(line.resale_price),
          condition_note: line.condition_note || null,
          serial_numbers: line.serial_numbers.length ? line.serial_numbers.map((serial) => serial.trim()) : undefined,
        })),
      });
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title={`Collect goods · ${seizure.seizure_no}`} description={`${seizure.agreement_no} · ${seizure.customer_name}`} onClose={onClose} width="max-w-3xl">
      <form onSubmit={submit} className="space-y-5 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <OperationField label="Collected date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} /></OperationField>
          <OperationField label="Receive into store" required><SearchSelect value={storeId} onChange={setStoreId} options={stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          <h3 className="text-sm font-bold text-slate-900">Agreement position</h3>
          {financials === undefined ? <p className="text-xs text-slate-500">Loading agreement figures...</p> : <SeizureFinancialsGrid financials={financials} />}
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-bold text-slate-900">New value of each item</h3>
          {seizure.details.map((detail, index) => (
            <div key={detail.id} className="rounded-xl border border-slate-200 p-4">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <div><span className="font-semibold text-slate-900">{detail.item_description || detail.item_code}</span> <span className="text-sm text-slate-500">× {detail.qty}</span></div>
                <div className="text-xs text-slate-500">Sold at {money(detail.original_unit_price)}{detail.original_batch_no ? ` · batch ${detail.original_batch_no}` : ''}{detail.serial_numbers?.length ? ` · ${detail.serial_numbers.join(', ')}` : ''}</div>
              </div>
              <div className="mb-3"><CurrentItemPrices prices={detail.current_prices} /></div>
              <div className="grid gap-3 sm:grid-cols-3">
                <OperationField label="Stock value (per unit)" required help="Cost it goes back into stock at."><input type="number" min="0" step="0.01" value={lines[index].purchase_value} onChange={(event) => update(index, { purchase_value: event.target.value })} className={inputClass} /></OperationField>
                <OperationField label="Resale price (per unit)" required><input type="number" min="0" step="0.01" value={lines[index].resale_price} onChange={(event) => update(index, { resale_price: event.target.value })} className={inputClass} /></OperationField>
                <OperationField label="Condition"><input value={lines[index].condition_note} onChange={(event) => update(index, { condition_note: event.target.value })} placeholder="e.g. scratched door" maxLength={500} className={inputClass} /></OperationField>
              </div>
              {lines[index].serial_numbers.length > 0 && (
                <div className="mt-3 space-y-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-3">
                  <p className="text-xs text-amber-800">
                    This is a serialized item but the agreement has no serial number for {lines[index].serial_numbers.length === detail.qty ? 'it' : `${lines[index].serial_numbers.length} unit(s)`}.
                    Enter the serial number from the unit collected; it goes back into stock under this serial.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {lines[index].serial_numbers.map((serial, serialIndex) => (
                      <OperationField key={serialIndex} label={`Serial number${lines[index].serial_numbers.length > 1 ? ` #${serialIndex + 1}` : ''}`} required>
                        <input
                          value={serial}
                          onChange={(event) => update(index, { serial_numbers: lines[index].serial_numbers.map((value, valueIndex) => (valueIndex === serialIndex ? event.target.value : value)) })}
                          maxLength={100}
                          className={inputClass}
                        />
                      </OperationField>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <OperationField label="Note"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} className={inputClass} /></OperationField>

        <div className="space-y-1.5 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-sm">
          <SummaryLine label="Customer balance closed" value={money(outstanding)} />
          <SummaryLine label="Goods back in stock at" value={money(totals.cost)} />
          <SummaryLine label="Resale value" value={money(totals.resale)} />
          <div className="border-t border-indigo-100 pt-1.5"><SummaryLine label="Written off" value={money(writeOff)} strong /></div>
          <p className="pt-1 text-xs text-slate-500">The agreement is closed as seized and its unpaid installments are cancelled.</p>
        </div>

        <OperationActions saving={saving} submitLabel="Collect into stock" onCancel={onClose} disabled={!complete} />
      </form>
    </OperationModal>
  );
}

function CancelSeizureModal({ seizure, onClose, onSaved }: { seizure: Seizure; onClose: () => void; onSaved: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<Seizure>(seizureApiPath(seizure.seizure_no, 'cancel'), { reason });
      onSaved(response.message || `Seizing order ${seizure.seizure_no} cancelled.`);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title={`Cancel ${seizure.seizure_no}`} description={`${seizure.agreement_no} · ${seizure.customer_name}`} onClose={onClose} width="max-w-lg">
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <OperationField label="Reason" required help="For example: customer paid the arrears."><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className={inputClass} /></OperationField>
        <OperationActions saving={saving} submitLabel="Cancel order" onCancel={onClose} disabled={reason.trim().length < 3} />
      </form>
    </OperationModal>
  );
}

function GoodsList({ seizure }: { seizure: Seizure }) {
  return (
    <div className="space-y-0.5">
      {seizure.details.map((detail) => (
        <div key={detail.id} className="text-slate-700">
          {detail.item_description || detail.item_code} × {detail.qty}
          {detail.serial_numbers?.length ? <span className="text-xs text-slate-500"> · {detail.serial_numbers.join(', ')}</span> : null}
        </div>
      ))}
    </div>
  );
}

/** A collected seizure: agreement figures, each item's values and resale history, and its resale price. */
function SeizureDetailsModal({ seizure, canUpdate, onClose, onChanged }: { seizure: Seizure; canUpdate: boolean; onClose: () => void; onChanged: (seizure: Seizure, message: string) => void }) {
  const [editing, setEditing] = useState<number | null>(null);

  return (
    <OperationModal title={`Seized goods · ${seizure.seizure_no}`} description={`${seizure.agreement_no} · ${seizure.customer_name}`} onClose={onClose} width="max-w-4xl">
      <div className="space-y-5 p-6">
        <div className="grid gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-sm sm:grid-cols-4">
          <SummaryLine label="Collected" value={shortDate(seizure.collected_date)} />
          <SummaryLine label="Store" value={seizure.store?.name ?? '—'} />
          <SummaryLine label="Balance closed" value={money(seizure.outstanding_at_seizure)} />
          <SummaryLine label="Written off" value={money(seizure.written_off_amount)} strong />
        </div>

        <section className="space-y-3 rounded-xl border border-slate-200 p-4">
          <h3 className="text-sm font-bold text-slate-900">Agreement at seizure</h3>
          <SeizureFinancialsGrid financials={seizure.financials} />
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Items</h3>
          {seizure.details.map((detail) => (
            <div key={detail.id} className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{detail.item_description || detail.item_code} × {detail.qty}</div>
                  <div className="text-xs text-slate-500">
                    {detail.item_code}{detail.new_batch_no ? ` · batch ${detail.new_batch_no}` : ''}{detail.serial_numbers?.length ? ` · ${detail.serial_numbers.join(', ')}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">{detail.qty_in_stock ?? 0} of {detail.qty} in stock</span>
                  <StockBadge status={detail.stock_status ?? 'in_stock'} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <SummaryLine label="Original sale price" value={money(detail.original_unit_price)} />
                <SummaryLine label="Purchase (stock) value" value={money(detail.purchase_value)} />
                <SummaryLine label="Resale price" value={money(detail.resale_price)} strong />
                <SummaryLine label="Expected margin" value={money(Number(detail.resale_price) - Number(detail.purchase_value))} />
              </div>
              {detail.condition_note && <div className="text-xs italic text-slate-500">Condition: {detail.condition_note}</div>}
              <CurrentItemPrices prices={detail.current_prices} />
              {detail.sold_on && detail.sold_on.length > 0 && (
                <div className="text-xs text-slate-600">
                  Sold on {detail.sold_on.map((sale) => `${sale.doc} (${sale.qty}${sale.date ? `, ${shortDate(sale.date)}` : ''})`).join(', ')}
                </div>
              )}
              {canUpdate && (detail.qty_in_stock ?? 0) > 0 && (
                editing === detail.id ? (
                  <ResalePriceForm
                    seizure={seizure}
                    detail={detail}
                    onCancel={() => setEditing(null)}
                    onSaved={(updated, message) => {
                      setEditing(null);
                      onChanged(updated, message);
                    }}
                  />
                ) : (
                  <button onClick={() => setEditing(detail.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Pencil className="h-3.5 w-3.5" /> Change resale price
                  </button>
                )
              )}
            </div>
          ))}
        </section>
      </div>
    </OperationModal>
  );
}

function ResalePriceForm({ seizure, detail, onCancel, onSaved }: { seizure: Seizure; detail: SeizureDetail; onCancel: () => void; onSaved: (seizure: Seizure, message: string) => void }) {
  const [price, setPrice] = useState(String(Number(detail.resale_price)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.patch<Seizure>(seizureApiPath(seizure.seizure_no, `details/${detail.id}/price`), { resale_price: Number(price) });
      if (response.data) onSaved(response.data, response.message || 'Resale price updated.');
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl bg-slate-50 p-3">
      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <div className="flex flex-wrap items-end gap-2">
        <OperationField label="New resale price (per unit)" required help="Sales and HP screens sell this unit at this price.">
          <input type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} className={inputClass} autoFocus />
        </OperationField>
        <button type="submit" disabled={saving || price === ''} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{saving ? 'Saving...' : 'Save price'}</button>
        <button type="button" onClick={onCancel} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-white">Cancel</button>
      </div>
    </form>
  );
}

function StockBadge({ status }: { status: NonNullable<Seizure['stock_status']> }) {
  const classes = status === 'in_stock'
    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
    : status === 'sold'
      ? 'bg-indigo-50 text-indigo-700 ring-indigo-200'
      : 'bg-amber-50 text-amber-700 ring-amber-200';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${classes}`}>{STOCK_STATUS_LABELS[status]}</span>;
}

function SummaryLine({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={strong ? 'font-semibold text-slate-900' : 'text-slate-600'}>{label}</span>
      <span className={`tabular-nums ${strong ? 'font-bold text-rose-700' : 'font-medium text-slate-900'}`}>{value}</span>
    </div>
  );
}

function EmptyRow({ columns, text }: { columns: number; text: string }) {
  return <tr><td colSpan={columns} className="px-5 py-14 text-center text-slate-400">{text}</td></tr>;
}
