'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, FileClock, Landmark, Lock, Pencil, RefreshCcw, Search } from 'lucide-react';
import {
  LoadingTableRow,
  OperationActions,
  OperationField,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { type BankEntry, type BankEntryRevision, bankLabel } from '@/lib/banking';
import { type FinanceOptions, financeDate, financeMoney } from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';
import { BankEntryModal } from './entry-modal';
import { BankAccountSelect, DirectionBadge, EmptyState, ghostButton, inputClass } from './shared';

const SOURCE_LABEL: Record<BankEntry['source_type'], string> = {
  manual: 'Manual entry',
  supplier_cheque: 'Supplier cheque',
  customer_cheque: 'Customer cheque',
};

export function EntriesTab({
  options,
  bankId,
  onBankChange,
  reloadKey,
  onChanged,
}: {
  options: FinanceOptions;
  bankId: string;
  onBankChange: (id: string) => void;
  reloadKey: number;
  onChanged: (message: string) => void;
}) {
  const { hasPermission, isSuperAdmin } = useAuth();
  const canUpdate = hasPermission('accounts', 'can_update');
  const canDelete = hasPermission('accounts', 'can_delete');
  const [rows, setRows] = useState<BankEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<BankEntry | null>(null);
  const [voiding, setVoiding] = useState<BankEntry | null>(null);
  const [historyOf, setHistoryOf] = useState<BankEntry | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (bankId) params.set('bank_detail_id', bankId);
    if (type) params.set('entry_type', type);
    if (status) params.set('status', status);
    try {
      const query = params.toString();
      const response = await api.getAll<BankEntry>(`/v1/bank-entries${query ? `?${query}` : ''}`, 200);
      setRows(response.data || []);
    } catch (loadError) {
      setError(getApiErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [bankId, type, status]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load, reloadKey]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) => [row.invoice_no, row.description ?? '', row.offset_account?.description ?? '']
      .some((value) => value.toLowerCase().includes(term)));
  }, [rows, search]);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="grid gap-3 border-b border-slate-200 p-4 md:grid-cols-2 xl:grid-cols-[1.3fr_0.8fr_0.8fr_1.2fr_auto]">
        <BankAccountSelect value={bankId} onChange={onBankChange} banks={options.bank_accounts} allowAll />
        <select value={type} onChange={(event) => setType(event.target.value)} className={inputClass}>
          <option value="">All types</option>
          <option value="deposit">Money in</option>
          <option value="withdrawal">Money out</option>
          <option value="transfer">Transfers</option>
        </select>
        <select value={status} onChange={(event) => setStatus(event.target.value)} className={inputClass}>
          <option value="">Posted &amp; void</option>
          <option value="posted">Posted only</option>
          <option value="void">Void only</option>
        </select>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search entry no. or description" className={`${inputClass} pl-9`} />
        </div>
        <button type="button" onClick={load} className={ghostButton} disabled={loading}>
          <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && <div className="p-4"><OperationNotice type="error">{error}</OperationNotice></div>}

      <div className="content-scrollbar overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Date / Entry</th>
              <th className="px-4 py-3">Bank account</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Details</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3 text-right">Charges</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <LoadingTableRow columns={8} label="Loading bank entries..." />
            ) : visible.length === 0 ? (
              <tr><td colSpan={8}><EmptyState icon={Landmark} title="No bank entries">Entries you post, and cheques issued or deposited, appear here.</EmptyState></td></tr>
            ) : visible.map((row) => (
              <tr key={row.id} className={row.status === 'void' ? 'bg-slate-50/60 text-slate-400' : ''}>
                <td className="px-4 py-3">
                  <div className="font-semibold text-slate-900">{financeDate(row.date)}</div>
                  <div className="text-xs text-slate-500">{row.invoice_no}</div>
                </td>
                <td className="px-4 py-3">
                  <div>{row.bank_account?.bank_name ?? '—'}</div>
                  <div className="text-xs text-slate-500">{row.bank_account?.account_no}</div>
                </td>
                <td className="px-4 py-3"><DirectionBadge direction={row.direction} /></td>
                <td className="max-w-xs px-4 py-3">
                  <div className="truncate text-slate-700">
                    {row.direction === 'transfer'
                      ? `To ${bankLabel(row.to_bank_account)}`
                      : row.offset_account
                        ? `${row.direction === 'in' ? 'From' : 'For'}: ${row.offset_account.code} · ${row.offset_account.description}`
                        : '—'}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {SOURCE_LABEL[row.source_type] ?? row.source_type}
                    {row.description ? ` · ${row.description}` : ''}
                  </div>
                  {row.status === 'void' && row.void_reason && (
                    <div className="mt-1 truncate text-xs text-rose-600">Void: {row.void_reason}</div>
                  )}
                </td>
                <td className={`px-4 py-3 text-right font-semibold tabular-nums ${row.status === 'void' ? 'line-through' : row.direction === 'in' ? 'text-emerald-700' : row.direction === 'out' ? 'text-amber-700' : 'text-sky-700'}`}>
                  {financeMoney(row.amount)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{Number(row.bank_charges) ? financeMoney(row.bank_charges) : '—'}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <StatusPill status={row.status || 'posted'} />
                    {row.edit_count > 0 && <span className="text-[11px] text-slate-400">Edited {row.edit_count}×</span>}
                    {row.reconciliation_id && <span className="text-[11px] text-emerald-600">Reconciled</span>}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1.5">
                    <IconButton title="History" onClick={() => setHistoryOf(row)} icon={FileClock} />
                    {row.can_change ? (
                      <>
                        {canUpdate && <IconButton title="Correct this entry" onClick={() => setEditing(row)} icon={Pencil} />}
                        {canDelete && <IconButton title="Void this entry" onClick={() => setVoiding(row)} icon={Ban} danger />}
                      </>
                    ) : row.status !== 'void' && (
                      <span title={row.change_blockers.join(' ')} className="rounded-lg p-2 text-slate-300">
                        <Lock className="h-4 w-4" />
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <BankEntryModal
          options={options}
          entry={editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => { setEditing(null); onChanged(message); }}
        />
      )}
      {voiding && (
        <VoidModal
          entry={voiding}
          allowOverride={isSuperAdmin}
          onClose={() => setVoiding(null)}
          onDone={(message) => { setVoiding(null); onChanged(message); }}
        />
      )}
      {historyOf && <HistoryModal entry={historyOf} onClose={() => setHistoryOf(null)} />}
    </section>
  );
}

function IconButton({ title, onClick, icon: Icon, danger = false }: { title: string; onClick: () => void; icon: typeof Pencil; danger?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`rounded-lg border border-slate-200 p-2 transition ${danger ? 'text-rose-500 hover:bg-rose-50 hover:text-rose-700' : 'text-slate-500 hover:bg-slate-50 hover:text-indigo-700'}`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function VoidModal({ entry, allowOverride, onClose, onDone }: { entry: BankEntry; allowOverride: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post(`/v1/bank-entries/${entry.id}/void`, { reason, override_day_end: override });
      onDone(`Bank entry ${entry.invoice_no} voided.`);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title={`Void ${entry.invoice_no}`} description={`${financeDate(entry.date)} · ${financeMoney(entry.amount)}`} onClose={onClose} width="max-w-lg" icon={Ban}>
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <OperationNotice type="warning">
          The entry stays in the list marked as void and its ledger posting is reversed. This cannot be undone; post a new entry if needed.
        </OperationNotice>
        <OperationField label="Reason" required>
          <textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Entered twice" />
        </OperationField>
        {allowOverride && (
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} />
            The day is already closed — override (Super Admin)
          </label>
        )}
        <OperationActions saving={saving} submitLabel="Void entry" onCancel={onClose} disabled={reason.trim().length < 3} />
      </form>
    </OperationModal>
  );
}

function HistoryModal({ entry, onClose }: { entry: BankEntry; onClose: () => void }) {
  const [revisions, setRevisions] = useState<BankEntryRevision[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ revisions: BankEntryRevision[] }>(`/v1/bank-entries/${entry.id}/history`)
      .then((response) => setRevisions(response.data?.revisions ?? []))
      .catch((loadError) => setError(getApiErrorMessage(loadError)));
  }, [entry.id]);

  return (
    <OperationModal title={`History of ${entry.invoice_no}`} description={`Created by ${entry.UID}`} onClose={onClose} width="max-w-2xl" icon={FileClock}>
      <div className="space-y-3 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        {revisions === null && !error && <p className="text-sm text-slate-400">Loading…</p>}
        {revisions?.length === 0 && <p className="text-sm text-slate-500">This entry has not been changed since it was posted.</p>}
        {revisions?.map((revision) => (
          <div key={revision.id} className="rounded-2xl border border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${revision.action === 'voided' ? 'bg-rose-50 text-rose-700' : 'bg-indigo-50 text-indigo-700'}`}>
                {revision.action === 'voided' ? 'Voided' : `Correction ${revision.revision_no}`}
              </span>
              <span className="text-xs text-slate-400">
                {revision.UID} · {new Date(revision.created_at).toLocaleString('en-LK')}
              </span>
            </div>
            {revision.reason && <p className="mt-2 text-sm text-slate-700">Reason: {revision.reason}</p>}
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-500 sm:grid-cols-3">
              <div><dt className="font-semibold text-slate-600">Date</dt><dd>{financeDate(revision.snapshot.date)}</dd></div>
              <div><dt className="font-semibold text-slate-600">Type</dt><dd className="capitalize">{revision.snapshot.entry_type}</dd></div>
              <div><dt className="font-semibold text-slate-600">Bank</dt><dd>{revision.snapshot.bank ?? '—'}{revision.snapshot.to_bank ? ` → ${revision.snapshot.to_bank}` : ''}</dd></div>
              <div><dt className="font-semibold text-slate-600">Amount</dt><dd>{financeMoney(revision.snapshot.amount)}</dd></div>
              <div><dt className="font-semibold text-slate-600">Charges</dt><dd>{financeMoney(revision.snapshot.bank_charges)}</dd></div>
              <div><dt className="font-semibold text-slate-600">Account</dt><dd>{revision.snapshot.offset_account_code ?? '—'}</dd></div>
            </dl>
          </div>
        ))}
      </div>
    </OperationModal>
  );
}
