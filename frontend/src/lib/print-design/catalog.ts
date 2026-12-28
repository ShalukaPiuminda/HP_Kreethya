/** What each document can print: its fields, its tables, and sample values for the preview. */
import type { PrintDocumentKey } from '@/lib/print-settings';
import { isChequeKey, type DesignDocumentKey, type DocData, type TableColumn, type TableRow } from './types';

export interface FieldInfo {
  key: string;
  label: string;
  sample: string;
}

export interface TableInfo {
  source: string;
  label: string;
  /** Every column the table can show; `width` and `align` are the starting values. */
  columns: (TableColumn & { label: string })[];
  sample: (index: number) => TableRow;
}

export interface DocumentInfo {
  key: DesignDocumentKey;
  label: string;
  /** Print Settings entry that gives the starting paper size. */
  paperKey: PrintDocumentKey;
  fields: FieldInfo[];
  tables: TableInfo[];
}

const f = (key: string, label: string, sample: string): FieldInfo => ({ key, label, sample });
const col = (key: string, label: string, width: number, align: 'left' | 'center' | 'right' = 'left') => ({ key, label, width, align });

const COMMON: FieldInfo[] = [
  f('company.name', 'Company name', 'Your Company (Pvt) Ltd'),
  f('company.address', 'Company address', 'No. 25, Main Street, Colombo'),
  f('company.phone', 'Company phone', '011 234 5678'),
  f('company.email', 'Company email', 'info@yourcompany.lk'),
  f('branch.name', 'Branch name', 'Head Office'),
  f('branch.phone', 'Branch phone', '011 234 5679'),
  f('branch.address', 'Branch address', 'Colombo'),
  f('printed_at', 'Printed date and time', '25/11/2026, 10:30:00'),
];

const REPRINT = f('reprint', 'Reprint mark (empty on first print)', 'REPRINT (Copy 2)');

const CUSTOMER: FieldInfo[] = [
  f('customer.name', 'Customer name', 'Mr. Sample Customer'),
  f('customer.nic', 'Customer NIC', '901234567V'),
  f('customer.phone', 'Customer phone', '077 123 4567'),
];

const SALES_COMMON: FieldInfo[] = [
  f('invoice_no', 'Invoice number', 'INV-000123'),
  f('invoice_date', 'Invoice date', 'Nov 25, 2026'),
  f('reference_no', 'Reference', 'PO-77'),
  f('note', 'Invoice note (empty if none)', 'Deliver after 5 pm.'),
  ...CUSTOMER,
  f('customer.address', 'Customer address', '12, Temple Road, Kandy'),
  f('store', 'Store', 'Main Store'),
  f('salesperson', 'Salesperson', 'K. Perera'),
];

const sampleItem = (index: number): TableRow => {
  const no = index + 1;
  return {
    no: String(no),
    code: `ITM-${String(no).padStart(4, '0')}`,
    description: `Sample item ${no} - 32" LED Television`,
    item: `ITM-${String(no).padStart(4, '0')}\nSample item ${no} - 32" LED Television`,
    serial: `SN${100200 + no}`,
    qty: '1',
    unit_price: '54,990.00',
    discount: '0.00',
    net: '54,990.00',
  };
};

const ITEM = col('item', 'Item', 32);
const CODE = col('code', 'Code', 14);
const DESCRIPTION = col('description', 'Description', 30);
const SERIAL = col('serial', 'Batch / Serial', 17);
const QTY = col('qty', 'Qty', 6, 'right');
const NO = col('no', '#', 6);

const salesItems: TableInfo = {
  source: 'items',
  label: 'Item lines',
  columns: [
    ITEM, SERIAL, QTY,
    col('unit_price', 'Unit price', 15, 'right'),
    col('discount', 'Discount', 14, 'right'),
    col('net', 'Net value', 16, 'right'),
    NO, CODE, DESCRIPTION,
  ],
  sample: sampleItem,
};

const deliveryItems: TableInfo = {
  source: 'items',
  label: 'Item lines',
  columns: [NO, col('item', 'Item', 46), col('serial', 'Serial No(s) / Batch', 36), col('qty', 'Qty', 12, 'right'), CODE, DESCRIPTION],
  sample: sampleItem,
};

