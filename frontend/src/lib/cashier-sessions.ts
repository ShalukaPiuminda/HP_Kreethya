import { api } from './api';

export type CashierSessionStatus = 'open' | 'closed';
export type HandoverStatus = 'pending' | 'accepted' | 'day_closed' | null;

export interface CashierUserRef {
  id: number;
  username: string;
}

export interface CashierBreakdownRow {
  type: string;
  label: string;
  cash_in: number;
  cash_out: number;
  documents: number;
}

export interface CashierSession {
  id: number;
  session_no: string;
  BC: string;
  user_id: number;
  user?: CashierUserRef | null;
  business_date: string;
  opened_at: string;
  opening_float_expected: string | number;
  opening_float_counted: string | number;
  opening_variance: string | number;
  handover_from_session_id: number | null;
  handover_from?: (CashierSession & { user?: CashierUserRef | null }) | null;
  closed_at: string | null;
  expected_cash: string | number | null;
  counted_cash: string | number | null;
  variance: string | number | null;
  status: CashierSessionStatus;
  handover_status: HandoverStatus;
  opening_notes: string | null;
  closing_notes: string | null;
  closed_by: number | null;
  closed_by_user?: CashierUserRef | null;
}

/** A session with live cash totals (returned by current/show/open/close). */
export interface CashierSessionDetail extends CashierSession {
  cash_in: number;
  cash_out: number;
  live_expected_cash: number;
  breakdown: CashierBreakdownRow[];
}

export interface OpeningFloat {
  amount: number;
  source: 'handover' | 'day_close' | 'none';
  close_date?: string | null;
  session: (CashierSession & { user?: CashierUserRef | null }) | null;
}

export interface CurrentCashierState {
  required: boolean;
  session: CashierSessionDetail | null;
  opening_float: OpeningFloat | null;
  business_date: string;
  day_closed: boolean;
}

export const cashierSessionsApi = {
  current: () => api.get<CurrentCashierState>('/v1/cashier-sessions/current'),
  open: (openingFloatCounted: number, notes: string | null) =>
    api.post<CashierSessionDetail>('/v1/cashier-sessions/open', {
      opening_float_counted: openingFloatCounted,
      notes,
    }),
  close: (id: number, countedCash: number, notes: string | null) =>
    api.post<CashierSessionDetail>(`/v1/cashier-sessions/${id}/close`, {
      counted_cash: countedCash,
      notes,
    }),
  show: (id: number) => api.get<CashierSessionDetail>(`/v1/cashier-sessions/${id}`),
};

export const toNumber = (value: string | number | null | undefined) => Number(value ?? 0) || 0;

export function formatTime(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
