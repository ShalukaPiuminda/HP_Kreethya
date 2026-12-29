import type { PurchaseStore } from './purchases';
import type { SerialWarranty } from './warranty';

export interface SalesCustomer {
  id: number;
  Code: string;
  name: string;
  NIC: string | null;
  phone: string | null;
  address: string | null;
  advance_balance: string | number;
}

export interface Salesperson {
  id: number;
  name: string;
  phone: string | null;
}

export interface SalesInvoiceDetail {
  id: number;
  Item_code: string;
  Item_description: string | null;
  batch_no: string | null;
  QTY: number;
  Unit_price: string | number;
  Discount: string | number;
  discount_type?: 'amount' | 'percent';
  discount_value?: string | number;
  Net_value: string | number;
  price_type?: 'retail' | 'wholesale';
  serial_numbers?: string[] | null;
  /** Seized (repossessed) unit this line sold. */
  seizure_detail_id?: number | null;
  item?: {
    item_code: string;
    item_description: string;
    is_serialized: boolean;
    has_warranty?: boolean;
    warranty_terms?: string | null;
  };
  return_details?: Array<{
    id: number;
    qty: number;
  }>;
}

export interface SalesReturnReason {
  id: number;
  reason: string;
}

export interface SalesReturnDetail {
  id: number;
  invoice_detail_id: number;
  item_code: string;
  batch_no: string | null;
  qty: number;
  unit_price: string | number;
  net_value: string | number;
}

export interface SalesReturn {
  id: number;
  return_no: string;
  return_date: string;
  invoice_no: string;
  customer_nic: string | null;
  reason_id: number;
  gross_amount: string | number;
  net_amount: string | number;
  credit_adjustment: string | number;
  refund_amount: string | number;
  refund_method: string;
  status: string;
  invoice?: SalesInvoice;
  reason?: SalesReturnReason;
  details: SalesReturnDetail[];
}

export interface SalesInvoice {
  id: number;
  warranties?: SerialWarranty[];
  Invoice_no: string;
  /** Branch of the invoice (shown when several branches are listed). */
  BC?: string;
  reference_no: string | null;
  invoice_note?: string | null;
  Invoice_date: string;
  customer_code: string;
  store_id: number;
  salesman_id?: number | null;
  Customer_NIC: string | null;
  Customer_Name: string | null;
  Customer_Phone?: string | null;
  Customer_Address?: string | null;
  Gross_Amount: string | number;
  Discount: string | number;
  discount_type?: 'amount' | 'percent';
  discount_value?: string | number;
  Net_Amount: string | number;
  Cash_Pay: string | number;
  card_payment: string | number;
  Credite: string | number;
  Cheque: string | number;
  bank_transfer: string | number;
  bank_detail_id?: number | null;
  advance_applied: string | number;
  paid_amount: string | number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  status: string;
  edit_count?: number;
  last_edited_at?: string | null;
  last_edited_by?: string | null;
  customer?: SalesCustomer;
  store?: PurchaseStore;
  salesman?: Salesperson;
  bank_account?: {
    id: number;
    bank_name: string;
    account_no: string;
  } | null;
  details: SalesInvoiceDetail[];
}

export interface CustomerOutstandingInvoice {
  invoice_no: string;
  invoice_date: string;
  reference_no: string | null;
  net_amount: number;
  paid_amount: number;
  outstanding: number;
  payment_status: string;
}

export interface CustomerOutstanding {
  customer: SalesCustomer;
  advance_balance: number;
  total_outstanding: number;
  sales_outstanding: number;
  hp_outstanding: number;
  total_account_outstanding: number;
  net_balance: number;
  /** Dues this customer owes to other branches (customers are shared; their dues stay per branch). */
  other_branches?: Array<{
    BC: string;
    branch_name: string | null;
    sales_outstanding: number;
    hp_outstanding: number;
    total_outstanding: number;
  }>;
  invoices: CustomerOutstandingInvoice[];
  hp_agreements: Array<{
    invoice_no: string;
    agreement_no: string;
    invoice_date: string;
    contract_amount: number;
    paid_amount: number;
    down_payment_outstanding: number;
    outstanding: number;
    status: string;
  }>;
}

/** One row of GET /v1/customer-payments/credit-customers. */
export interface CreditCustomer {
  customer_code: string;
  name: string | null;
  nic: string | null;
  phone: string | null;
  address: string | null;
  area: string | null;
  route: string | null;
  open_invoices: number;
  invoice_total: number;
  paid_amount: number;
  outstanding: number;
  advance_balance: number;
  oldest_invoice_date: string | null;
  latest_invoice_date: string | null;
  days_outstanding: number;
  last_payment_date: string | null;
}

export interface CustomerPaymentAllocation {
  id: number;
  sales_invoice_no: string;
  amount_allocated: string | number;
  invoice?: SalesInvoice;
}

export interface CustomerPayment {
  id: number;
  Payment_no: string;
  /** Branch of the receipt (shown when several branches are listed). */
  BC?: string;
  Payment_date: string;
  Customer_NIC: string | null;
  Customer_Name: string | null;
  Payment_note: string | null;
  Payment_Amount: string | number;
  cash_payment: string | number;
  card_payment: string | number;
  cheque_payment: string | number;
  bank_transfer: string | number;
  bank_detail_id?: number | null;
  customer?: SalesCustomer;
  bank_account?: {
    id: number;
    bank_name: string;
    account_no: string;
  } | null;
  allocations: CustomerPaymentAllocation[];
}

export interface CustomerAdvanceAllocation {
  id: number;
  sales_invoice_no: string;
  amount_allocated: string | number;
  invoice?: SalesInvoice;
}

export interface CustomerAdvance {
  id: number;
  payment_no: string;
  payment_date: string;
  customer_nic: string | null;
  customer_name: string | null;
  payment_note: string | null;
  amount: string | number;
  remaining_amount: string | number;
  cash_payment: string | number;
  card_payment: string | number;
  cheque_payment: string | number;
  bank_transfer: string | number;
  bank_detail_id?: number | null;
  is_carried_forward: boolean;
  customer?: SalesCustomer;
  bank_account?: {
    id: number;
    bank_name: string;
    account_no: string;
  } | null;
  allocations: CustomerAdvanceAllocation[];
  hp_allocations?: Array<{
    id: number;
    hp_invoice_no: string;
    amount_allocated: string | number;
  }>;
}
