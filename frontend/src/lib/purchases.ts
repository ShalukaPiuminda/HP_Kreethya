export interface SupplierOption {
  id: number;
  Code: string;
  name: string;
  phone: string | null;
  address?: string | null;
}

export interface PurchaseItemOption {
  id: number;
  item_code: string;
  item_description: string;
  barcode?: string | null;
  is_batch: boolean;
  default_batch_price_mode?: 'batch' | 'average' | 'last';
  is_serialized: boolean;
  standard_purchase_price: string | number;
  standard_sales_price: string | number;
  wholesale_enabled?: boolean;
  standard_wholesale_price?: string | number | null;
  retail_min_qty?: number | null;
  retail_max_qty?: number | null;
  retail_min_price?: string | number | null;
  retail_max_price?: string | number | null;
  wholesale_min_qty?: number | null;
  wholesale_max_qty?: number | null;
  wholesale_min_price?: string | number | null;
  wholesale_max_price?: string | number | null;
}

export interface PurchaseStore {
  id: number;
  name: string;
  location: string | null;
}

export interface PurchaseOrderDetail {
  id: number;
  item_code: string;
  item_description: string | null;
  qty: number;
  received_qty: number;
  remaining_qty?: number;
  unit_price: string | number;
  net_value: string | number;
  item?: PurchaseItemOption;
}

export interface PurchaseOrder {
  id: number;
  po_no: string;
  po_date: string;
  expected_date: string | null;
  supplier_code: string;
  gross_amount: string | number;
  net_amount: string | number;
  status: 'draft' | 'approved' | 'partially_received' | 'received' | 'cancelled';
  notes: string | null;
  receipts_count?: number;
  supplier?: SupplierOption;
  details: PurchaseOrderDetail[];
}

export interface PurchaseReceiptDetail {
  id: number;
  Item_code: string;
  Item_description: string | null;
  batch_no: string | null;
  store_id: number;
  QTY: number;
  free_qty?: number;
  Unit_price: string | number;
  Sales_price: string | number;
  serial_numbers?: string[];
  Discount: string | number;
  discount_type?: 'amount' | 'percent';
  discount_value?: string | number;
  Net_value: string | number;
  barcode_printed_at?: string | null;
  barcode_printed_qty?: number;
  barcode_print_count?: number;
  barcode_printed_by?: string | null;
  item?: PurchaseItemOption;
  return_details?: { qty: number; serial_numbers?: string[] | null }[];
}

/** A GRN line as listed in Barcode Printing. */
export interface BarcodePrintLine extends PurchaseReceiptDetail {
  Invoice_no: string;
  Invoice_date: string;
  purchase?: {
    id: number;
    Invoice_no: string;
    Invoice_date: string;
    supplier_code: string;
    supplier?: SupplierOption;
  };
}

export interface PurchaseReceipt {
  id: number;
  Invoice_no: string;
  Ref_no: string | null;
  Invoice_date: string;
  supplier_code: string;
  purchase_order_no: string | null;
  store_id: number;
  Gross_Amount: string | number;
  Discount: string | number;
  discount_type?: 'amount' | 'percent';
  discount_value?: string | number;
  Net_Amount: string | number;
  paid_amount: string | number;
  returned_amount?: string | number;
  cash_payment?: string | number;
  credit_payment?: string | number;
  cheque_payment?: string | number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  UID?: string | null;
  supplier?: SupplierOption;
  store?: PurchaseStore;
  order?: PurchaseOrder;
  details: PurchaseReceiptDetail[];
  allocations?: {
    id: number;
    payment_no: string;
    purchase_invoice_no: string;
    amount_allocated: string | number;
    payment?: {
      id: number;
      Payment_no: string;
      Payment_date: string;
      Payment_Amount: string | number;
      Payment_note?: string | null;
      cash_payment?: string | number;
      cheque_payment?: string | number;
      card_payment?: string | number;
      bank_transfer?: string | number;
    };
  }[];
}

export interface PurchaseReturnDetail {
  id: number;
  purchase_detail_id: number;
  item_code: string;
  batch_no: string | null;
  qty: number;
  unit_cost: string | number;
  amount: string | number;
  serial_numbers?: string[] | null;
  item?: PurchaseItemOption;
}

