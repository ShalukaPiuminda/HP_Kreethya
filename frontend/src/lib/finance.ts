import { dateInputValue } from './purchases';

export interface AccountCategory {
  id: number;
  name: string;
}

export interface AccountType {
  id: number;
  category_id: number;
  name: string;
  category: AccountCategory;
}

export interface LedgerAccount {
  id: number;
  code: string;
  description: string;
  type_id: number;
  is_active: boolean;
  opening_balance: string | number;
  debit_total?: string | number;
  credit_total?: string | number;
  balance?: string | number;
  nature?: 'debit' | 'credit';
  display_balance?: number;
  balance_side?: 'Dr' | 'Cr' | '';
  is_system?: boolean;
  is_control?: boolean;
  opening_balance_lock?: string | null;
  type: AccountType;
}

export interface FinanceBank {
  id: number;
  bank_name: string;
  account_no: string;
}

export interface FinanceOptions {
  categories: Array<AccountCategory & { types: AccountType[] }>;
  account_types: AccountType[];
  accounts: LedgerAccount[];
  bank_accounts: FinanceBank[];
}

export interface FinanceSummary {
  cash_balance: number;
  bank_balance: number;
  receivables: number;
  payables: number;
  total_debits: number;
  total_credits: number;
  trial_balance_difference: number;
  draft_vouchers: number;
}

export interface Voucher {
  id: number;
  invoice_no: string;
  date: string;
  drcode: string;
  crcode: string;
  description?: string | null;
  amount: string | number;
  status: string;
  payment_method: string;
  cancellation_reason?: string | null;
  bank_detail_id?: number | null;
  edit_count?: number;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_at?: string | null;
  can_edit?: boolean;
  can_delete?: boolean;
  change_blockers?: string[];
  debit_account?: LedgerAccount;
  credit_account?: LedgerAccount;
  bank_account?: FinanceBank | null;
}

export interface Expense {
  id: number;
  Expense_no: string;
  Expense_date: string;
  ExpenseType: string;
  expense_account_code: string;
  Expense_note?: string | null;
  Expense_Amount: string | number;
  payment_method: string;
  bank_detail_id?: number | null;
  status: string;
  edit_count?: number;
  last_edit_reason?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_at?: string | null;
  can_edit?: boolean;
  can_delete?: boolean;
  change_blockers?: string[];
  account?: LedgerAccount;
  bank_account?: FinanceBank | null;
}

export interface JournalLine {
  id?: number;
  line_no?: number;
  account_code: string;
  debit: string | number;
  credit: string | number;
  memo?: string | null;
  account?: { code: string; description: string } | null;
}

export interface JournalEntry {
  id: number;
  jv_no: string;
  date: string;
  narration: string;
  reference?: string | null;
  status: 'draft' | 'posted' | 'void';
  total: string | number;
  edit_count: number;
  posted_by?: string | null;
  posted_at?: string | null;
  last_edit_reason?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_at?: string | null;
  UID?: string | null;
  lines: JournalLine[];
  gl_number?: string | null;
  day_closed?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
  change_blockers?: string[];
}

export interface RegisterEntry {
  key: string;
  date: string;
  trance_type: string;
  trance_no: string;
  source: string;
  source_path: string | null;
  is_manual: boolean;
  is_reversal: boolean;
  total_debit: number;
  total_credit: number;
  balanced: boolean;
  uid?: string | null;
  lines: Array<{ account_code: string; account_name?: string | null; debit: number; credit: number; reference?: string | null }>;
}

export interface LedgerLine {
  id: number;
  date: string;
  trance_type: string;
  trance_no: string;
  /** Branch of the posting; shown when several branches are combined. */
  BC?: string;
  reference?: string | null;
  source: string;
  debit: number;
  credit: number;
  balance: number;
  display_balance: number;
  counterparts: string[];
  uid?: string | null;
}

export interface AccountLedger {
  account: { code: string; description: string; type?: string | null; category?: string | null; nature: 'debit' | 'credit'; is_active: boolean };
  filters: { from: string | null; to: string | null };
  summary: { opening_balance: number; opening_display: number; total_debit: number; total_credit: number; closing_balance: number; closing_display: number };
  rows: LedgerLine[];
}

/** Ledger figure (Dr - Cr) shown as "LKR 1,000.00 Dr" / "LKR 250.00 Cr". */
export function drCr(value: string | number | null | undefined) {
  const amount = Number(value || 0);
  if (Math.abs(amount) < 0.005) return financeMoney(0);
  return `${financeMoney(Math.abs(amount))} ${amount > 0 ? 'Dr' : 'Cr'}`;
}

export const financeToday = () => dateInputValue();

export function financeMoney(value: string | number | null | undefined) {
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    minimumFractionDigits: 2,
  }).format(Number(value || 0));
}

export function financeDate(value: string | null | undefined) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium' }).format(
    new Date(`${value.slice(0, 10)}T00:00:00`)
  );
}
