import type { LetterheadParty } from '@/components/letterhead';
import type { StockItem } from '@/lib/inventory';
import type { ArrearsRow } from '@/lib/reminder-letters';

export const HP_SEIZURE_MODULE = 'hp-seizure';
export const HP_RESCHEDULE_MODULE = 'hp-reschedule';

export type SeizureStatus = 'ordered' | 'collected' | 'cancelled';

/** Whether collected goods are still in the shop (plain items without batch/serial cannot be told apart). */
export type SeizedStockStatus = 'in_stock' | 'sold' | 'untracked';

export const STOCK_STATUS_LABELS: Record<SeizedStockStatus, string> = {
  in_stock: 'In stock',
  sold: 'Sold',
  untracked: 'Not tracked',
};

export interface SeizureDetail {
  id: number;
  seizure_no: string;
  hp_detail_id: number | null;
  item_code: string;
  item_description: string | null;
  original_batch_no: string | null;
  new_batch_no: string | null;
  serial_numbers: string[] | null;
  qty: number;
  original_unit_price: string | number;
  purchase_value: string | number;
  resale_price: string | number;
  condition_note: string | null;
  stock_status?: SeizedStockStatus;
  qty_in_stock?: number | null;
}

export interface Seizure {
  id: number;
  seizure_no: string;
  invoice_no: string;
  agreement_no: string | null;
  customer_code: string | null;
  customer_name: string | null;
  order_date: string;
  reason: string | null;
  collector_name: string | null;
  status: SeizureStatus;
  outstanding_at_order: string | number;
  collected_date: string | null;
  store_id: number | null;
  store?: { id: number; name: string } | null;
  outstanding_at_seizure: string | number;
  purchase_value_total: string | number;
  resale_value_total: string | number;
  written_off_amount: string | number;
  collection_note: string | null;
  cancelled_date: string | null;
  cancel_reason: string | null;
  print_count: number;
  UID: string | null;
  details: SeizureDetail[];
  stock_status?: SeizedStockStatus;
  agreement?: {
    id: number;
    invoice_no: string;
    status: string;
    outstanding_amount: string | number;
    down_payment_outstanding: string | number;
    customer_phone: string | null;
    customer_nic: string | null;
    customer_address: string | null;
  } | null;
}

export interface SeizureList {
  candidates: ArrearsRow[];
  orders: Seizure[];
  seized: Seizure[];
  stores: { id: number; name: string }[];
  summary: {
    candidates: number;
    seizure_ready: number;
    orders: number;
    orders_outstanding: number;
    seized: number;
    seized_in_stock: number;
    written_off: number;
  };
}

export interface SeizurePrint {
  seizure: Seizure;
  agreement: {
    id: number;
    invoice_no: string;
    agreement_no: string;
    invoice_date: string;
    customer_code: string;
    customer_name: string;
    customer_nic: string | null;
    customer_phone: string | null;
    customer_address: string | null;
    contract_amount: string | number;
    paid_amount: string | number;
    outstanding_amount: string | number;
    down_payment_outstanding: string | number;
    instalment: string | number;
    status: string;
  };
  arrears: {
    overdue_installments: number;
    arrears_amount: number;
    penalty_amount: number;
    oldest_due_date: string;
    days_overdue: number;
  } | null;
  guarantors: { Code: string; name: string; NIC: string | null; phone: string | null; address: string | null }[];
  company: LetterheadParty;
  branch: LetterheadParty;
}

/** Response of POST /v1/hp/{id}/reschedule/preview. */
export interface ReschedulePreview {
  balance: number;
  installment_outstanding: number;
  down_payment_outstanding: number;
  unpaid_penalty: number;
  calculation: {
    principal: number;
    interest_amount: number;
    document_charge: number;
    document_charge_in_capital: boolean;
    rounding_adjustment: number;
    gross_hp_amount: number;
    installment_monthly: number;
    no_of_installments: number;
  };
}

/** Seizure number(s) behind a sale line's chosen batch or serials: repossessed goods being sold again. */
export function lineSeizureNos(item: StockItem | undefined, batchNo: string, serialNumbers: string[]): string[] {
  if (!item) return [];
  const numbers = new Set<string>();
  const batch = item.batches.find((candidate) => candidate.batch_no === batchNo && candidate.seizure_no);
  if (batch?.seizure_no) numbers.add(batch.seizure_no);
  for (const serial of item.available_serials) {
    if (serial.seizure_no && serialNumbers.includes(serial.serial_no)) numbers.add(serial.seizure_no);
  }
  return [...numbers];
}

/** Whether a store holds any repossessed units of the item (for the item dropdown tag). */
export function hasSeizedStock(item: StockItem, storeId: number): boolean {
  return item.batches.some((batch) => batch.store_id === storeId && batch.qty_in_hand > 0 && Boolean(batch.seizure_no))
    || item.available_serials.some((serial) => serial.store_id === storeId && Boolean(serial.seizure_no));
}

/** Option styling for a seized batch / serial in a SearchSelect. */
export const seizedOption = (seizureNo: string | null | undefined) =>
  seizureNo ? { highlight: true, tag: 'Seized' } : {};

export const seizurePrintPath = (seizureNo: string) =>
  `/dashboard/hp-seizures/print/${encodeURIComponent(seizureNo)}`;

export const seizureApiPath = (seizureNo: string, action = '') =>
  `/v1/hp-seizures/${encodeURIComponent(seizureNo)}${action ? `/${action}` : ''}`;

/** Outstanding still owed on the agreement behind an open order. */
export const orderOutstanding = (seizure: Seizure) =>
  Number(seizure.agreement?.outstanding_amount || 0) + Number(seizure.agreement?.down_payment_outstanding || 0);
