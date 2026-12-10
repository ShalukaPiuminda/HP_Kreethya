import type { ChequeBankKey } from '@/lib/print-design/types';

export type ChequeStatus = 'pending' | 'passed' | 'returned';
export type ChequeType = 'customer' | 'supplier';

export interface ChequeBankAccount {
  id: number;
  bank_name: string;
  account_no: string;
}

export interface ChequeHistory {
  id: number;
  from_status: ChequeStatus | null;
  to_status: ChequeStatus;
  action_date: string;
  reason: string | null;
  UID: string;
  created_at: string;
  bank_account?: ChequeBankAccount | null;
}

export interface ChequeRecord {
  id: number;
  trans_no: string;
  trans_type: string;
  bank: string;
  branch_code: string;
  cheques_no: string;
  acc_no: string;
  due_date?: string;
  release_date?: string;
  amount: string | number;
  status: ChequeStatus;
  realized_date: string | null;
  return_reason: string | null;
  status_changed_at: string | null;
  bank_account?: ChequeBankAccount | null;
  history: ChequeHistory[];
  /** Supplier cheques: who the cheque is written to. */
  payee?: string | null;
  /** Supplier cheques: our bank account the cheque is drawn on (selects the print layout). */
  source_bank_detail_id?: number | null;
}

/** What the cheque print page needs for one supplier cheque. */
export interface SupplierChequePrint {
  id: number;
  trans_type: string;
  trans_no: string;
  cheques_no: string;
  release_date: string | null;
  amount: number;
  status: string;
  bank: string;
  acc_no: string;
  source_bank_detail_id: number | null;
  payee: string;
}

/** Print page for a supplier cheque, or (without an id) for a one-off manual cheque. */
export const chequePrintHref = (id: number) => `/dashboard/print-cheques/print?cheque=${id}`;

/** Layout key for the bank account a cheque is drawn on; the server falls back to the default layout. */
export const chequeLayoutKey = (bankDetailId: number | string | null | undefined): 'cheque' | ChequeBankKey =>
  bankDetailId && /^\d+$/.test(String(bankDetailId)) ? `cheque_bank_${Number(bankDetailId)}` : 'cheque';

export interface ChequeStatusSummary {
  pending_count: number;
  pending_amount: number;
  passed_count: number;
  passed_amount: number;
  returned_count: number;
  returned_amount: number;
}

export interface ChequeSummary {
  customer: ChequeStatusSummary;
  supplier: ChequeStatusSummary;
  net_bank_impact: number;
  bank_accounts: ChequeBankAccount[];
}