const hpItems: TableInfo = {
  source: 'items',
  label: 'Item lines',
  columns: [
    col('item', 'Item', 38), col('serial', 'Serial / Batch', 22), QTY,
    col('unit_price', 'Unit price', 16, 'right'), col('net', 'Net value', 17, 'right'),
    NO, CODE, DESCRIPTION,
  ],
  sample: sampleItem,
};

const schedule: TableInfo = {
  source: 'schedule',
  label: 'Repayment schedule',
  columns: [
    col('instalment', '#', 15), col('due_date', 'Due date', 45), col('amount', 'Amount', 40, 'right'),
    col('line', '# and due date', 60),
  ],
  sample: (index) => ({
    instalment: `#${index + 1}`,
    due_date: `Dec 0${(index % 8) + 1}, 2026`,
    amount: 'LKR 3,966.00',
    line: `#${index + 1} · Dec 0${(index % 8) + 1}, 2026`,
  }),
};

const HP_COMMON: FieldInfo[] = [
  f('agreement_no', 'Agreement number', 'HP-000045'),
  f('invoice_no', 'Invoice number', 'HPI-000045'),
  f('agreement_date', 'Agreement date', 'Nov 25, 2026'),
  f('reference_no', 'Reference', 'REF-9'),
  f('note', 'Agreement note (empty if none)', 'Free delivery. Wall bracket to be handed over later.'),
  f('scheme', 'Scheme', '12 Months'),
  f('status', 'Status', 'active'),
  ...CUSTOMER,
  f('store', 'Store', 'Main Store'),
  f('item_net', 'Item net amount', 'LKR 54,990.00'),
  f('interest', 'Interest', 'LKR 12,596.40'),
  f('document_charge', 'Document charge', 'LKR 1,000.00'),
  f('transport', 'Transport', 'LKR 500.00'),
  f('contract_amount', 'Contract value', 'LKR 69,086.40'),
  f('down_payment', 'Down payment (agreed)', 'LKR 20,000.00'),
  f('down_payment_received', 'Down payment received', 'LKR 15,000.00'),
  f('down_payment_due', 'Down payment balance (empty if paid)', 'LKR 5,000.00'),
  f('installment_balance', 'Installment balance', 'LKR 47,592.00'),
  f('monthly_installment', 'Monthly installment', 'LKR 3,966.00'),
  f('installment_count', 'Number of installments', '12'),
  f('total_qty', 'Total quantity', '3'),
  f('line_count', 'Number of item lines', '3'),
];

const AFTER_SALES: FieldInfo[] = [
  f('title', 'Receipt title', 'Warranty Claim Receipt'),
  f('kind', 'Job type', 'Warranty Claim'),
  f('doc_no', 'Job number', 'WC-000012'),
  f('date', 'Received date', 'Nov 25, 2026'),
  ...CUSTOMER,
  f('customer.details', 'NIC and phone on one line', '901234567V  ·  077 123 4567'),
  f('item.code', 'Item code', 'ITM-0001'),
  f('item.description', 'Item description', '32" LED Television'),
  f('unit_label', 'Serial / invoice', 'Serial SN100201'),
  f('fault', 'Fault reported', 'No display after power on'),
  f('accessories', 'Accessories', 'Remote, power cable'),
  f('condition', 'Intake condition', 'Small scratch on the back cover'),
  f('warranty', 'Warranty status', 'IN WARRANTY until 31 Oct 2027 · free of charge'),
  f('warranty_terms', 'Warranty terms', 'Covers manufacturing defects only.'),
  REPRINT,
];

const PURCHASE_COMMON: FieldInfo[] = [
  f('supplier.name', 'Supplier name', 'Sample Distributors (Pvt) Ltd'),
  f('supplier.code', 'Supplier code', 'SUP0001'),
  f('supplier.phone', 'Supplier phone', '011 222 3333'),
  f('supplier.address', 'Supplier address', '45, Galle Road, Colombo 03'),
  f('store', 'Store', 'Main Store'),
  f('entered_by', 'Entered by (user)', 'storekeeper1'),
];

