import type { FinanceBank } from './finance';

export type BankEntryType = 'deposit' | 'withdrawal' | 'transfer';
export type BankDirection = 'in' | 'out' | 'transfer';

export interface BankEntry {
  id: number;
  invoice_no: string;
  date: string;
  entry_type: BankEntryType;
  direction: BankDirection;
  source_type: 'manual' | 'supplier_cheque' | 'customer_cheque';
  source_ref?: string | null;
  bank_detail_id: number;
  to_bank_detail_id?: number | null;
  description?: string | null;
  amount: string | number;
  bank_charges: string | number;
  status: string;
  edit_count: number;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_at?: string | null;
  cleared_date?: string | null;
  reconciliation_id?: number | null;
  UID: string;
  bank_account?: FinanceBank | null;
  to_bank_account?: FinanceBank | null;
  offset_account_code?: string | null;
  offset_account?: { code: string; description: string } | null;
  can_change: boolean;
  change_blockers: string[];
}

export interface BankEntryRevision {
  id: number;
  invoice_no: string;
  revision_no: number;
  action: 'edited' | 'voided';
  reason?: string | null;
  UID?: string | null;
  created_at: string;
  snapshot: {
    date?: string;
    entry_type?: BankEntryType;
    bank?: string | null;
    to_bank?: string | null;
    offset_account_code?: string | null;
    amount?: number;
    bank_charges?: number;
    description?: string | null;
    status?: string;
  };
}

export interface BankBookRow {
  key: string;
  id: number;
  bank_detail_id: number;
  date: string;
  ref: string;
  source: string;
  source_label: string;
  description?: string | null;
  party?: string | null;
  money_in: number;
  money_out: number;
  balance?: number;
  link: string;
  cleared?: boolean;
  cleared_date?: string | null;
  ticked?: boolean;
}

export interface BankBook {
  bank_account: FinanceBank;
  from: string;
  to: string;
  opening_balance: number;
  total_in: number;
  total_out: number;
  closing_balance: number;
  rows: BankBookRow[];
}

export interface BankAccountSummary {
  id: number;
  bank_name: string;
  account_no: string;
  opening_balance: number;
  balance: number;
  period_in: number;
  period_out: number;
  unpresented_cheques_count: number;
  unpresented_cheques_amount: number;
  post_dated_cheques_count: number;
  post_dated_cheques_amount: number;
  last_reconciled: string | null;
}

export interface BankUnassignedRow {
  source: string;
  source_label: string;
  ref: string;
  date: string;
  party: string | null;
  amount: number;
  link: string;
}

export interface BankingSummary {
  from: string;
  to: string;
  accounts: BankAccountSummary[];
  total_balance: number;
  total_in: number;
  total_out: number;
  gl_balance: number;
  unallocated: number;
  /** Card / transfer documents saved without a bank account (they hit GL 1002 but no bank book). */
  unassigned?: BankUnassignedRow[];
  cheques_in_hand_count: number;
  cheques_in_hand_amount: number;
}

export interface BankReconciliation {
  id: number;
  bank_detail_id: number;
  statement_date: string;
  statement_balance: string | number;
  book_balance: string | number;
  difference: string | number;
  status: 'draft' | 'finalized';
  notes?: string | null;
  finalized_by?: string | null;
  finalized_at?: string | null;
  UID?: string | null;
  bank_account?: FinanceBank | null;
}

export interface ReconciliationTotals {
  book_balance: number;
  uncleared_in: number;
  uncleared_out: number;
  cleared_in: number;
  cleared_out: number;
  expected_statement_balance: number;
  statement_balance: number;
  difference: number;
}

export interface ReconciliationView {
  reconciliation: BankReconciliation;
  rows: BankBookRow[];
  totals: ReconciliationTotals;
}

export const firstOfMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
};

export const bankLabel = (bank?: FinanceBank | null) => (bank ? `${bank.bank_name} · ${bank.account_no}` : '—');

/** Download rows as a CSV file (opens in Excel). */
export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escape = (value: string | number | null | undefined) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [header, ...rows].map((row) => row.map(escape).join(',')).join('\r\n');
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
