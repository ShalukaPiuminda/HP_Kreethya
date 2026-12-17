import type { LetterheadParty } from '@/components/letterhead';
import type { SeizedUnit, SeizureFinancials, StockItem } from '@/lib/inventory';
import type { ArrearsRow } from '@/lib/reminder-letters';

export const HP_SEIZURE_MODULE = 'hp-seizure';
export const HP_RESCHEDULE_MODULE = 'hp-reschedule';

export type SeizureStatus = 'ordered' | 'collected' | 'cancelled';

/** Whether collected goods are still in the shop. */
export type SeizedStockStatus = 'in_stock' | 'partly_sold' | 'sold';

export const STOCK_STATUS_LABELS: Record<SeizedStockStatus, string> = {
  in_stock: 'In stock',
  partly_sold: 'Partly sold',
  sold: 'Sold',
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
  sold_qty?: number;
  serials_in_stock?: string[];
  /** Invoices / agreements that sold this unit again. */
  sold_on?: { doc: string; type: string | null; date: string | null; qty: number }[];
  /** The item's prices today (batch by batch for batch items), to compare with the seized values. */
  current_prices?: ItemCurrentPrices | null;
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
  collector_id?: number | null;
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
  /** Agreement figures: frozen at collection, or as they stand today for an open order. */
  financials?: SeizureFinancials | null;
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
    interest_base: number;
    interest_amount: number;
    interest_on_document_charge: boolean;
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

export type { SeizedUnit, SeizureFinancials };

/**
 * Seized units of an item in a store. Batch / serial units are found from the chosen batch or
 * serials; plain items only when the line names the unit.
 */
export function storeSeizedUnits(item: StockItem | undefined, storeId: string | number): SeizedUnit[] {
  if (!item?.seized_units?.length || !storeId) return [];
  return item.seized_units.filter((unit) => unit.store_id === Number(storeId) && unit.qty_available > 0);
}

/** The seized unit a sale line is taking, if any. */
export function lineSeizedUnit(
  item: StockItem | undefined,
  storeId: string | number,
  batchNo: string,
  serialNumbers: string[],
  seizureDetailId: string
): SeizedUnit | undefined {
  const units = storeSeizedUnits(item, storeId);
  if (units.length === 0) return undefined;
  if (seizureDetailId) {
    const chosen = units.find((unit) => String(unit.seizure_detail_id) === seizureDetailId);
    if (chosen) return chosen;
  }
  if (item?.is_batch && batchNo) return units.find((unit) => unit.batch_no === batchNo);
  if (item?.is_serialized && serialNumbers.length) {
    return units.find((unit) => unit.serial_numbers.some((serial) => serialNumbers.includes(serial)));
  }
  return undefined;
}

/** Label for a seized unit in the line's "Seized unit" picker. */
export const seizedUnitLabel = (unit: SeizedUnit) =>
  `${unit.seizure_no}${unit.info.agreement_no ? ` · ${unit.info.agreement_no}` : ''}`;

/** Item master prices, and for batch items every batch in stock with its own prices. */
export interface ItemCurrentPrices {
  is_serialized?: boolean;
  is_batch: boolean;
  standard_purchase_price: number;
  standard_sales_price: number;
  batches: {
    batch_no: string;
    store_name: string | null;
    purchase_price: number;
    sales_price: number;
    qty_in_hand: number;
    /** Set when the batch holds seized goods. */
    seizure_no: string | null;
  }[];
}
