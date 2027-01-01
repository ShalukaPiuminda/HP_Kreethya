'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Eye, Landmark, Wallet, XCircle } from 'lucide-react';
import {
  LoadingTableRow,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { useConfirm } from '@/components/confirm-dialog';
import { api, getApiErrorMessage } from '@/lib/api';
import { money, shortDate } from '@/lib/hp';
import { useAuth } from '@/lib/auth-context';
import type { Collector } from '@/lib/collectors';

interface RemittanceCollector {
  id: number;
  name: string;
}

interface RemittanceBank {
  id: number;
  bank_name: string;
}

interface RemittanceSubmission {
  id: number;
  reference_number: string;
  amount: string | number;
  customer: { name: string } | null;
  hp_agreement: { agreement_no: string } | null;
}

interface Remittance {
  id: number;
  reference_number: string;
  remittance_date: string;
  total_amount: string | number;
  method: 'cash_in' | 'bank_transfer';
  collector: RemittanceCollector | null;
  bank: RemittanceBank | null;
  received_at: string | null;
  received_by: { id: number; username: string } | null;
  submissions?: RemittanceSubmission[];
}

interface StatusTotal {
  count: number;
  amount: number;
}

interface RemittanceTotals {
  received: StatusTotal;
  unreceived: StatusTotal;
}

const ZERO_TOTALS: RemittanceTotals = {
  received: { count: 0, amount: 0 },
  unreceived: { count: 0, amount: 0 },
};

type DatePreset = 'all' | 'today' | 'yesterday' | 'this_month' | 'last_month' | 'custom';

const DATE_PRESETS: { key: DatePreset; label: string }[] = [
  { key: 'all', label: 'All dates' },
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'custom', label: 'Custom' },
];