const grnItems: TableInfo = {
  source: 'items',
  label: 'Received lines',
  columns: [
    NO, ITEM, SERIAL,
    col('qty', 'Qty', 7, 'right'),
    col('free_qty', 'Free', 6, 'right'),
    col('unit_cost', 'Unit cost', 13, 'right'),
    col('discount', 'Discount', 11, 'right'),
    col('net', 'Net value', 14, 'right'),
    CODE, DESCRIPTION,
    col('total_qty', 'Total units', 8, 'right'),
    col('sales_price', 'Sales price', 13, 'right'),
  ],
  sample: (index) => ({
    ...sampleItem(index),
    free_qty: index === 0 ? '1' : '0',
    total_qty: index === 0 ? '2' : '1',
    unit_cost: '48,000.00',
    sales_price: '54,990.00',
    net: '48,000.00',
  }),
};

const returnItems: TableInfo = {
  source: 'items',
  label: 'Returned lines',
  columns: [
    NO, ITEM, SERIAL, QTY,
    col('unit_cost', 'Unit cost', 16, 'right'),
    col('amount', 'Amount', 17, 'right'),
    CODE, DESCRIPTION,
  ],
  sample: (index) => ({ ...sampleItem(index), unit_cost: '48,000.00', amount: '48,000.00' }),
};

