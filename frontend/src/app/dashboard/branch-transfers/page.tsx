'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, StockItem, Store } from '@/lib/inventory';
import {
  BranchTransfer,
  BranchTransferOptions,
  transferStatusClass,
  transferStatusLabel,
} from '@/lib/branch-transfers';
import { SearchSelect } from '@/components/search-select';
import { useConfirmInput } from '@/components/confirm-dialog';

type Tab = 'send' | 'incoming' | 'outgoing';

interface DraftLine {
  item_code: string;
  batch_no: string;
  qty: string;
  serials: string[];
}

const emptyLine: DraftLine = { item_code: '', batch_no: '', qty: '1', serials: [] };

export default function BranchTransfersPage() {
  const { user, hasPermission } = useAuth();
  const canSend = hasPermission('branch-transfers', 'can_create');
  const canAct = hasPermission('branch-transfers', 'can_update');
  const confirmInput = useConfirmInput();

  const [tab, setTab] = useState<Tab>('send');
  const [options, setOptions] = useState<BranchTransferOptions>({ branches: [], incoming_in_transit: 0 });
  const [stores, setStores] = useState<Store[]>([]);
  const [inventory, setInventory] = useState<StockItem[]>([]);
  const [transfers, setTransfers] = useState<BranchTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [toBc, setToBc] = useState('');
  const [fromStoreId, setFromStoreId] = useState('');
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState<DraftLine>(emptyLine);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [receiveStore, setReceiveStore] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [optionsRes, storesRes, stockRes, transfersRes] = await Promise.all([
        api.get<BranchTransferOptions>('/v1/branch-transfers/options'),
        api.getAll<Store>('/v1/stores'),
        api.getAll<StockItem>('/v1/stock'),
        api.get<BranchTransfer[]>('/v1/branch-transfers'),
      ]);
      setOptions(optionsRes.data ?? { branches: [], incoming_in_transit: 0 });
      setStores(storesRes.data ?? []);
      setInventory(stockRes.data ?? []);
      setTransfers(transfersRes.data ?? []);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to load branch transfers.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const storeId = Number(fromStoreId);
  const selectedItem = inventory.find((item) => item.item_code === draft.item_code);

  // Units already put on earlier lines leave less to send from the same store / batch.
  const alreadyListed = (itemCode: string, batchNo: string) =>
    lines.filter((line) => line.item_code === itemCode && line.batch_no === batchNo).reduce((sum, line) => sum + Number(line.qty), 0);

  const available = useMemo(() => {
    if (!selectedItem || !storeId) return 0;
    const onHand = selectedItem.is_batch
      ? selectedItem.batches.find((batch) => batch.store_id === storeId && batch.batch_no === draft.batch_no)?.qty_in_hand ?? 0
      : selectedItem.stores.find((store) => store.store_id === storeId)?.qty_in_hand ?? 0;
    return Math.max(0, onHand - alreadyListed(selectedItem.item_code, draft.batch_no));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItem, storeId, draft.batch_no, lines]);

  const listedSerials = lines.flatMap((line) => line.serials);
  const serialOptions = (selectedItem?.available_serials ?? []).filter(
    (serial) => serial.store_id === storeId && !listedSerials.includes(serial.serial_no)
  );
  const sendableItems = inventory.filter((item) => item.stores.some((store) => store.store_id === storeId && store.qty_in_hand > 0));

  const qty = Number(draft.qty || 0);
  const serialSlots = selectedItem?.is_serialized ? Array.from({ length: Math.max(0, qty) }, (_, i) => draft.serials[i] ?? '') : [];
  const draftValid =
    !!selectedItem &&
    qty >= 1 &&
    qty <= available &&
    (!selectedItem.is_batch || !!draft.batch_no) &&
    (!selectedItem.is_serialized || serialSlots.every(Boolean));

  const addLine = () => {
    if (!draftValid) return;
    setLines((current) => [...current, { ...draft, serials: serialSlots }]);
    setDraft(emptyLine);
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await api.post<BranchTransfer>('/v1/branch-transfers', {
        to_bc: toBc,
        from_store_id: storeId,
        note: note || null,
        lines: lines.map((line) => {
          const item = inventory.find((candidate) => candidate.item_code === line.item_code);
          return {
            item_code: line.item_code,
            batch_no: item?.is_batch ? line.batch_no : null,
            qty: Number(line.qty),
            serial_numbers: item?.is_serialized ? line.serials : null,
          };
        }),
      });
      setSuccess(`Transfer ${response.data?.transfer_no ?? ''} sent to ${toBc}. It is in transit until ${toBc} receives it.`);
      setLines([]);
      setNote('');
      await load();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to send the stock.'));
    } finally {
      setBusy(false);
    }
  };

  const act = async (transfer: BranchTransfer, action: 'receive' | 'cancel' | 'reject') => {
    setError(null);
    setSuccess(null);
    let body: Record<string, unknown>;
    if (action === 'receive') {
      const target = receiveStore[transfer.id];
      if (!target) {
        setError('Choose the store that receives the stock.');
        return;
      }
      body = { to_store_id: Number(target) };
    } else {
      const reason = await confirmInput({
        title: action === 'cancel' ? `Cancel ${transfer.transfer_no}?` : `Reject ${transfer.transfer_no}?`,
        message:
          action === 'cancel'
            ? 'The stock goes back into the store it was sent from.'
            : `The stock goes back to ${transfer.from_bc}.`,
        inputLabel: 'Reason',
        confirmLabel: action === 'cancel' ? 'Cancel transfer' : 'Reject transfer',
        tone: 'warning',
      });
      if (!reason) return;
      body = { reason };
    }

    setBusy(true);
    try {
      await api.post(`/v1/branch-transfers/${transfer.id}/${action}`, body);
      setSuccess(
        action === 'receive'
          ? `${transfer.transfer_no} received.`
          : action === 'cancel'
            ? `${transfer.transfer_no} cancelled.`
            : `${transfer.transfer_no} rejected.`
      );
      await load();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to update the transfer.'));
    } finally {
      setBusy(false);
    }
  };

  const incoming = transfers.filter((transfer) => transfer.to_bc === user?.BC);
  const outgoing = transfers.filter((transfer) => transfer.from_bc === user?.BC);
  const itemLabel = (code: string) => {
    const item = inventory.find((candidate) => candidate.item_code === code);
    return item ? `${item.item_code} - ${item.item_description}` : code;
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">Inventory Control</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Branch Transfers</h1>
        <p className="mt-1 text-sm text-slate-500">
          Send stock to another branch. It stays in transit until that branch receives it into one of its stores.
        </p>
      </header>

      <nav className="flex gap-2">
        {([
          ['send', 'Send stock'],
          ['incoming', `Incoming${options.incoming_in_transit ? ` (${options.incoming_in_transit})` : ''}`],
          ['outgoing', 'Sent'],
        ] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
              tab === key ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && <Message color="rose">{error}</Message>}
      {success && <Message color="emerald">{success}</Message>}

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-400">Loading...</div>
      ) : tab === 'send' ? (
        !canSend ? (
          <Empty message="You do not have permission to send stock to other branches." />
        ) : options.branches.length === 0 ? (
          <Empty message="There is no other active branch to send stock to." />
        ) : (
          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Send to branch">
                <SearchSelect
                  value={toBc}
                  onChange={setToBc}
                  options={options.branches.map((branch) => ({ value: branch.bccode, label: `${branch.bccode} - ${branch.name}`, description: branch.phone ?? undefined }))}
                  placeholder="Select branch"
                  searchPlaceholder="Search branches..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </Field>
              <Field label={`From store (${user?.BC ?? ''})`}>
                <SearchSelect
                  value={fromStoreId}
                  onChange={(value) => {
                    setFromStoreId(value);
                    setLines([]);
                    setDraft(emptyLine);
                  }}
                  options={stores.map((store) => ({ value: String(store.id), label: store.name }))}
                  placeholder="Select store"
                  searchPlaceholder="Search stores..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                />
              </Field>
              <Field label="Note">
                <input
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="e.g. Customer waiting at Kandy"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </Field>
            </div>

            {fromStoreId && (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="grid gap-4 md:grid-cols-[2fr_1fr_0.6fr]">
                  <Field label="Item">
                    <SearchSelect
                      value={draft.item_code}
                      onChange={(value) => setDraft({ ...emptyLine, item_code: value })}
                      options={sendableItems.map((item) => ({
                        value: item.item_code,
                        label: `${item.item_code} - ${item.item_description}`,
                        description: `${item.stores.find((store) => store.store_id === storeId)?.qty_in_hand ?? 0} in this store`,
                        keywords: item.barcode,
                      }))}
                      placeholder="Select item"
                      searchPlaceholder="Search by code, description or barcode..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                  </Field>
                  {selectedItem?.is_batch ? (
                    <Field label="Batch">
                      <SearchSelect
                        value={draft.batch_no}
                        onChange={(value) => setDraft({ ...draft, batch_no: value })}
                        options={selectedItem.batches
                          .filter((batch) => batch.store_id === storeId && batch.qty_in_hand > 0)
                          .map((batch) => ({ value: batch.batch_no, label: batch.batch_no, description: `${batch.qty_in_hand} units` }))}
                        placeholder="Select batch"
                        searchPlaceholder="Search batches..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                      />
                    </Field>
                  ) : (
                    <div />
                  )}
                  <Field label={`Qty (max ${available})`}>
                    <input
                      type="number"
                      min="1"
                      max={available || undefined}
                      value={draft.qty}
                      onChange={(event) => setDraft({ ...draft, qty: event.target.value })}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                  </Field>
                </div>

                {serialSlots.length > 0 && (
                  <Field label={`Serial numbers (${serialSlots.length} required)`}>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {serialSlots.map((serial, index) => (
                        <SearchSelect
                          key={index}
                          value={serial}
                          onChange={(value) => {
                            const next = [...serialSlots];
                            next[index] = value;
                            setDraft({ ...draft, serials: next });
                          }}
                          options={serialOptions
                            .filter((option) => option.serial_no === serial || !serialSlots.includes(option.serial_no))
                            .map((option) => ({ value: option.serial_no, label: option.serial_no }))}
                          placeholder={`Serial #${index + 1}`}
                          searchPlaceholder="Search serial numbers..."
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                        />
                      ))}
                    </div>
                  </Field>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={addLine}
                    disabled={!draftValid}
                    className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
                  >
                    Add line
                  </button>
                </div>
              </div>
            )}

            {lines.length > 0 && (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="py-2">Item</th>
                    <th className="py-2">Batch</th>
                    <th className="py-2">Serials</th>
                    <th className="py-2 text-right">Qty</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={index} className="border-b">
                      <td className="py-2">{itemLabel(line.item_code)}</td>
                      <td className="py-2 font-mono text-xs">{line.batch_no || '-'}</td>
                      <td className="py-2 font-mono text-xs">{line.serials.join(', ') || '-'}</td>
                      <td className="py-2 text-right font-semibold">{line.qty}</td>
                      <td className="py-2 text-right">
                        <button type="button" onClick={() => setLines(lines.filter((_, i) => i !== index))} className="text-xs font-medium text-rose-600 hover:text-rose-800">
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="flex justify-end border-t border-slate-200 pt-5">
              <button
                type="button"
                onClick={send}
                disabled={busy || !toBc || !fromStoreId || lines.length === 0}
                className="rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {busy ? 'Sending...' : `Send to ${toBc || 'branch'}`}
              </button>
            </div>
          </section>
        )
      ) : (
        <TransferList
          transfers={tab === 'incoming' ? incoming : outgoing}
          direction={tab}
          stores={stores}
          canAct={canAct}
          busy={busy}
          receiveStore={receiveStore}
          setReceiveStore={setReceiveStore}
          itemLabel={itemLabel}
          onAct={act}
        />
      )}
    </div>
  );
}

function TransferList({
  transfers,
  direction,
  stores,
  canAct,
  busy,
  receiveStore,
  setReceiveStore,
  itemLabel,
  onAct,
}: {
  transfers: BranchTransfer[];
  direction: 'incoming' | 'outgoing';
  stores: Store[];
  canAct: boolean;
  busy: boolean;
  receiveStore: Record<number, string>;
  setReceiveStore: (value: Record<number, string>) => void;
  itemLabel: (code: string) => string;
  onAct: (transfer: BranchTransfer, action: 'receive' | 'cancel' | 'reject') => void;
}) {
  if (transfers.length === 0) {
    return <Empty message={direction === 'incoming' ? 'No stock has been sent to this branch.' : 'This branch has not sent any stock.'} />;
  }

  return (
    <div className="space-y-4">
      {transfers.map((transfer) => (
        <article key={transfer.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold text-slate-900">{transfer.transfer_no}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${transferStatusClass[transfer.status]}`}>
                  {transferStatusLabel[transfer.status]}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                {transfer.from_bc} {transfer.from_branch?.name ? `(${transfer.from_branch.name})` : ''} · {transfer.from_store?.name}
                {' → '}
                {transfer.to_bc} {transfer.to_branch?.name ? `(${transfer.to_branch.name})` : ''}
                {transfer.to_store?.name ? ` · ${transfer.to_store.name}` : ''}
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                Sent {transfer.transfer_date} by {transfer.sent_by}
                {transfer.received_by ? ` · ${transferStatusLabel[transfer.status].toLowerCase()} by ${transfer.received_by}` : ''}
                {' · '}Cost {formatCurrency(Number(transfer.total_cost))}
              </p>
              {transfer.note && <p className="mt-1 text-xs text-slate-500">Note: {transfer.note}</p>}
              {transfer.closed_reason && <p className="mt-1 text-xs text-rose-600">Reason: {transfer.closed_reason}</p>}
            </div>

            {transfer.status === 'in_transit' && canAct && (
              <div className="flex flex-wrap items-center gap-2">
                {direction === 'incoming' ? (
                  <>
                    <SearchSelect
                      value={receiveStore[transfer.id] ?? ''}
                      onChange={(value) => setReceiveStore({ ...receiveStore, [transfer.id]: value })}
                      options={stores.map((store) => ({ value: String(store.id), label: store.name }))}
                      placeholder="Receive into store"
                      searchPlaceholder="Search stores..."
                      className="w-48 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <button type="button" disabled={busy} onClick={() => onAct(transfer, 'receive')} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-300">
                      Receive
                    </button>
                    <button type="button" disabled={busy} onClick={() => onAct(transfer, 'reject')} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50">
                      Reject
                    </button>
                  </>
                ) : (
                  <button type="button" disabled={busy} onClick={() => onAct(transfer, 'cancel')} className="rounded-xl px-3 py-2 text-sm font-semibold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50">
                    Cancel transfer
                  </button>
                )}
              </div>
            )}
          </div>

          <table className="mt-4 w-full text-sm">
            <tbody>
              {transfer.lines.map((line) => (
                <tr key={line.id} className="border-t border-slate-100">
                  <td className="py-1.5">{line.item ? `${line.item.item_code} - ${line.item.item_description}` : itemLabel(line.item_code)}</td>
                  <td className="py-1.5 font-mono text-xs text-slate-500">{line.batch_no ?? ''}</td>
                  <td className="py-1.5 font-mono text-xs text-slate-500">{line.serial_numbers?.join(', ') ?? ''}</td>
                  <td className="py-1.5 text-right font-semibold">{line.qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      ))}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function Message({ color, children }: { color: 'rose' | 'emerald'; children: React.ReactNode }) {
  const classes = color === 'rose' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return <div className={`rounded-xl border px-4 py-3 text-sm ${classes}`}>{children}</div>;
}

function Empty({ message }: { message: string }) {
  return <div className="rounded-xl border border-dashed border-slate-300 bg-white py-16 text-center text-sm text-slate-500">{message}</div>;
}