export interface PurchaseReturn {
  id: number;
  return_no: string;
  return_date: string;
  grn_no: string;
  supplier_code: string;
  store_id: number | null;
  reason: string | null;
  total_amount: string | number;
  payable_adjustment: string | number;
  refund_amount: string | number;
  refund_method: 'cash' | 'bank_transfer' | null;
  UID?: string | null;
  supplier?: SupplierOption;
  store?: PurchaseStore;
  purchase?: Pick<PurchaseReceipt, 'id' | 'Invoice_no' | 'Invoice_date' | 'Ref_no'> | null;
  details: PurchaseReturnDetail[];
}

export interface OutstandingInvoice {
  invoice_no: string;
  invoice_date: string;
  reference_no: string | null;
  net_amount: number;
  paid_amount: number;
  outstanding: number;
  payment_status: string;
}

export interface SupplierOutstanding {
  supplier: SupplierOption;
  total_outstanding: number;
  invoices: OutstandingInvoice[];
}

export interface SupplierPaymentAllocation {
  id: number;
  purchase_invoice_no: string;
  amount_allocated: string | number;
  purchase?: PurchaseReceipt;
}

export interface SupplierPayment {
  id: number;
  Payment_no: string;
  Payment_date: string;
  Supplier_Code: string;
  Supplier_Name: string | null;
  Payment_note: string | null;
  Payment_Amount: string | number;
  cash_payment: string | number;
  card_payment: string | number;
  cheque_payment: string | number;
  bank_transfer: string | number;
  bank_detail_id?: number | null;
  supplier?: SupplierOption;
  bank_account?: {
    id: number;
    bank_name: string;
    account_no: string;
  } | null;
  allocations: SupplierPaymentAllocation[];
  status?: 'posted' | 'cancelled';
  edit_count?: number;
  last_edit_reason?: string | null;
  last_edited_by?: string | null;
  last_edited_at?: string | null;
  cancel_reason?: string | null;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  UID?: string | null;
  cheques?: SupplierPaymentCheque[];
  revisions?: SupplierPaymentRevision[];
}

export interface SupplierPaymentCheque {
  id: number;
  bank: string;
  branch_code: string | null;
  cheques_no: string;
  acc_no: string;
  release_date: string | null;
  amount: string | number;
  status: string;
  source_bank_detail_id?: number | null;
  source_bank_branch_id?: number | null;
  source_branch?: { id: number; branch_name: string; branch_code: string } | null;
}

export interface SupplierPaymentRevision {
  id: number;
  revision_no: number;
  action: 'created' | 'edited' | 'cancelled';
  reason: string | null;
  UID: string | null;
  created_at: string | null;
  snapshot: {
    payment_date?: string;
    amount?: number;
    cash?: number;
    card?: number;
    cheque?: number;
    bank_transfer?: number;
    note?: string | null;
    allocations?: { invoice_no: string; amount: number }[];
    cheques?: { cheque_no: string; bank: string; amount: number; status: string }[];
  } | null;
}

export interface SupplierPaymentCorrectionCheck {
  payment_id: number;
  payment_no: string;
  can_edit: boolean;
  can_cancel: boolean;
  blockers: string[];
  day_closed: boolean;
  can_override_closed_day: boolean;
}

export interface SupplierPaymentStatementRow extends SupplierPayment {
  running_total: number;
}

export interface SupplierPaymentStatement {
  supplier: SupplierOption;
  date_from: string | null;
  date_to: string | null;
  summary: {
    payment_count: number;
    cancelled_count: number;
    total_paid: number;
    cash: number;
    card: number;
    cheque: number;
    bank_transfer: number;
    pending_cheques: number;
    total_purchases: number;
    current_outstanding: number;
  };
  payments: SupplierPaymentStatementRow[];
}

export function numeric(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Round a money amount to 2 decimal places. */
export const round2 = (value: number) => Math.round(value * 100) / 100;

export function dateInputValue(date = new Date()): string {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export function displayDate(value: string | null | undefined): string {
  if (!value) return '-';
  return new Intl.DateTimeFormat('en-LK', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00`));
}
