'use client';

import { useEffect, useState } from 'react';
import { History, Lock } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney } from '@/lib/finance';
import { reportToday } from '@/lib/reports';
import {
  cashierSessionsApi,
  formatTime,
  toNumber,
  type CashierSession,
  type CashierSessionDetail,
} from '@/lib/cashier-sessions';
import { OperationField, OperationHeader, OperationModal, OperationNotice } from '@/components/operation-ui';
import { TablePagination } from '@/components/table-pagination';

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';
const CARD = 'rounded-2xl border border-slate-200 bg-white shadow-sm';

type Row = CashierSession & Partial<Pick<CashierSessionDetail, 'live_expected_cash'>>;

const firstOfMonth = () => `${reportToday().slice(0, 8)}01`;

export default function CashierSessionsPage() {
  const { user, hasPermission } = useAuth();
  const canRead = hasPermission('cashier-sessions', 'can_read');
  const canForceClose = hasPermission('cashier-sessions', 'can_update');

  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(reportToday());
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [closing, setClosing] = useState<Row | null>(null);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ from, to });
        if (status) params.set('status', status);
        const res = await api.getPage<Row>(`/v1/cashier-sessions?${params.toString()}`, { page, perPage: 25 });
        if (cancelled) return;
        setRows(res.data ?? []);
        setLastPage(res.meta?.last_page ?? 1);
        setTotal(res.meta?.total ?? 0);
      } catch (err) {
        if (!cancelled) setError(getApiErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canRead, from, page, status, to, user, version]);

  if (user && !canRead) {
    return <OperationNotice type="error" popup={false}>Your role doesn&apos;t include cashier session access.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Cashier"
        title="Cashier sessions"
        description={
          canForceClose
            ? 'Every cashier shift in this branch: float handed over, expected and counted cash, and variance.'
            : 'Your cashier shifts: float handed over, expected and counted cash, and variance.'
        }
        icon={History}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-slate-500">
              From
              <input type="date" value={from} max={to} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={INPUT} />
            </label>
            <label className="text-xs font-semibold text-slate-500">
              To
              <input type="date" value={to} min={from} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={INPUT} />
            </label>
            <label className="text-xs font-semibold text-slate-500">
              Status
              <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={INPUT}>
                <option value="">All</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </select>
            </label>
          </div>
        }
      />

      {success && <OperationNotice type="success">{success}</OperationNotice>}
      {error && <OperationNotice type="error">{error}</OperationNotice>}

      <section className={`${CARD} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Session</th>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Cashier</th>
                <th className="px-4 py-2.5">Opened / closed</th>
                <th className="px-4 py-2.5 text-right">Opening float</th>
                <th className="px-4 py-2.5 text-right">Expected</th>
                <th className="px-4 py-2.5 text-right">Counted</th>
                <th className="px-4 py-2.5 text-right">Variance</th>
                <th className="px-4 py-2.5">Status</th>
                {canForceClose && <th className="px-4 py-2.5" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">No cashier sessions in this period.</td></tr>
              ) : (
                rows.map((row) => {
                  const variance = toNumber(row.variance);
                  const openingVariance = toNumber(row.opening_variance);
                  return (
                    <tr key={row.id} className="align-top">
                      <td className="px-4 py-2.5 font-medium">{row.session_no}</td>
                      <td className="px-4 py-2.5">{row.business_date}</td>
                      <td className="px-4 py-2.5">{row.user?.username ?? `#${row.user_id}`}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">
                        {formatTime(row.opened_at)}
                        <br />
                        {row.closed_at ? formatTime(row.closed_at) : '—'}
                        {row.closed_by && row.closed_by !== row.user_id && (
                          <span className="block text-amber-700">Closed by {row.closed_by_user?.username ?? 'manager'}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {financeMoney(row.opening_float_counted)}
                        {Math.abs(openingVariance) > 0.009 && (
                          <span className="block text-xs text-rose-600">diff {financeMoney(openingVariance)}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {financeMoney(row.status === 'open' ? row.live_expected_cash : row.expected_cash)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{row.counted_cash === null ? '—' : financeMoney(row.counted_cash)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums ${Math.abs(variance) > 0.009 ? 'font-semibold text-rose-600' : ''}`}>
                        {row.variance === null ? '—' : financeMoney(variance)}
                      </td>
                      <td className="px-4 py-2.5">
                        <SessionBadge row={row} />
                      </td>
                      {canForceClose && (
                        <td className="px-4 py-2.5 text-right">
                          {row.status === 'open' && (
                            <button
                              type="button"
                              onClick={() => { setSuccess(null); setClosing(row); }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              <Lock className="h-3.5 w-3.5" /> Force close
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination page={page} pageSize={25} pageCount={lastPage} total={total} onPageChange={setPage} disabled={loading} itemLabel="sessions" />
      </section>

      {closing && (
        <ForceCloseModal
          row={closing}
          onClose={() => setClosing(null)}
          onDone={(message) => {
            setClosing(null);
            setSuccess(message);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}

function SessionBadge({ row }: { row: Row }) {
  if (row.status === 'open') {
    return <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">Open</span>;
  }
  const label =
    row.handover_status === 'pending'
      ? 'Awaiting handover'
      : row.handover_status === 'accepted'
        ? 'Handed over'
        : row.handover_status === 'day_closed'
          ? 'Day closed'
          : 'Closed';
  return <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{label}</span>;
}

function ForceCloseModal({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (message: string) => void }) {
  const [detail, setDetail] = useState<CashierSessionDetail | null>(null);
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    cashierSessionsApi
      .show(row.id)
      .then((res) => setDetail(res.data ?? null))
      .catch((err) => setError(getApiErrorMessage(err)));
  }, [row.id]);

  const expected = detail?.live_expected_cash ?? 0;
  const variance = counted === '' ? null : Math.round((Number(counted) - expected) * 100) / 100;
  const hasVariance = variance !== null && Math.abs(variance) > 0.009;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (counted === '') return;
    setSaving(true);
    setError(null);
    try {
      await cashierSessionsApi.close(row.id, Number(counted), notes.trim() || null);
      onDone(`Session ${row.session_no} closed.`);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal
      title={`Force close ${row.session_no}`}
      description={`Close ${row.user?.username ?? 'this cashier'}'s session after counting their drawer.`}
      onClose={onClose}
      width="max-w-lg"
      icon={Lock}
    >
      <form onSubmit={submit} className="space-y-4 p-6">
        <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <p className="text-xs font-semibold text-slate-500">Expected cash</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{detail ? financeMoney(expected) : 'Loading...'}</p>
        </div>
        <OperationField label="Counted cash" required>
          <input type="number" step="0.01" min="0" required autoFocus value={counted} onChange={(e) => setCounted(e.target.value)} className={INPUT} />
        </OperationField>
        {variance !== null && (
          <div className={`rounded-xl p-3 text-sm font-semibold ${hasVariance ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
            {hasVariance ? `Variance: ${financeMoney(variance)}` : 'The cash matches.'}
          </div>
        )}
        <OperationField label="Notes" required={hasVariance}>
          <textarea rows={2} maxLength={1000} required={hasVariance} value={notes} onChange={(e) => setNotes(e.target.value)} className={INPUT} />
        </OperationField>
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || counted === '' || !detail}
            className="rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {saving ? 'Closing...' : 'Close session'}
          </button>
        </div>
      </form>
    </OperationModal>
  );
}
