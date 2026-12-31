'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarCheck2, LogOut, Printer, Wallet } from 'lucide-react';
import { getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney } from '@/lib/finance';
import { cashierSessionsApi, formatTime, toNumber, type CashierSessionDetail } from '@/lib/cashier-sessions';
import { useCashierSession } from '@/components/cashier-session-provider';
import { useConfirm } from '@/components/confirm-dialog';
import { OperationField, OperationHeader, OperationMetric, OperationNotice } from '@/components/operation-ui';

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';
const CARD = 'rounded-2xl border border-slate-200 bg-white shadow-sm';

export default function CashierClosePage() {
  const { user, hasPermission, logout } = useAuth();
  const { session, loading, refresh } = useCashierSession();
  const confirm = useConfirm();
  const canCloseDay = hasPermission('business-day-close', 'can_create');

  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState<CashierSessionDetail | null>(null);

  if (user && !hasPermission('cashier-sessions', 'can_create')) {
    return <OperationNotice type="error" popup={false}>Your role doesn&apos;t take cash in a cashier session.</OperationNotice>;
  }

  const expected = session?.live_expected_cash ?? 0;
  const variance = counted === '' ? null : Math.round((Number(counted) - expected) * 100) / 100;
  const hasVariance = variance !== null && Math.abs(variance) > 0.009;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!session || counted === '') return;
    const accepted = await confirm({
      title: 'Close your cashier session?',
      message: `Expected ${financeMoney(expected)}, counted ${financeMoney(Number(counted))}, variance ${financeMoney(
        variance
      )}. After closing you cannot take more cash until you open a new session. The counted cash is handed over to the next cashier.`,
      confirmLabel: 'Close cashier',
      tone: 'warning',
    });
    if (!accepted) return;

    setSaving(true);
    setError(null);
    try {
      const res = await cashierSessionsApi.close(session.id, Number(counted), notes.trim() || null);
      setClosed(res.data ?? null);
      void refresh();
      setCounted('');
      setNotes('');
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  // After closing: show the slip, then hand over or close the day.
  if (closed) {
    return (
      <div className="space-y-6">
        <div className="space-y-6 print:hidden">
          <OperationHeader
            eyebrow="Cashier"
            title="Cashier session closed"
            description="Hand the counted cash to the next cashier. They will confirm it when they sign in."
            icon={Wallet}
          />
          <OperationNotice type="success">
            Session {closed.session_no} is closed. {financeMoney(closed.counted_cash)} is ready to hand over.
          </OperationNotice>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-4 w-4" /> Print closing slip
            </button>
            {canCloseDay && (
              <Link
                href="/dashboard/day-close"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                <CalendarCheck2 className="h-4 w-4" /> Close business day (last cashier)
              </Link>
            )}
            <button
              type="button"
              onClick={async () => {
                await refresh();
                logout();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700"
            >
              <LogOut className="h-4 w-4" /> Sign out &amp; hand over
            </button>
          </div>
        </div>
        <ClosingSlip session={closed} cashier={user?.username ?? ''} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Cashier"
        title="Close cashier"
        description="Count the cash in your drawer and close your session before handing over to the next cashier."
        icon={Wallet}
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      {!session ? (
        <div className={`${CARD} p-16 text-center text-slate-400`}>
          {loading ? 'Loading your cashier session...' : 'You have no open cashier session.'}
        </div>
      ) : (
        <>
          <p className="text-sm text-slate-500">
            Session <span className="font-semibold text-slate-800">{session.session_no}</span> · opened{' '}
            {formatTime(session.opened_at)} · business date {session.business_date}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <OperationMetric label="Opening float" value={financeMoney(session.opening_float_counted)} />
            <OperationMetric label="Cash in" value={financeMoney(session.cash_in)} tone="emerald" />
            <OperationMetric label="Cash out" value={financeMoney(session.cash_out)} tone="rose" />
            <OperationMetric label="Expected cash" value={financeMoney(expected)} tone="indigo" />
          </div>

          <BreakdownTable session={session} />

          <form onSubmit={submit} className={`${CARD} space-y-4 p-5`}>
            <h2 className="text-sm font-bold text-slate-950">Count your cash</h2>
            <OperationField label="Counted cash in drawer" required>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={counted}
                onChange={(event) => setCounted(event.target.value)}
                className={INPUT}
              />
            </OperationField>
            {variance !== null && (
              <div
                className={`rounded-xl p-4 text-sm font-semibold ${
                  hasVariance ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {hasVariance ? `Variance: ${financeMoney(variance)}. Add a note explaining it.` : 'The cash matches.'}
              </div>
            )}
            <OperationField label="Closing notes" required={hasVariance}>
              <textarea
                rows={3}
                maxLength={1000}
                required={hasVariance}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                className={INPUT}
              />
            </OperationField>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving || counted === ''}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <Wallet className="h-4 w-4" />
                {saving ? 'Closing...' : 'Close cashier'}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

function BreakdownTable({ session }: { session: CashierSessionDetail }) {
  return (
    <section className={`${CARD} overflow-hidden`}>
      <h2 className="border-b border-slate-200 px-5 py-3 text-sm font-bold text-slate-950">Cash movements in this session</h2>
      {session.breakdown.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-400">No cash taken or paid out yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-5 py-2.5">Type</th>
                <th className="px-5 py-2.5 text-right">Documents</th>
                <th className="px-5 py-2.5 text-right">Cash in</th>
                <th className="px-5 py-2.5 text-right">Cash out</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {session.breakdown.map((row) => (
                <tr key={row.type}>
                  <td className="px-5 py-2.5">{row.label}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{row.documents}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{row.cash_in ? financeMoney(row.cash_in) : '—'}</td>
                  <td className="px-5 py-2.5 text-right tabular-nums">{row.cash_out ? financeMoney(row.cash_out) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Printed when the cashier closes; hidden on screen. */
function ClosingSlip({ session, cashier }: { session: CashierSessionDetail; cashier: string }) {
  const rows: [string, string][] = [
    ['Session', session.session_no],
    ['Cashier', session.user?.username ?? cashier],
    ['Business date', session.business_date],
    ['Opened', formatTime(session.opened_at)],
    ['Closed', formatTime(session.closed_at)],
    ['Opening float', financeMoney(session.opening_float_counted)],
    ['Cash in', financeMoney(session.cash_in)],
    ['Cash out', financeMoney(session.cash_out)],
    ['Expected cash', financeMoney(session.expected_cash)],
    ['Counted cash', financeMoney(session.counted_cash)],
    ['Variance', financeMoney(toNumber(session.variance))],
  ];

  return (
    <div className="hidden print:block">
      <h1 className="text-lg font-bold">Cashier closing slip</h1>
      <table className="mt-3 w-full text-sm">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label} className="border-b border-slate-200">
              <td className="py-1.5 pr-4 font-semibold">{label}</td>
              <td className="py-1.5 text-right tabular-nums">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {session.breakdown.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-400 text-left">
              <th className="py-1.5">Type</th>
              <th className="py-1.5 text-right">In</th>
              <th className="py-1.5 text-right">Out</th>
            </tr>
          </thead>
          <tbody>
            {session.breakdown.map((row) => (
              <tr key={row.type} className="border-b border-slate-200">
                <td className="py-1.5">{row.label}</td>
                <td className="py-1.5 text-right tabular-nums">{financeMoney(row.cash_in)}</td>
                <td className="py-1.5 text-right tabular-nums">{financeMoney(row.cash_out)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {session.closing_notes && <p className="mt-3 text-sm">Notes: {session.closing_notes}</p>}
      <div className="mt-12 grid grid-cols-2 gap-8 text-center text-xs">
        <p className="border-t border-slate-500 pt-1">Handed over by</p>
        <p className="border-t border-slate-500 pt-1">Received by</p>
      </div>
    </div>
  );
}