const BASE: DocumentInfo[] = [
  {
    key: 'sales_invoice',
    label: 'Sales invoice',
    paperKey: 'sales_invoice',
    fields: [
      ...SALES_COMMON,
      f('payment_status', 'Payment status', 'Partial'),
      f('gross_amount', 'Gross amount', 'LKR 164,970.00'),
      f('discount', 'Total discount', 'LKR 4,970.00'),
      f('net_amount', 'Net amount', 'LKR 160,000.00'),
      f('paid_amount', 'Paid amount', 'LKR 100,000.00'),
      f('credit_balance', 'Credit balance', 'LKR 60,000.00'),
      f('pay.cash', 'Paid by cash', 'LKR 50,000.00'),
      f('pay.card', 'Paid by card', 'LKR 50,000.00'),
      f('pay.cheque', 'Paid by cheque', 'LKR 0.00'),
      f('pay.bank_transfer', 'Paid by bank transfer', 'LKR 0.00'),
      f('pay.advance', 'Advance applied', 'LKR 0.00'),
      f('bank_account', 'Bank account', 'Sample Bank · 001-2345'),
      REPRINT,
    ],
    tables: [salesItems],
  },
  {
    key: 'sales_delivery_order',
    label: 'Sales delivery order',
    paperKey: 'sales_delivery_order',
    fields: [...SALES_COMMON, f('total_qty', 'Total quantity', '3'), f('line_count', 'Number of item lines', '3')],
    tables: [deliveryItems],
  },
  { key: 'hp_agreement', label: 'HP agreement', paperKey: 'hp_document', fields: HP_COMMON, tables: [hpItems, schedule] },
  { key: 'hp_invoice', label: 'HP invoice', paperKey: 'hp_document', fields: [...HP_COMMON, REPRINT], tables: [hpItems, schedule] },
  { key: 'hp_downpayment_receipt', label: 'HP down payment receipt', paperKey: 'hp_downpayment_receipt', fields: [...HP_COMMON, REPRINT], tables: [] },
  { key: 'hp_delivery_order', label: 'HP delivery order', paperKey: 'hp_delivery_order', fields: HP_COMMON, tables: [deliveryItems] },
  {
    key: 'installment_receipt',
    label: 'Installment receipt',
    paperKey: 'installment_receipt',
    fields: [
      f('receipt_no', 'Receipt number', 'HPR-000321'),
      f('payment_date', 'Payment date', 'Nov 25, 2026'),
      f('agreement_no', 'Agreement number', 'HP-000045'),
      f('invoice_no', 'Invoice number', 'HPI-000045'),
      f('scheme', 'Scheme', '12 Months'),
      f('monthly_installment', 'Monthly installment', 'LKR 3,966.00'),
      ...CUSTOMER,
      f('customer.address', 'Customer address', '12, Temple Road, Kandy'),
      f('payment_method', 'Paid by', 'Cash'),
      f('bank_account', 'Bank account', 'Sample Bank · 001-2345'),
      f('collected_by', 'Collected by', 'cashier1'),
      f('next_due', 'Next due installment', '#3 · Jan 01, 2027'),
      f('penalty', 'Penalty (empty if none)', 'LKR 100.00'),
      f('discount', 'Discount (empty if none)', 'LKR 50.00'),
      f('amount_received', 'Amount received', 'LKR 7,982.00'),
      f('balance_after', 'Installment balance', 'LKR 39,610.00'),
      f('down_payment_due', 'Down payment due (empty if paid)', 'LKR 5,000.00'),
      f('note', 'Note', 'Paid at branch'),
      f('status_note', 'Returned / cancelled notice', ''),
      f('replaces', 'Corrected-receipt notice', ''),
      REPRINT,
    ],
    tables: [
      {
        source: 'lines',
        label: 'Paid installments',
        columns: [
          col('instalment', 'Inst.', 10), col('due_date', 'Due date', 20), col('principal', 'Principal', 20, 'right'),
          col('penalty', 'Penalty', 16, 'right'), col('discount', 'Discount', 14, 'right'), col('total', 'Total', 20, 'right'),
        ],
        sample: (index) => ({
          instalment: `#${index + 1}`,
          due_date: 'Dec 01, 2026',
          principal: '3,966.00',
          penalty: '100.00',
          discount: '—',
          total: '4,066.00',
        }),
      },
    ],
  },
  { key: 'after_sales_intake', label: 'Service / warranty intake receipt', paperKey: 'after_sales_receipt', fields: AFTER_SALES, tables: [] },
  {
    key: 'after_sales_handover',
    label: 'Service / warranty handover receipt',
    paperKey: 'after_sales_receipt',
    fields: [
      ...AFTER_SALES.map((field) => (field.key === 'title' ? { ...field, sample: 'Item Handover' } : field)),
      f('handover_date', 'Handover date', 'Dec 02, 2026'),
      f('outcome', 'Outcome', 'Repaired'),
      f('received_by', 'Received by', 'Mr. Sample Customer  ·  NIC 901234567V'),
      f('handover_note', 'Handover note', 'Tested at the counter'),
      f('handled_by', 'Handed over by (user)', 'cashier1'),
    ],
    tables: [],
  },
  {
    key: 'reminder_letter',
    label: 'Reminder letter',
    paperKey: 'reminder_letter',
    fields: [
      f('recipient.name', 'Recipient name', 'Mr. Sample Customer'),
      f('recipient.address', 'Recipient address', '12, Temple Road,\nKandy'),
      f('date', 'Letter date', 'Nov 25, 2026'),
      f('title', 'Letter title', 'First Reminder'),
      f(
        'body',
        'Letter text',
        'Dear Sir / Madam,\n\nOur records show that installments on agreement HP-000045 are overdue. The amount in arrears is LKR 7,932.00.\n\nPlease settle this amount within 7 days of the date of this letter. If you have already paid, kindly ignore this notice and contact us with your receipt number.\n\nThank you.\n\nYours faithfully,\n\n\n.......................................\nManager'
      ),
      f('copy_label', 'Guarantor copy mark', 'GUARANTOR COPY'),
      f('agreement_no', 'Agreement number', 'HP-000045'),
      f('invoice_no', 'Invoice number', 'HPI-000045'),
      f('stage', 'Reminder stage', 'First Reminder'),
    ],
    tables: [],
  },
  {
    key: 'purchase_grn',
    label: 'Purchase GRN',
    paperKey: 'purchase_grn',
    fields: [
      ...PURCHASE_COMMON,
      f('grn_no', 'GRN number', 'GRN-000123'),
      f('grn_date', 'GRN date', 'Nov 25, 2026'),
      f('reference_no', 'Supplier invoice / reference', 'SUP-INV-778'),
      f('purchase_order_no', 'Purchase order', 'PO-000045'),
      f('payment_status', 'Payment status', 'Partial'),
      f('gross_amount', 'Gross amount', 'LKR 164,970.00'),
      f('discount', 'GRN discount', 'LKR 4,970.00'),
      f('net_amount', 'Net amount', 'LKR 160,000.00'),
      f('paid_amount', 'Paid amount', 'LKR 100,000.00'),
      f('returned_amount', 'Returned amount', 'LKR 0.00'),
      f('balance_due', 'Balance due', 'LKR 60,000.00'),
      f('pay.cash', 'Paid by cash', 'LKR 50,000.00'),
      f('pay.cheque', 'Paid by cheque', 'LKR 50,000.00'),
      f('total_qty', 'Total quantity (incl. free)', '3'),
      f('line_count', 'Number of item lines', '3'),
      REPRINT,
    ],
    tables: [grnItems],
  },
  {
    key: 'purchase_return',
    label: 'Purchase return',
    paperKey: 'purchase_return',
    fields: [
      ...PURCHASE_COMMON,
      f('return_no', 'Return number', 'PRN-000012'),
      f('return_date', 'Return date', 'Nov 27, 2026'),
      f('grn_no', 'Original GRN', 'GRN-000123'),
      f('grn_date', 'GRN date', 'Nov 25, 2026'),
      f('reason', 'Reason', 'Damaged on arrival'),
      f('total_amount', 'Return total', 'LKR 54,990.00'),
      f('payable_adjustment', 'Payable reduced', 'LKR 54,990.00'),
      f('refund_amount', 'Supplier refund', 'LKR 0.00'),
      f('refund_method', 'Refund method', ''),
      f('total_qty', 'Total quantity', '1'),
      f('line_count', 'Number of item lines', '1'),
      REPRINT,
    ],
    tables: [returnItems],
  },
  {
    key: 'cheque',
    label: 'Cheque',
    paperKey: 'cheque',
    fields: [
      f('payee', 'Payee (pay to)', 'Sample Distributors (Pvt) Ltd'),
      f('amount', 'Amount in figures (with stars)', '**120,000.50**'),
      f('amount_plain', 'Amount in figures (plain)', '120,000.50'),
      f('amount_words', 'Amount in words', 'One Hundred Twenty Thousand Rupees and Fifty Cents Only'),
      f('date', 'Cheque date (DD/MM/YYYY)', '15/12/2026'),
      f('date.d1', 'Date box 1 (D)', '1'),
      f('date.d2', 'Date box 2 (D)', '5'),
      f('date.d3', 'Date box 3 (M)', '1'),
      f('date.d4', 'Date box 4 (M)', '2'),
      f('date.d5', 'Date box 5 (Y)', '2'),
      f('date.d6', 'Date box 6 (Y)', '0'),
      f('date.d7', 'Date box 7 (Y)', '2'),
      f('date.d8', 'Date box 8 (Y)', '6'),
      f('date.spaced', 'Date digits spaced (D D M M Y Y Y Y)', '1 5 1 2 2 0 2 6'),
      f('crossing', 'Crossing (A/C payee only, empty if off)', 'A/C PAYEE ONLY'),
      f('not_negotiable', 'Not negotiable (empty if off)', 'NOT NEGOTIABLE'),
      f('cheque_no', 'Cheque number', '000123'),
      f('bank', 'Bank (drawn on)', 'Sample Bank'),
      f('account_no', 'Our account number', '1002003001'),
      f('reference', 'Payment reference', 'SP-000045'),
      f('memo', 'Memo', ''),
    ],
    tables: [],
  },
];

