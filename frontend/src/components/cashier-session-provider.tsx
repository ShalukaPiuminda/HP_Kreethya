'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { CalendarCheck2, LogOut, Wallet } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { getApiErrorMessage } from '@/lib/api';
import { financeMoney } from '@/lib/finance';
import {
  cashierSessionsApi,
  formatTime,
  type CashierSessionDetail,
  type CurrentCashierState,
} from '@/lib/cashier-sessions';
import { OperationField, OperationNotice } from '@/components/operation-ui';

interface CashierSessionContextValue {
  /** The signed-in user takes cash and must work inside a session. */
  isCashier: boolean;
  session: CashierSessionDetail | null;
  state: CurrentCashierState | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const CashierSessionContext = createContext<CashierSessionContextValue>({
  isCashier: false,
  session: null,
  state: null,
  loading: false,
  refresh: async () => {},
});

export function useCashierSession() {
  return useContext(CashierSessionContext);
}

const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm';

/** Strip showing the open cashier session. Renders nothing without an open session. */
export function CashierSessionBanner({ className = '' }: { className?: string }) {
  const { session } = useCashierSession();
  if (!session) return null;

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-emerald-50/95 px-4 py-2 text-sm shadow-sm ring-1 ring-emerald-200 backdrop-blur-sm print:hidden ${className}`}
    >
      <span className="inline-flex items-center gap-2 font-semibold text-emerald-800">
        <Wallet className="h-4 w-4" aria-hidden />
        Cashier open since{' '}
        {new Date(session.opened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="text-emerald-700">
        {session.session_no} · Expected cash {financeMoney(session.live_expected_cash)}
      </span>
      <Link
        href="/dashboard/cashier-close"
        className="ml-auto rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200 transition hover:bg-emerald-100"
      >
        Close cashier
      </Link>
    </div>
  );
}

/**
 * Loads the signed-in cashier's session. A cashier without an open session sees a blocking
 * "Open cashier" dialog straight after login, where they count and accept the handed-over float.
 */
export function CashierSessionProvider({ children }: { children: React.ReactNode }) {
  const { user, isSuperAdmin, isDeveloper, hasPermission } = useAuth();
  const canUse = !!user && hasPermission('cashier-sessions', 'can_read');
  const mustOpen = !!user && !isSuperAdmin && !isDeveloper && hasPermission('cashier-sessions', 'can_create');

  const [state, setState] = useState<CurrentCashierState | null>(null);
  const [loading, setLoading] = useState(false);
  // Refresh on navigation so the live expected cash follows the payments just taken.
  const pathname = usePathname();

  const refresh = useCallback(async () => {
    if (!canUse) {
      setState(null);
      return;
    }
    setLoading(true);
    try {
      const res = await cashierSessionsApi.current();
      setState(res.data ?? null);
    } catch {
      setState(null);
    } finally {
      setLoading(false);
    }
  }, [canUse]);

  useEffect(() => {
    const timer = window.setTimeout(refresh, 0);
    return () => window.clearTimeout(timer);
  }, [refresh, user?.id, pathname]);

  const session = state?.session ?? null;
  // The last cashier closes their session and then the business day, so those two pages stay
  // reachable without an open session (neither takes cash).
  const exempt = pathname === '/dashboard/day-close' || pathname === '/dashboard/cashier-close';
  const showGate = mustOpen && !exempt && !!state && state.required && !session;

  return (
    <CashierSessionContext.Provider value={{ isCashier: mustOpen, session, state, loading, refresh }}>
      {children}
      {showGate && state && <OpenCashierDialog state={state} onOpened={refresh} />}
    </CashierSessionContext.Provider>
  );
}

function OpenCashierDialog({ state, onOpened }: { state: CurrentCashierState; onOpened: () => Promise<void> }) {
  const { user, logout, hasPermission } = useAuth();
  const canCloseDay = hasPermission('business-day-close', 'can_create');
  const float = state.opening_float;
  const expected = float?.amount ?? 0;
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const variance = counted === '' ? null : Math.round((Number(counted) - expected) * 100) / 100;
  const hasVariance = variance !== null && Math.abs(variance) > 0.009;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (counted === '') return;
    setSaving(true);
    setError(null);
    try {
      await cashierSessionsApi.open(Number(counted), notes.trim() || null);
      await onOpened();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const source =
    float?.source === 'handover' && float.session
      ? `Handed over by ${float.session.user?.username ?? 'the previous cashier'} at ${formatTime(float.session.closed_at)}`
      : float?.source === 'day_close'
        ? `Cash carried forward from the business day close on ${float.close_date}`
        : 'No previous cash handover was found';

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm print:hidden">
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-label="Open cashier"
        className="w-full max-w-lg space-y-5 rounded-3xl bg-white p-6 shadow-2xl"
      >
        <div className="flex items-start gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-100">
            <Wallet className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-slate-950">Open cashier</h2>
            <p className="mt-1 text-sm text-slate-500">
              Hi {user?.username}, count the cash in the drawer and confirm it to start your session for{' '}
              {state.business_date}.
            </p>
          </div>
        </div>

        {state.day_closed ? (
          <OperationNotice type="warning">
            The business day {state.business_date} is already closed. A cashier session cannot be opened until the next day.
          </OperationNotice>
        ) : (
          <>
            <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
              <p className="text-xs font-semibold text-slate-500">{source}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-950">{financeMoney(expected)}</p>
            </div>

            <OperationField label="Cash you counted" required>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                autoFocus
                value={counted}
                onChange={(event) => setCounted(event.target.value)}
                className={INPUT}
              />
            </OperationField>

            {variance !== null && (
              <div
                className={`rounded-xl p-3 text-sm font-semibold ${
                  hasVariance ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {hasVariance ? `Difference: ${financeMoney(variance)}. Add a note explaining it.` : 'The cash matches.'}
              </div>
            )}

            <OperationField label="Notes" required={hasVariance}>
              <textarea
                rows={2}
                maxLength={1000}
                required={hasVariance}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                className={INPUT}
              />
            </OperationField>
          </>
        )}

        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => logout()}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
          {canCloseDay && !state.day_closed && (
            <Link
              href="/dashboard/day-close"
              className="inline-flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50"
            >
              <CalendarCheck2 className="h-4 w-4" /> Close business day
            </Link>
          )}
          {!state.day_closed && (
            <button
              type="submit"
              disabled={saving || counted === ''}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Wallet className="h-4 w-4" />
              {saving ? 'Opening...' : 'Accept & open cashier'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
