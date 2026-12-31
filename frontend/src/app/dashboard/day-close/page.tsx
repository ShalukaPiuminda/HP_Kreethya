'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarCheck2 } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney } from '@/lib/finance';
import { type DayEndSection, type DayEndSummary, reportToday } from '@/lib/reports';
import { formatTime, toNumber, type CashierSessionDetail } from '@/lib/cashier-sessions';
import { useConfirm } from '@/components/confirm-dialog';
import {
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationNotice,
} from '@/components/operation-ui';

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';
const CARD = 'rounded-2xl border border-slate-200 bg-white shadow-sm';

export default function DayClosePage() {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('business-day-close', 'can_read');
  const canClose = hasPermission('business-day-close', 'can_create');

  const [date, setDate] = useState(reportToday());
  const [summary, setSummary] = useState<DayEndSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!user || !canRead || !date) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await api.get<DayEndSummary>(`/v1/reports/day-end-summary?date=${date}`);
        if (!cancelled) setSummary(response.data || null);
      } catch (loadError) {
        if (cancelled) return;
        setSummary(null);
        setError(getApiErrorMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canRead, date, user, version]);

  const changeDate = useCallback((value: string) => {
    setDate(value);
    setSummary(null);
    setCounted('');
    setNotes('');
    setSuccess(null);
  }, []);

  // Only show figures that belong to the selected date.
  const day = summary && summary.date === date ? summary : null;
  const closed = day?.closed_record ?? null;
  const beforeLastClose = Boolean(day && !closed && day.last_closed_date && date < day.last_closed_date);
  const unbalanced = Boolean(day && Math.abs(day.trial_balance_difference) > 0.009);
  const variance = day && counted !== '' ? Number(counted) - day.expected_closing : null;
  const openSessions = day?.open_sessions ?? [];
  const cashierSessions = day?.cashier_sessions ?? [];
  const drawerCash = day?.drawer_cash ?? null;

  // Pre-fill the count with what the last cashier counted and handed over.
  useEffect(() => {
    if (drawerCash === null || closed) return;
    const timer = window.setTimeout(() => setCounted((value) => (value === '' ? String(drawerCash) : value)), 0);
    return () => window.clearTimeout(timer);
  }, [drawerCash, closed]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!day || counted === '') return;
    const accepted = await confirm({
      title: `Close business day ${date}?`,
      message: `Counted cash: ${financeMoney(Number(counted))}. Variance: ${financeMoney(variance)}. Once closed, the expected closing cash becomes the next opening balance and this day cannot be closed again.`,
      confirmLabel: 'Close day',
      tone: 'warning',
    });
    if (!accepted) return;
    setSaving(true);
    setError(null);
    try {
      await api.post('/v1/reports/day-end-close', {
        close_date: date,
        counted_cash: Number(counted),
        notes: notes || null,
      });
      setSuccess('Business day closed.');
      setVersion((value) => value + 1);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  if (user && !canRead) {
    return <OperationNotice type="error" popup={false}>Your role doesn&apos;t include business day close access.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <Link href="/dashboard" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to dashboard
      </Link>

      <OperationHeader
        eyebrow="Financial"
        title="Day close"
        description="Review the day's transactions, count the cash, and close the business day."
        icon={CalendarCheck2}
        actions={
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            Business date
            <input
              type="date"
              value={date}
              max={reportToday()}
              disabled={saving}
              onChange={(event) => changeDate(event.target.value)}
              className={INPUT}
            />
          </label>
        }
      />

      {success && <OperationNotice type="success">{success}</OperationNotice>}
      {error && <OperationNotice type="error">{error}</OperationNotice>}

      {!day ? (
        <div className={`${CARD} p-16 text-center text-slate-400`}>
          {loading ? "Loading the day's transactions..." : 'No data to show for this date.'}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <OperationMetric label="Opening cash" value={financeMoney(day.opening_balance)} />
            <OperationMetric label="Cash in" value={financeMoney(day.cash_in)} tone="emerald" />
            <OperationMetric label="Cash out" value={financeMoney(day.cash_out)} tone="rose" />
            <OperationMetric label="Expected closing" value={financeMoney(day.expected_closing)} tone="indigo" />
          </div>

          {unbalanced && (
            <OperationNotice type="error" popup={false}>
              The ledger is out of balance by {financeMoney(day.trial_balance_difference)}. The day cannot be closed.
            </OperationNotice>
          )}
          {!closed && Math.abs(day.unclosed_cash_before) > 0.009 && (
            <OperationNotice type="warning">
              Earlier days that were not closed moved {financeMoney(day.unclosed_cash_before)} in cash. This amount is not
              included in the opening balance. Close earlier days first, oldest first.
            </OperationNotice>
          )}

          {!closed && openSessions.length > 0 && (
            <OperationNotice
              type="error"
              popup={false}
              details={openSessions.map(
                (s) => `${s.username ?? 'Cashier'} — ${s.session_no} (opened ${formatTime(s.opened_at)})`
              )}
              detailLimit={10}
            >
              {openSessions.length} cashier session{openSessions.length === 1 ? ' is' : 's are'} still open. Every cashier must
              close their session before the business day can be closed.
            </OperationNotice>
          )}

          <CashierSessionsTable sessions={cashierSessions} />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {day.sections.map((section) => (
              <a key={section.key} href={`#${section.key}`} className={`${CARD} px-4 py-3 transition hover:border-indigo-300`}>
                <p className="text-xs font-semibold text-slate-500">
                  {section.title} ({section.count})
                </p>
                <p className="mt-1 text-lg font-bold tabular-nums text-slate-950">{financeMoney(section.total)}</p>
              </a>
            ))}
          </div>

          {day.sections.filter((section) => section.count > 0).map((section) => (
            <SectionTable key={section.key} section={section} />
          ))}

          <section className={`${CARD} overflow-hidden`}>
            <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-bold text-slate-950">
              Cash ledger ({day.cash_entries.length})
            </h2>
            {day.cash_entries.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-400">No cash movements on this date.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5">Type</th>
                      <th className="px-5 py-2.5">Reference</th>
                      <th className="px-5 py-2.5">User</th>
                      <th className="px-5 py-2.5 text-right">Cash in</th>
                      <th className="px-5 py-2.5 text-right">Cash out</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {day.cash_entries.map((entry, index) => (
                      <tr key={`${entry.reference}-${index}`}>
                        <td className="px-5 py-2.5 capitalize">{entry.type.replaceAll('_', ' ').toLowerCase()}</td>
                        <td className="px-5 py-2.5 font-medium">{entry.reference}</td>
                        <td className="px-5 py-2.5 text-slate-500">{entry.user}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums">{entry.cash_in ? financeMoney(entry.cash_in) : '—'}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums">{entry.cash_out ? financeMoney(entry.cash_out) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {closed ? (
            <section className={`${CARD} space-y-4 p-5`}>
              <OperationNotice type="success">
                This day is closed{closed.closed_by ? ` by ${closed.closed_by.username}` : ''}.
              </OperationNotice>
              <div className="grid gap-3 sm:grid-cols-3">
                <OperationMetric label="Closing balance" value={financeMoney(closed.closing_balance)} />
                <OperationMetric label="Counted cash" value={financeMoney(closed.counted_cash)} />
                <OperationMetric label="Variance" value={financeMoney(closed.variance)} />
              </div>
              {closed.notes && <p className="text-sm text-slate-600">Notes: {closed.notes}</p>}
            </section>
          ) : beforeLastClose ? (
            <OperationNotice type="warning">
              A later day ({day.last_closed_date}) is already closed, so this date can no longer be closed.
            </OperationNotice>
          ) : !canClose ? (
            <OperationNotice type="warning">Your role can view this day but cannot close it.</OperationNotice>
          ) : (
            <form onSubmit={submit} className={`${CARD} space-y-4 p-5`}>
              <h2 className="text-sm font-bold text-slate-950">Close this day</h2>
              <OperationField label="Counted physical cash" required>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={counted}
                  onChange={(event) => setCounted(event.target.value)}
                  className={INPUT}
                />
              </OperationField>
              {variance !== null && (
                <div
                  className={`rounded-xl p-4 text-sm font-semibold ${
                    Math.abs(variance) > 0.009 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  Cash variance: {financeMoney(variance)}
                </div>
              )}
              <OperationField label="Closing notes">
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  className={INPUT}
                />
              </OperationField>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving || unbalanced || counted === '' || openSessions.length > 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  <CalendarCheck2 className="h-4 w-4" aria-hidden />
                  {saving ? 'Closing...' : 'Close day'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}

function CashierSessionsTable({ sessions }: { sessions: CashierSessionDetail[] }) {
  if (sessions.length === 0) return null;
  return (
    <section className={`${CARD} overflow-hidden`}>
      <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-bold text-slate-950">
        Cashier sessions ({sessions.length})
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
            <tr>
              <th className="px-5 py-2.5">Cashier</th>
              <th className="px-5 py-2.5">Opened / closed</th>
              <th className="px-5 py-2.5 text-right">Opening float</th>
              <th className="px-5 py-2.5 text-right">Expected</th>
              <th className="px-5 py-2.5 text-right">Counted</th>
              <th className="px-5 py-2.5 text-right">Variance</th>
              <th className="px-5 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sessions.map((s) => {
              const variance = toNumber(s.variance);
              return (
                <tr key={s.id}>
                  <td className="px-5 py-2.5 font-medium">
                    {s.user?.username ?? `#${s.user_id}`}
                    <span className="block text-xs font-normal text-slate-500">{s.session_no}</span>
                  </td>
                  <td className="px-5 py-2.5 text-xs text-slate-500">
                    {formatTime(s.opened_at)}
                    <br />
                    {s.closed_at ? formatTime(s.closed_at) : '—'}
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(s.opening_float_counted)}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(s.live_expected_cash)}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{s.counted_cash === null ? '—' : financeMoney(s.counted_cash)}</td>
                  <td className={`px-5 py-2.5 text-right tabular-nums ${Math.abs(variance) > 0.009 ? 'font-semibold text-rose-600' : ''}`}>
                    {s.variance === null ? '—' : financeMoney(variance)}
                  </td>
                  <td className="px-5 py-2.5">
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        s.status === 'open' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {s.status === 'open' ? 'Open' : 'Closed'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SectionTable({ section }: { section: DayEndSection }) {
  return (
    <section id={section.key} className={`${CARD} scroll-mt-4 overflow-hidden`}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <h2 className="text-sm font-bold text-slate-950">
          {section.title} ({section.count})
        </h2>
        <span className="text-sm font-bold tabular-nums text-slate-950">{financeMoney(section.total)}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
            <tr>
              <th className="px-5 py-2.5">Reference</th>
              <th className="px-5 py-2.5">Name</th>
              <th className="px-5 py-2.5">Details</th>
              <th className="px-5 py-2.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {section.rows.map((row) => (
              <tr key={row.reference}>
                <td className="px-5 py-2.5 font-medium">{row.reference}</td>
                <td className="px-5 py-2.5">{row.party || '—'}</td>
                <td className="px-5 py-2.5 text-slate-500">{row.detail || '—'}</td>
                <td className="px-5 py-2.5 text-right tabular-nums">{financeMoney(row.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
