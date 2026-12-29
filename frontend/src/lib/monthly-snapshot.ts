export interface SnapshotExpenseRow {
  code: string | null;
  category: string;
  entries: number;
  amount: number;
}

export interface SnapshotChequeRow {
  id: number;
  cheque_no: string;
  bank: string;
  release_date: string;
  amount: number;
  status: 'pending' | 'passed' | 'returned';
  realized_date: string | null;
  reference: string | null;
}

export interface SnapshotChequeGroup {
  rows: SnapshotChequeRow[];
  total: number;
  by_status: Partial<Record<SnapshotChequeRow['status'], { count: number; amount: number }>>;
}

export interface SnapshotBankRow {
  id: number;
  bank_name: string;
  account_no: string;
  opening: number;
  current: number;
  change: number;
}

export interface SnapshotMovementRow {
  label: string;
  types: string[];
  money_in: number;
  money_out: number;
  net: number;
}

export interface MonthlySnapshotOpening {
  as_of: string;
  period: string;
  captured_on?: string;
  cash_in_hand: number;
  bank_total: number;
  cheques_in_hand: number;
  stock_value: number;
  hp: { due_month: number; due_month_count: number; overdue_carried: number; overdue_carried_count: number };
  credit: { outstanding: number };
  last_month: {
    from: string;
    to: string;
    expenses: SnapshotExpenseRow[];
    expenses_total: number;
    supplier_cheques: SnapshotChequeRow[];
    supplier_cheques_total: number;
    supplier_cheques_by_status: SnapshotChequeGroup['by_status'];
  };
  supplier_cheques_due: SnapshotChequeGroup;
}

export interface MonthlySnapshotDashboard {
  branch: string;
  period: string;
  is_current: boolean;
  snapshot: { id: number; generated_at: string | null; generated_by: string | null; auto: boolean };
  opening: MonthlySnapshotOpening;
  current: {
    as_of: string;
    cash_in_hand: number;
    bank_total: number;
    cheques_in_hand: number;
    stock_value: number | null;
    credit_outstanding: number | null;
  };
  banks: {
    accounts: SnapshotBankRow[];
    unallocated_opening: number;
    unallocated_current: number;
    opening_total: number;
    current_total: number;
  };
  collections: {
    hp: {
      expected: number;
      expected_count: number;
      overdue_carried: number;
      collected: number;
      remaining_due_month: number;
      remaining_count: number;
    };
    credit: {
      opening_outstanding: number;
      collected: number;
      current_outstanding: number | null;
      new_credit_sales: number;
    };
  };
  expenses: {
    last_month: MonthlySnapshotOpening['last_month'] | null;
    this_month: SnapshotExpenseRow[];
    this_month_total: number;
    supplier_cheques_due: SnapshotChequeGroup | null;
    supplier_cheques_this_month: SnapshotChequeGroup;
    /** Earlier-month supplier cheques still pending at the snapshot. */
    carried_cheques: { expected: number; count: number; passed: number; returned: number; pending: number };
  };
  sales: { invoice_sales: number; hp_sales: number };
  movements: { rows: SnapshotMovementRow[]; money_in: number; money_out: number; net: number };
}

export interface MonthlySnapshotPeriod {
  period: string;
  generated_at: string | null;
}

/** "2026-11" for the current month. */
export function currentPeriod(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function periodLabel(period: string): string {
  const [year, month] = period.split('-').map(Number);
  return new Date(year, (month || 1) - 1, 1).toLocaleDateString('en-LK', { month: 'long', year: 'numeric' });
}