/** yyyy-mm-dd in local time — matches what <input type="date"> reads/writes, so no UTC-shift off-by-one. */
function isoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Day-level precision is still available via "Custom" — these just jump straight to the common ranges. */
function presetRange(preset: DatePreset): { from: string; to: string } {
  const now = new Date();
  if (preset === 'today') {
    const today = isoDate(now);
    return { from: today, to: today };
  }
  if (preset === 'yesterday') {
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const value = isoDate(yesterday);
    return { from: value, to: value };
  }
  if (preset === 'this_month') {
    return {
      from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    };
  }
  if (preset === 'last_month') {
    return {
      from: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
  }
  return { from: '', to: '' };
}

function MethodBadge({ remittance }: { remittance: Remittance }) {
  if (remittance.method === 'bank_transfer') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 ring-1 ring-inset ring-violet-200">
        <Landmark className="h-3.5 w-3.5" />
        Bank Transfer{remittance.bank ? ` · ${remittance.bank.bank_name}` : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
      <Wallet className="h-3.5 w-3.5" />
      Cash In
    </span>
  );
}

export default function DayEndRemittancesPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('hp-recovery', 'can_read');
  const canUpdate = hasPermission('hp-recovery', 'can_update');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [collectorId, setCollectorId] = useState('');
  const [method, setMethod] = useState('');
  const [received, setReceived] = useState<'' | '1' | '0'>('');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  function applyDatePreset(preset: DatePreset) {
    setDatePreset(preset);
    if (preset === 'custom') return; // keeps whatever from/to are already set, just reveals the day pickers
    const range = presetRange(preset);
    setFrom(range.from);
    setTo(range.to);
  }
  const [rows, setRows] = useState<Remittance[]>([]);
  const [totals, setTotals] = useState<RemittanceTotals>(ZERO_TOTALS);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selected, setSelected] = useState<Remittance | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getAll<Collector>('/v1/collectors')
      .then((response) => {
        if (!cancelled) setCollectors(response.data || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!canRead) return;
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (collectorId) query.set('collector_id', collectorId);
      if (method) query.set('method', method);
      if (received) query.set('received', received);
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      const path = query.toString()
        ? `/v1/recovery/admin/day-end?${query}`
        : '/v1/recovery/admin/day-end';
      const response = await api.getAll<Remittance>(path);
      setRows(response.data || []);
      const extra = response as unknown as { totals?: RemittanceTotals };
      setTotals(extra.totals ?? ZERO_TOTALS);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead, collectorId, method, received, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const confirm = useConfirm();

  async function openDetail(row: Remittance) {
    try {
      const response = await api.get<Remittance>(`/v1/recovery/admin/day-end/${row.id}`);
      setSelected(response.data ?? row);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  async function markReceived(row: Remittance) {
    if (
      !(await confirm({
        title: `Mark ${row.reference_number} as received?`,
        message: `Confirms the office has received Rs. ${money(row.total_amount)} from this remittance.`,
        confirmLabel: 'Mark received',
        tone: 'success',
      }))
    )
      return;
    try {
      await api.post(`/v1/recovery/admin/day-end/${row.id}/mark-received`, {});
      setNotice({ type: 'success', text: `${row.reference_number} marked as received.` });
      setSelected(null);
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  async function markUnreceived(row: Remittance) {
    try {
      await api.post(`/v1/recovery/admin/day-end/${row.id}/mark-unreceived`, {});
      setNotice({ type: 'success', text: `${row.reference_number} marked as not yet received.` });
      setSelected(null);
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  const collectorOptions = useMemo(
    () => collectors.map((person) => ({ value: String(person.id), label: person.name })),
    [collectors],
  );

  if (!canRead) {
    return (
      <OperationNotice type="error">
        You do not have permission to view day-end remittances.
      </OperationNotice>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Hire Purchase"
        title="Day End Remittances"
        description="One record per collector per day, declaring how that day's cash collections are coming back to the office — cash in, or a bank transfer. Confirm Received once the office actually has it."
        icon={Banknote}
      />
      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      <section className="grid gap-4 sm:grid-cols-2">
        <OperationMetric
          label="Received"
          value={money(totals.received.amount)}
          help={`${totals.received.count} remittance(s) confirmed`}
          tone="emerald"
        />
        <OperationMetric
          label="Awaiting confirmation"
          value={money(totals.unreceived.amount)}
          help={`${totals.unreceived.count} remittance(s)`}
          tone="amber"
        />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <SearchSelect
            value={collectorId}
            onChange={setCollectorId}
            options={collectorOptions}
            placeholder="All collectors"
            emptyOption="All collectors"
            searchPlaceholder="Search collectors..."
            wrapperClassName="w-64"
          />
          <select
            value={method}
            onChange={(event) => setMethod(event.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
          >
            <option value="">All methods</option>
            <option value="cash_in">Cash In</option>
            <option value="bank_transfer">Bank Transfer</option>
          </select>
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
            {([
              { label: 'All', received: '' },
              { label: 'Received', received: '1' },
              { label: 'Awaiting', received: '0' },
            ] as const).map((filter) => (
              <button
                key={filter.label}
                type="button"
                onClick={() => setReceived(filter.received)}
                className={`rounded-lg px-3 py-1.5 transition ${
                  received === filter.received ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                onClick={() => applyDatePreset(preset.key)}
                className={`rounded-lg px-3 py-1.5 transition ${
                  datePreset === preset.key ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {datePreset === 'custom' && (
            <>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                From
                <input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
                />
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                To
                <input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
                />
              </label>
            </>
          )}
        </div>
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Reference</th>
                <th className="px-5 py-3">Collector</th>
                <th className="px-5 py-3">Method</th>
                <th className="px-5 py-3">Amount</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={6} label="Loading remittances..." />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-14 text-center text-slate-400">
                    No day-end remittances match this view.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDetail(row)}
                        className="font-semibold text-indigo-600 hover:underline"
                      >
                        {row.reference_number}
                      </button>
                      <div className="text-xs text-slate-500">{shortDate(row.remittance_date)}</div>
                    </td>
                    <td className="px-5 py-4">{row.collector?.name ?? '—'}</td>
                    <td className="px-5 py-4">
                      <MethodBadge remittance={row} />
                    </td>
                    <td className="px-5 py-4 font-semibold">{money(row.total_amount)}</td>
                    <td className="px-5 py-4">
                      <StatusPill status={row.received_at ? 'received' : 'pending'} />
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(row)}
                          title="View details"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canUpdate && (
                          row.received_at ? (
                            <button
                              type="button"
                              onClick={() => markUnreceived(row)}
                              title="Mark not yet received"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-rose-700 hover:bg-rose-50"
                            >
                              <XCircle className="h-4 w-4" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => markReceived(row)}
                              title="Mark received"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-emerald-700 hover:bg-emerald-50"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <OperationModal
          title={selected.reference_number}
          description={selected.collector?.name}
          onClose={() => setSelected(null)}
          width="max-w-2xl"
          icon={Banknote}
        >
          <div className="space-y-6 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <StatusPill status={selected.received_at ? 'received' : 'pending'} />
              {canUpdate && (
                <div className="flex gap-2">
                  {selected.received_at ? (
                    <button
                      type="button"
                      onClick={() => markUnreceived(selected)}
                      className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                    >
                      <XCircle className="h-4 w-4" /> Mark not received
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => markReceived(selected)}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Mark received
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <OperationMetric label="Amount" value={money(selected.total_amount)} tone="indigo" />
              <OperationMetric
                label="Method"
                value={selected.method === 'bank_transfer' ? 'Bank Transfer' : 'Cash In'}
                tone={selected.method === 'bank_transfer' ? 'rose' : 'emerald'}
                help={selected.bank?.bank_name}
              />
            </div>

            <section className="overflow-hidden rounded-2xl border border-slate-200">
              <div className="divide-y divide-slate-100 px-5">
                <InfoRow label="Collector" value={selected.collector?.name ?? '—'} />
                <InfoRow label="Date" value={shortDate(selected.remittance_date)} />
                <InfoRow
                  label="Received"
                  value={selected.received_at ? `${shortDate(selected.received_at)} · ${selected.received_by?.username ?? '—'}` : 'Not yet'}
                />
              </div>
            </section>

            {selected.submissions && selected.submissions.length > 0 && (
              <section>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Collections covered ({selected.submissions.length})
                </p>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <div className="divide-y divide-slate-100">
                    {selected.submissions.map((submission) => (
                      <div key={submission.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                        <div>
                          <p className="font-semibold text-slate-900">{submission.reference_number}</p>
                          <p className="text-xs text-slate-500">
                            {submission.customer?.name ?? '—'} · {submission.hp_agreement?.agreement_no ?? '—'}
                          </p>
                        </div>
                        <p className="font-semibold text-slate-900">{money(submission.amount)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        </OperationModal>
      )}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-semibold text-slate-900">{value}</span>
    </div>
  );
}