/** Every document also gets the company / branch fields. */
export const DOCUMENTS: DocumentInfo[] = BASE.map((info) => ({ ...info, fields: [...info.fields, ...COMMON] }));

export const DOCUMENT_MAP = Object.fromEntries(DOCUMENTS.map((d) => [d.key, d])) as Record<DesignDocumentKey, DocumentInfo>;

/** Documents chosen from the Designer tab (cheques have their own tab). */
export const DESIGNER_DOCUMENTS: DocumentInfo[] = DOCUMENTS.filter((d) => !isChequeKey(d.key));

/** The catalog entry for a key; every per-bank cheque layout shares the cheque entry. */
export function documentInfo(key: DesignDocumentKey): DocumentInfo {
  return DOCUMENT_MAP[key] ?? DOCUMENT_MAP[isChequeKey(key) ? 'cheque' : 'sales_invoice'];
}

/** Made-up values used by the designer preview. */
export function sampleData(key: DesignDocumentKey, rows: number, logo?: string | null): DocData {
  const info = documentInfo(key);
  return {
    fields: Object.fromEntries(info.fields.map((field) => [field.key, field.sample])),
    tables: Object.fromEntries(
      info.tables.map((table) => [
        table.source,
        Array.from({ length: table.source === 'schedule' ? Math.max(rows, 12) : rows }, (_, i) => table.sample(i)),
      ])
    ),
    logo,
  };
}
