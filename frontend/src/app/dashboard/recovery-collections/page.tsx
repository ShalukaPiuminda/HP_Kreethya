'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Eye, HandCoins, RotateCcw, Search, XCircle } from 'lucide-react';
import {
  LoadingTableRow,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { useConfirm, useConfirmInput } from '@/components/confirm-dialog';
import { api, getApiErrorMessage } from '@/lib/api';
import { money, shortDate } from '@/lib/hp';
import { useAuth } from '@/lib/auth-context';
import type { Collector } from '@/lib/collectors';

interface SubmissionCustomer {
  id: number;
  name: string;
  phone?: string | null;
}

interface SubmissionAgreement {
  id: number;
  agreement_no: string;
}

interface SubmissionUser {
  id: number;
  username: string;
}

interface SubmissionVisit {
  visit_status: 'arrived' | 'location_mismatch' | 'location_unavailable';
  distance_from_customer: string | number | null;
  gps_accuracy: string | number | null;
  arrived_at: string | null;
}

interface Submission {
  id: number;
  reference_number: string;
  amount: string | number;
  submitted_at: string;
  status: 'pending' | 'approved' | 'rejected' | 'reversed';
  rejection_reason: string | null;
  reversal_reason: string | null;
  cash_received_at: string | null;
  customer: SubmissionCustomer | null;
  hp_agreement: SubmissionAgreement | null;
  user: SubmissionUser | null;
  visit: SubmissionVisit | null;
}

interface StatusTotal {
  count: number;
  amount: number;
}

interface SubmissionTotals {
  pending: StatusTotal;
  approved: StatusTotal;
  rejected: StatusTotal;
  reversed: StatusTotal;
  received: StatusTotal;
  unreceived: StatusTotal;
}

const ZERO_TOTALS: SubmissionTotals = {
  pending: { count: 0, amount: 0 },
  approved: { count: 0, amount: 0 },
  rejected: { count: 0, amount: 0 },
  reversed: { count: 0, amount: 0 },
  received: { count: 0, amount: 0 },
  unreceived: { count: 0, amount: 0 },
};

const VISIT_META: Record<string, { label: string; className: string }> = {
  arrived: {
    label: 'Location verified',
    className: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  },
  location_mismatch: {
    label: 'Location mismatch',
    className: 'bg-rose-50 text-rose-700 ring-rose-200',
  },
  location_unavailable: {
    label: 'No registered location',
    className: 'bg-slate-100 text-slate-600 ring-slate-200',
  },
};

/** "827 m away from registered location · ±5 m GPS accuracy" — same wording as the detail modal's "Visit verification" help text. */
function visitDistanceText(visit: SubmissionVisit): string {
  return [
    visit.distance_from_customer != null
      ? `${Math.round(Number(visit.distance_from_customer))} m away from registered location`
      : 'Distance unavailable',
    visit.gps_accuracy != null ? `±${Math.round(Number(visit.gps_accuracy))} m GPS accuracy` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function VisitBadge({ visit }: { visit: SubmissionVisit | null }) {
  const [open, setOpen] = useState(false);
  if (!visit) return <span className="text-xs text-slate-400">—</span>;
  const meta =
    VISIT_META[visit.visit_status] ?? VISIT_META.location_unavailable;

  return (
    <span className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition hover:brightness-95 ${meta.className}`}
      >
        {meta.label}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-20 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600 shadow-lg">
            {visitDistanceText(visit)}
          </div>
        </>
      )}
    </span>
  );
}

export default function RecoveryCollectionsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('hp-recovery', 'can_read');
  const canUpdate = hasPermission('hp-recovery', 'can_update');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [collectorId, setCollectorId] = useState('');
  const [status, setStatus] = useState('');
  const [received, setReceived] = useState<'' | '1' | '0'>('');
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState<Submission[]>([]);
  const [totals, setTotals] = useState<SubmissionTotals>(ZERO_TOTALS);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [selected, setSelected] = useState<Submission | null>(null);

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
      if (status) query.set('status', status);
      if (received) query.set('received', received);
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      const path = query.toString()
        ? `/v1/recovery/admin/submissions?${query}`
        : '/v1/recovery/admin/submissions';
      const response = await api.getAll<Submission>(path);
      setRows(response.data || []);
      const extra = response as unknown as { totals?: SubmissionTotals };
      setTotals(extra.totals ?? ZERO_TOTALS);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead, collectorId, status, received, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const confirm = useConfirm();
  const confirmInput = useConfirmInput();

  async function approveSubmission(row: Submission) {
    if (
      !(await confirm({
        title: `Approve ${row.reference_number}?`,
        message: `Rs. ${money(row.amount)} will be posted to the HP ledger as cash.`,
        confirmLabel: 'Approve',
        tone: 'success',
      }))
    )
      return;
    try {
      await api.post(`/v1/recovery/admin/submissions/${row.id}/approve`, {});
      setNotice({
        type: 'success',
        text: `${row.reference_number} approved and posted.`,
      });
      setSelected(null);
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  async function rejectSubmission(row: Submission) {
    const reason = await confirmInput({
      title: `Reject ${row.reference_number}?`,
      message: 'The collector will be notified with this reason.',
      inputLabel: 'Rejection reason',
      placeholder: 'Why is this collection being rejected?',
      confirmLabel: 'Reject',
      cancelLabel: 'Keep pending',
      tone: 'danger',
      multiline: true,
    });
    if (!reason) return;
    try {
      await api.post(`/v1/recovery/admin/submissions/${row.id}/reject`, {
        reason,
      });
      setNotice({ type: 'success', text: `${row.reference_number} rejected.` });
      setSelected(null);
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  async function reverseSubmission(row: Submission) {
    const reason = await confirmInput({
      title: `Reverse ${row.reference_number}?`,
      message: `This undoes the posted HP payment of Rs. ${money(row.amount)} and reopens the installment. The collector will be notified with this reason.`,
      inputLabel: 'Reversal reason',
      placeholder: 'Why is this collection being reversed?',
      confirmLabel: 'Reverse',
      cancelLabel: 'Keep posted',
      tone: 'danger',
      multiline: true,
    });
    if (!reason) return;
    try {
      await api.post(`/v1/recovery/admin/submissions/${row.id}/reverse`, { reason });
      setNotice({ type: 'success', text: `${row.reference_number} reversed.` });
      setSelected(null);
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  async function toggleCashReceived(row: Submission) {
    const action = row.cash_received_at ? 'mark-unreceived' : 'mark-received';
    try {
      const response = await api.post<Submission>(`/v1/recovery/admin/submissions/${row.id}/${action}`, {});
      if (response.data) {
        setSelected((current) => (current?.id === row.id ? response.data! : current));
      }
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      row.reference_number.toLowerCase().includes(q) ||
      (row.customer?.name ?? '').toLowerCase().includes(q) ||
      (row.hp_agreement?.agreement_no ?? '').toLowerCase().includes(q)
    );
  }, [rows, query]);

  const collectorOptions = useMemo(
    () =>
      collectors.map((person) => ({
        value: String(person.id),
        label: person.name,
      })),
    [collectors],
  );

  if (!canRead) {
    return (
      <OperationNotice type="error">
        You do not have permission to view field collections.
      </OperationNotice>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Hire Purchase"
        title="Field Collections"
        description="Cash collections post to the HP ledger the moment a salesman submits them. Track which ones the office has physically received, and reverse any posted by mistake."
        icon={HandCoins}
      />
      {notice && (
        <OperationNotice type={notice.type}>{notice.text}</OperationNotice>
      )}

      <section className="grid gap-4 sm:grid-cols-4">
        <OperationMetric
          label="Total collection"
          value={money(totals.approved.amount)}
          help={`${totals.approved.count} collection(s) posted`}
          tone="emerald"
        />
        <OperationMetric
          label="Received"
          value={money(totals.received.amount)}
          help={`${totals.received.count} collection(s) · cash handed over`}
          tone="emerald"
        />
        <OperationMetric
          label="Un-received"
          value={money(totals.unreceived.amount)}
          help={`${totals.unreceived.count} collection(s) · cash still owed`}
          tone="amber"
        />
        <OperationMetric
          label="Reversed"
          value={money(totals.reversed.amount)}
          help={`${totals.reversed.count} collection(s)`}
          tone="rose"
        />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search agreement, customer, reference..."
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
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
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="reversed">Reversed</option>
          </select>
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
            {([
              { label: 'All', status: '', received: '' },
              { label: 'Received', status: 'approved', received: '1' },
              { label: 'Un-received', status: 'approved', received: '0' },
              { label: 'Reversed', status: 'reversed', received: '' },
            ] as const).map((filter) => (
              <button
                key={filter.label}
                type="button"
                onClick={() => { setStatus(filter.status); setReceived(filter.received); }}
                className={`rounded-lg px-3 py-1.5 transition ${
                  status === filter.status && received === filter.received ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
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
          {(from || to) && (
            <button
              type="button"
              onClick={() => { setFrom(''); setTo(''); }}
              className="text-xs font-semibold text-slate-500 hover:text-slate-700"
            >
              Clear dates
            </button>
          )}
        </div>
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Reference</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Agreement</th>
                <th className="px-5 py-3">Collector</th>
                <th className="px-5 py-3">Amount</th>
                <th className="px-5 py-3">Visit</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Received</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={9} label="Loading collections..." />
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-5 py-14 text-center text-slate-400"
                  >
                    No collections match this view.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelected(row)}
                        className="font-semibold text-indigo-600 hover:underline"
                      >
                        {row.reference_number}
                      </button>
                      <div className="text-xs text-slate-500">
                        {shortDate(row.submitted_at)}
                      </div>
                    </td>
                    <td className="px-5 py-4">{row.customer?.name ?? '—'}</td>
                    <td className="px-5 py-4">
                      {row.hp_agreement?.agreement_no ?? '—'}
                    </td>
                    <td className="px-5 py-4">{row.user?.username ?? '—'}</td>
                    <td className="px-5 py-4 font-semibold">
                      {money(row.amount)}
                    </td>
                    <td className="px-5 py-4">
                      <VisitBadge visit={row.visit} />
                    </td>
                    <td className="px-5 py-4">
                      <StatusPill status={row.status} />
                    </td>
                    <td className="px-5 py-4">
                      {row.status === 'approved' ? (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
                          <input
                            type="checkbox"
                            checked={Boolean(row.cash_received_at)}
                            onChange={() => canUpdate && toggleCashReceived(row)}
                            disabled={!canUpdate}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          {row.cash_received_at ? shortDate(row.cash_received_at) : 'Not yet'}
                        </label>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setSelected(row)}
                          title="View details"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {row.status === 'pending' && canUpdate && (
                          <>
                            <button
                              type="button"
                              onClick={() => approveSubmission(row)}
                              title="Approve & post"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-emerald-700 hover:bg-emerald-50"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => rejectSubmission(row)}
                              title="Reject"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-rose-700 hover:bg-rose-50"
                            >
                              <XCircle className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        {row.status === 'approved' && canUpdate && (
                          <button
                            type="button"
                            onClick={() => reverseSubmission(row)}
                            title="Reverse"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-rose-700 hover:bg-rose-50"
                          >
                            <RotateCcw className="h-4 w-4" />
                          </button>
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
          description={selected.customer?.name}
          onClose={() => setSelected(null)}
          width="max-w-2xl"
          icon={HandCoins}
        >
          <div className="space-y-6 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <StatusPill status={selected.status} />
              {selected.status === 'pending' && canUpdate && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => rejectSubmission(selected)}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                  >
                    <XCircle className="h-4 w-4" /> Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => approveSubmission(selected)}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Approve &amp; post
                  </button>
                </div>
              )}
              {selected.status === 'approved' && canUpdate && (
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
                    <input
                      type="checkbox"
                      checked={Boolean(selected.cash_received_at)}
                      onChange={() => toggleCashReceived(selected)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    Cash received
                  </label>
                  <button
                    type="button"
                    onClick={() => reverseSubmission(selected)}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                  >
                    <RotateCcw className="h-4 w-4" /> Reverse
                  </button>
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <OperationMetric
                label="Amount"
                value={money(selected.amount)}
                tone="indigo"
              />
              <OperationMetric
                label="Visit verification"
                value={visitMetaFor(selected.visit).label}
                tone={visitMetaFor(selected.visit).tone}
                help={
                  selected.visit
                    ? [
                        selected.visit.distance_from_customer != null
                          ? `${Math.round(Number(selected.visit.distance_from_customer))} m away`
                          : 'Distance unavailable',
                        selected.visit.gps_accuracy != null
                          ? `±${Math.round(Number(selected.visit.gps_accuracy))} m accuracy`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : undefined
                }
              />
            </div>

            <section className="overflow-hidden rounded-2xl border border-slate-200">
              <div className="divide-y divide-slate-100 px-5">
                <InfoRow
                  label="Customer"
                  value={selected.customer?.name ?? '—'}
                />
                <InfoRow
                  label="Phone"
                  value={selected.customer?.phone ?? '—'}
                />
                <InfoRow
                  label="Agreement"
                  value={selected.hp_agreement?.agreement_no ?? '—'}
                />
                <InfoRow
                  label="Collected by"
                  value={selected.user?.username ?? '—'}
                />
                <InfoRow
                  label="Submitted"
                  value={shortDate(selected.submitted_at)}
                />
              </div>
            </section>

            {selected.status === 'rejected' && selected.rejection_reason && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-rose-500">
                  Rejection reason
                </p>
                {selected.rejection_reason}
              </div>
            )}

            {selected.status === 'reversed' && selected.reversal_reason && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-rose-500">
                  Reversal reason
                </p>
                {selected.reversal_reason}
              </div>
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

function visitMetaFor(visit: SubmissionVisit | null): {
  label: string;
  tone: 'emerald' | 'rose' | 'slate';
} {
  if (!visit) return { label: 'No visit recorded', tone: 'slate' };
  if (visit.visit_status === 'arrived')
    return { label: 'Location verified', tone: 'emerald' };
  if (visit.visit_status === 'location_mismatch')
    return { label: 'Location mismatch', tone: 'rose' };
  return { label: 'No registered location', tone: 'slate' };
}
