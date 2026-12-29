export interface Store {
  id: number;
  name: string;
  location: string | null;
}

export interface StockStore {
  store_id: number;
  store_name: string;
  location: string | null;
  qty_in_hand: number;
}

export interface StockBatch {
  id: number;
  batch_no: string;
  store_id: number;
  store_name: string;
  purchase_price: number;
  sales_price: number;
  wholesale_price?: number | null;
  retail_min_qty?: number | null;
  retail_max_qty?: number | null;
  retail_min_price?: number | null;
  retail_max_price?: number | null;
  wholesale_min_qty?: number | null;
  wholesale_max_qty?: number | null;
  wholesale_min_price?: number | null;
  wholesale_max_price?: number | null;
  qty_in_hand: number;
  stock_value: number;
  /** Set when the batch holds goods repossessed from an HP customer. */
  seizure_no?: string | null;
}

/** Where a seized (repossessed) agreement stood: frozen when the goods were collected. */
export interface SeizureFinancials {
  invoice_date: string | null;
  net_amount: number;
  contract_amount: number;
  down_payment: number;
  down_payment_outstanding: number;
  document_charge: number;
  hp_amount: number;
  monthly_instalment: number;
  instalments_total: number;
  instalments_paid: number;
  instalments_part_paid: number;
  instalments_remaining: number;
  instalment_paid_amount: number;
  instalment_remaining_amount: number;
  total_paid: number;
  interest_total: number;
  interest_paid: number;
  interest_unpaid: number;
  capital_paid: number;
  capital_unpaid: number;
}

/** History of a seized unit, shown when it is sold again. */
export interface SeizedUnitInfo {
  seizure_no: string;
  invoice_no: string;
  agreement_no: string | null;
  customer_code: string | null;
  customer_name: string | null;
  collected_date: string | null;
  item_description: string | null;
  qty: number;
  sold_qty: number;
  original_unit_price: number;
  purchase_value: number;
  resale_price: number;
  condition_note: string | null;
  outstanding_at_seizure: number;
  written_off_amount: number;
  financials: SeizureFinancials | null;
}

/** Repossessed units of an item still in stock, each with its own resale price. */
export interface SeizedUnit {
  seizure_detail_id: number;
  seizure_no: string;
  store_id: number;
  batch_no: string | null;
  serial_numbers: string[];
  qty_available: number;
  resale_price: number;
  info: SeizedUnitInfo;
}

export interface StockSerial {
  serial_no: string;
  store_id: number;
  store_name: string;
  /** Set when this unit was repossessed from an HP customer. */
  seizure_no?: string | null;
}

export interface StockItem {
  id: number;
  item_code: string;
  item_description: string;
  barcode?: string | null;
  is_batch: boolean;
  default_batch_price_mode?: 'batch' | 'average' | 'last';
  is_serialized: boolean;
  has_warranty?: boolean;
  warranty_period?: number | null;
  warranty_unit?: 'days' | 'months' | 'years' | null;
  warranty_terms?: string | null;
  reorder_level: number;
  standard_purchase_price: number;
  standard_sales_price: number;
  sales_criteria_enabled?: boolean;
  min_sales_price?: number | null;
  max_sales_price?: number | null;
  min_sales_qty?: number | null;
  max_sales_qty?: number | null;
  wholesale_enabled?: boolean;
  standard_wholesale_price?: number | null;
  retail_min_qty?: number | null;
  retail_max_qty?: number | null;
  retail_min_price?: number | null;
  retail_max_price?: number | null;
  wholesale_min_qty?: number | null;
  wholesale_max_qty?: number | null;
  wholesale_min_price?: number | null;
  wholesale_max_price?: number | null;
  total_qty: number;
  stock_value: number;
  is_below_reorder: boolean;
  stores: StockStore[];
  batches: StockBatch[];
  available_serials: StockSerial[];
  /** Repossessed units still in stock (see lib/hp-seizures). */
  seized_units?: SeizedUnit[];
}

export interface StockMovement {
  id: number;
  trans_no: string;
  dDate: string;
  trans_code: string;
  batch_no: string | null;
  store_id: number;
  qun_in: number;
  qun_out: number;
  serial_numbers?: string[];
  store?: Store;
}


export type PriceRevisionScope = 'selected' | 'store' | 'all' | 'standard';
export type PriceRevisionPriceType = 'sales' | 'purchase' | 'both';
export type PriceRevisionMethod = 'set' | 'amount' | 'percent';

export interface PriceRevisionPreviewLine {
  target: 'batch' | 'standard';
  item_batch_id: number | null;
  batch_no: string | null;
  store_id: number | null;
  store_name: string | null;
  qty_in_hand: number | null;
  old_purchase_price: number;
  new_purchase_price: number;
  old_sales_price: number;
  new_sales_price: number;
  errors: string[];
}

export interface PriceRevisionPreview {
  item_code: string;
  item_description: string;
  lines: PriceRevisionPreviewLine[];
  can_save: boolean;
}

export interface PriceRevisionLine {
  id: number;
  target: 'batch' | 'standard';
  item_batch_id: number | null;
  batch_no: string | null;
  store_id: number | null;
  store?: { id: number; name: string } | null;
  old_purchase_price: string | number;
  new_purchase_price: string | number;
  old_sales_price: string | number;
  new_sales_price: string | number;
}

export interface PriceRevision {
  id: number;
  revision_no: string;
  item_code: string;
  item?: { item_code: string; item_description: string } | null;
  scope: PriceRevisionScope | 'batch';
  store?: { id: number; name: string } | null;
  price_type: PriceRevisionPriceType;
  method: PriceRevisionMethod | 'restore';
  sales_value: string | number | null;
  purchase_value: string | number | null;
  update_standard: boolean;
  reason: string;
  source: string;
  source_no: string | null;
  status: 'applied' | 'reversed';
  reverses_id: number | null;
  reversed_by_revision_id: number | null;
  reversed_by: string | null;
  reversed_at: string | null;
  UID: string;
  created_at: string;
  lines: PriceRevisionLine[];
}
export type AdjustmentReason = 'COUNT_CORRECTION' | 'DAMAGED' | 'LOST' | 'EXPIRED' | 'FOUND' | 'OTHER';

export const ADJUSTMENT_REASONS: { value: AdjustmentReason; label: string }[] = [
  { value: 'COUNT_CORRECTION', label: 'Stock count correction' },
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'LOST', label: 'Lost / Missing' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'FOUND', label: 'Found' },
  { value: 'OTHER', label: 'Other' },
];

export interface StockAdjustment {
  id: number;
  trans_no: string;
  item_code: string;
  item_description: string | null;
  store_id: number;
  store_name: string | null;
  batch_no: string | null;
  old_qty: number;
  new_qty: number;
  diff_qty: number;
  reason: AdjustmentReason;
  note: string;
  serial_numbers: string[] | null;
  UID: string;
  created_at: string;
}

export function parseSerialNumbers(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((serial) => serial.trim())
    .filter(Boolean);
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    minimumFractionDigits: 2,
  }).format(value);
}
