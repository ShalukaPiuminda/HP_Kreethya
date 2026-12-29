/** Turns each print page's API record into the fields and rows a custom design can place. */
import type { AfterSalesReceiptData } from '@/components/after-sales-receipt';
import { type HpAgreement, money, shortDate } from '@/lib/hp';
import { formatCurrency } from '@/lib/inventory';
import { displayDate, numeric, type PurchaseReceipt, type PurchaseReturn, type SupplierOption } from '@/lib/purchases';
import type { RenderedLetter } from '@/lib/reminder-letters';
import type { SalesInvoice } from '@/lib/sales';
import { formatDate, lineWarranties, warrantySummary } from '@/lib/warranty';
import { amountInWords } from '@/lib/number-to-words';
import type { DocData } from './types';

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const plain = (value: string | number | null | undefined) =>
  numeric(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const serialList = (serials: string[] | null | undefined, batch: string | null | undefined) =>
  serials?.length ? serials.join('\n') : batch || '—';

export function salesData(invoice: SalesInvoice): DocData {
  return {
    fields: {
      invoice_no: invoice.Invoice_no,
      invoice_date: displayDate(invoice.Invoice_date),
      reference_no: text(invoice.reference_no),
      note: text(invoice.invoice_note),
      'customer.name': invoice.Customer_Name || invoice.customer?.name || invoice.customer_code,
      'customer.nic': text(invoice.Customer_NIC),
      'customer.phone': text(invoice.Customer_Phone || invoice.customer?.phone),
      'customer.address': text(invoice.Customer_Address || invoice.customer?.address),
      store: invoice.store?.name || `Store ${invoice.store_id}`,
      salesperson: text(invoice.salesman?.name),
      payment_status: invoice.payment_status.charAt(0).toUpperCase() + invoice.payment_status.slice(1),
      gross_amount: formatCurrency(numeric(invoice.Gross_Amount)),
      discount: formatCurrency(numeric(invoice.Discount)),
      net_amount: formatCurrency(numeric(invoice.Net_Amount)),
      paid_amount: formatCurrency(numeric(invoice.paid_amount)),
      credit_balance: formatCurrency(numeric(invoice.Credite)),
      'pay.cash': formatCurrency(numeric(invoice.Cash_Pay)),
      'pay.card': formatCurrency(numeric(invoice.card_payment)),
      'pay.cheque': formatCurrency(numeric(invoice.Cheque)),
      'pay.bank_transfer': formatCurrency(numeric(invoice.bank_transfer)),
      'pay.advance': formatCurrency(numeric(invoice.advance_applied)),
      bank_account: invoice.bank_account ? `${invoice.bank_account.bank_name} · ${invoice.bank_account.account_no}` : '',
      total_qty: String(invoice.details.reduce((sum, d) => sum + Number(d.QTY || 0), 0)),
      line_count: String(invoice.details.length),
    },
    tables: {
      items: invoice.details.map((detail, index) => {
        const description = detail.Item_description || detail.item?.item_description || '—';
        return {
          no: String(index + 1),
          code: detail.Item_code,
          description,
          item: `${detail.Item_code}\n${description}`,
          serial: serialList(detail.serial_numbers, detail.batch_no),
          qty: String(detail.QTY),
          unit_price: plain(detail.Unit_price),
          discount: plain(detail.Discount),
          net: plain(detail.Net_value),
        };
      }),
    },
  };
}

export function hpData(agreement: HpAgreement): DocData {
  const due = Number(agreement.down_payment_outstanding || 0);
  return {
    fields: {
      agreement_no: agreement.agreement_no,
      invoice_no: agreement.invoice_no,
      agreement_date: shortDate(agreement.invoice_date),
      reference_no: text(agreement.reference_no),
      note: text(agreement.agreement_note),
      scheme: agreement.schema_type,
      status: agreement.status,
      'customer.name': agreement.customer_name,
      'customer.nic': text(agreement.customer_nic),
      'customer.phone': text(agreement.customer_phone),
      store: agreement.store?.name || `Store ${agreement.store_id}`,
      item_net: money(agreement.net_amount),
      // The agreement stores the total interest in instalment_amount.
      interest: money(agreement.instalment_amount),
      document_charge: money(agreement.document_charge),
      transport: money(agreement.transport),
      contract_amount: money(agreement.contract_amount),
      down_payment: money(agreement.down_payment),
      down_payment_received: money(Math.max(0, Number(agreement.down_payment || 0) - due)),
      down_payment_due: due > 0 ? money(due) : '',
      installment_balance: money(agreement.due_amount),
      monthly_installment: money(agreement.instalment),
      installment_count: String(agreement.no_of_instalment),
      total_qty: String(agreement.details.reduce((sum, d) => sum + Number(d.qty || 0), 0)),
      line_count: String(agreement.details.length),
    },
    tables: {
      items: agreement.details.map((detail, index) => {
        const description = text(detail.item_description);
        const warranty = warrantySummary(
          lineWarranties(agreement.warranties, detail.item_code, detail.serial_numbers, detail.batch_no)
        );
        return {
          no: String(index + 1),
          code: detail.item_code,
          description,
          item: [detail.item_code, description, warranty].filter(Boolean).join('\n'),
          serial: serialList(detail.serial_numbers, detail.batch_no),
          qty: String(detail.qty),
          unit_price: money(detail.unit_price),
          net: money(detail.net_value),
        };
      }),
      schedule: agreement.instalments.map((row) => ({
        instalment: `#${row.instalment_no}`,
        due_date: shortDate(row.instalment_date),
        amount: money(row.base_amount),
        line: `#${row.instalment_no} · ${shortDate(row.instalment_date)}`,
      })),
    },
  };
}

export interface InstallmentReceiptRecord {
  receipt_no: string;
  payment_date: string;
  payment_method: string;
  bank_account: { bank_name: string; account_no: string } | null;
  note: string | null;
  collected_by: string | null;
  status: 'active' | 'returned' | 'cancelled';
  replaced_by_receipt?: string | null;
  replaces_receipt?: string | null;
  lines: {
    instalment_no: number | null;
    instalment_date: string | null;
    principal_amount: number;
    penalty_amount: number;
    discount_amount: number;
    total_amount: number;
  }[];
  totals: { penalty: number; discount: number; total: number; balance_after: number; down_payment_outstanding: number };
  next_due: { instalment_no: number; instalment_date: string } | null;
  agreement: {
    invoice_no: string;
    agreement_no: string;
    customer_name: string;
    customer_nic: string | null;
    customer_phone: string | null;
    customer_address: string | null;
    schema_type: string;
    instalment: string | number;
  };
}

export function installmentReceiptData(receipt: InstallmentReceiptRecord): DocData {
  const { agreement, totals } = receipt;
  const method = receipt.payment_method.replaceAll('_', ' ');
  const statusNote =
    receipt.status === 'returned'
      ? 'CHEQUE RETURNED · PAYMENT CANCELLED'
      : receipt.status === 'cancelled'
        ? `CANCELLED${receipt.replaced_by_receipt ? ` · Replaced by ${receipt.replaced_by_receipt}` : ''}`
        : '';

  return {
    fields: {
      receipt_no: receipt.receipt_no,
      payment_date: shortDate(receipt.payment_date),
      agreement_no: agreement.agreement_no,
      invoice_no: agreement.invoice_no,
      scheme: agreement.schema_type,
      monthly_installment: money(agreement.instalment),
      'customer.name': agreement.customer_name,
      'customer.nic': text(agreement.customer_nic),
      'customer.phone': text(agreement.customer_phone),
      'customer.address': text(agreement.customer_address),
      payment_method: method.charAt(0).toUpperCase() + method.slice(1),
      bank_account: receipt.bank_account ? `${receipt.bank_account.bank_name} · ${receipt.bank_account.account_no}` : '',
      collected_by: text(receipt.collected_by),
      next_due: receipt.next_due ? `#${receipt.next_due.instalment_no} · ${shortDate(receipt.next_due.instalment_date)}` : '',
      penalty: totals.penalty > 0 ? money(totals.penalty) : '',
      discount: totals.discount > 0 ? money(totals.discount) : '',
      amount_received: money(totals.total),
      balance_after: money(totals.balance_after),
      down_payment_due: totals.down_payment_outstanding > 0 ? money(totals.down_payment_outstanding) : '',
      note: text(receipt.note),
      status_note: statusNote,
      replaces: receipt.replaces_receipt ? `Corrected receipt · replaces ${receipt.replaces_receipt}` : '',
    },
    tables: {
      lines: receipt.lines.map((line) => ({
        instalment: `#${line.instalment_no ?? '—'}`,
        due_date: line.instalment_date ? shortDate(line.instalment_date) : '—',
        principal: money(line.principal_amount),
        penalty: line.penalty_amount ? money(line.penalty_amount) : '—',
        discount: line.discount_amount ? money(line.discount_amount) : '—',
        total: money(line.total_amount),
      })),
    },
    // Stamped even if the design has no status block: a dead receipt must never look valid.
    watermark: receipt.status === 'active' ? null : receipt.status === 'returned' ? 'CHEQUE RETURNED' : 'CANCELLED',
  };
}

export function afterSalesData(doc: 'intake' | 'handover', data: AfterSalesReceiptData): DocData {
  const warranty =
    data.inWarranty === null
      ? 'Not a warranty job (chargeable repair)'
      : data.inWarranty
        ? `IN WARRANTY${data.warrantyExpiry ? ` until ${formatDate(data.warrantyExpiry)}` : ''} · free of charge`
        : `OUT OF WARRANTY${data.warrantyExpiry ? ` (expired ${formatDate(data.warrantyExpiry)})` : ''} · chargeable`;

  return {
    fields: {
      title: doc === 'intake' ? `${data.kind} Receipt` : 'Item Handover',
      kind: data.kind,
      doc_no: data.docNo,
      date: displayDate(data.date),
      handover_date: data.handover?.at ? displayDate(data.handover.at) : '',
      'customer.name': data.customerName || '—',
      'customer.nic': text(data.customerNic),
      'customer.phone': text(data.customerPhone),
      'customer.details': [data.customerNic, data.customerPhone].filter(Boolean).join('  ·  '),
      'item.code': data.itemCode,
      'item.description': data.itemDescription || data.itemCode,
      unit_label: data.unitLabel,
      fault: data.fault,
      accessories: text(data.accessories),
      condition: text(data.intakeCondition),
      warranty: `${warranty}${data.saleNo ? `  ·  Sold on ${data.saleNo}` : ''}`,
      warranty_terms: text(data.warrantyTerms),
      outcome: text(data.outcome),
      received_by: [data.handover?.to, data.handover?.nic ? `NIC ${data.handover.nic}` : ''].filter(Boolean).join('  ·  '),
      handover_note: text(data.handover?.note),
      handled_by: text(data.handover?.by),
    },
    tables: {},
  };
}

const supplierFields = (supplier: SupplierOption | undefined, code: string) => ({
  'supplier.name': supplier?.name || code,
  'supplier.code': code,
  'supplier.phone': text(supplier?.phone),
  'supplier.address': text(supplier?.address),
});

export function grnData(receipt: PurchaseReceipt): DocData {
  const net = numeric(receipt.Net_Amount);
  const paid = numeric(receipt.paid_amount);
  const returned = numeric(receipt.returned_amount);
  return {
    fields: {
      ...supplierFields(receipt.supplier, receipt.supplier_code),
      store: receipt.store?.name || `Store ${receipt.store_id}`,
      entered_by: text(receipt.UID),
      grn_no: receipt.Invoice_no,
      grn_date: displayDate(receipt.Invoice_date),
      reference_no: text(receipt.Ref_no),
      purchase_order_no: receipt.purchase_order_no || 'Direct receipt',
      payment_status: receipt.payment_status.charAt(0).toUpperCase() + receipt.payment_status.slice(1),
      gross_amount: formatCurrency(numeric(receipt.Gross_Amount)),
      discount: formatCurrency(numeric(receipt.Discount)),
      net_amount: formatCurrency(net),
      paid_amount: formatCurrency(paid),
      returned_amount: formatCurrency(returned),
      balance_due: formatCurrency(Math.max(0, net - paid - returned)),
      'pay.cash': formatCurrency(numeric(receipt.cash_payment)),
      'pay.cheque': formatCurrency(numeric(receipt.cheque_payment)),
      total_qty: String(receipt.details.reduce((sum, d) => sum + d.QTY + numeric(d.free_qty), 0)),
      line_count: String(receipt.details.length),
    },
    tables: {
      items: receipt.details.map((detail, index) => {
        const description = detail.Item_description || detail.item?.item_description || '—';
        const free = numeric(detail.free_qty);
        return {
          no: String(index + 1),
          code: detail.Item_code,
          description,
          item: `${detail.Item_code}\n${description}`,
          serial: serialList(detail.serial_numbers, detail.batch_no),
          qty: String(detail.QTY),
          free_qty: free > 0 ? String(free) : '—',
          total_qty: String(detail.QTY + free),
          unit_cost: plain(detail.Unit_price),
          sales_price: plain(detail.Sales_price),
          discount: plain(detail.Discount),
          net: plain(detail.Net_value),
        };
      }),
    },
  };
}

export function purchaseReturnData(purchaseReturn: PurchaseReturn): DocData {
  return {
    fields: {
      ...supplierFields(purchaseReturn.supplier, purchaseReturn.supplier_code),
      store: purchaseReturn.store?.name || (purchaseReturn.store_id ? `Store ${purchaseReturn.store_id}` : ''),
      entered_by: text(purchaseReturn.UID),
      return_no: purchaseReturn.return_no,
      return_date: displayDate(purchaseReturn.return_date),
      grn_no: purchaseReturn.grn_no,
      grn_date: purchaseReturn.purchase?.Invoice_date ? displayDate(purchaseReturn.purchase.Invoice_date) : '',
      reason: text(purchaseReturn.reason),
      total_amount: formatCurrency(numeric(purchaseReturn.total_amount)),
      payable_adjustment: formatCurrency(numeric(purchaseReturn.payable_adjustment)),
      refund_amount: formatCurrency(numeric(purchaseReturn.refund_amount)),
      refund_method: refundMethodLabel(purchaseReturn.refund_method),
      total_qty: String(purchaseReturn.details.reduce((sum, d) => sum + d.qty, 0)),
      line_count: String(purchaseReturn.details.length),
    },
    tables: {
      items: purchaseReturn.details.map((detail, index) => {
        const description = detail.item?.item_description || '—';
        return {
          no: String(index + 1),
          code: detail.item_code,
          description,
          item: `${detail.item_code}\n${description}`,
          serial: serialList(detail.serial_numbers, detail.batch_no),
          qty: String(detail.qty),
          unit_cost: plain(detail.unit_cost),
          amount: plain(detail.amount),
        };
      }),
    },
  };
}

export function refundMethodLabel(method: PurchaseReturn['refund_method']): string {
  return method === 'cash' ? 'Cash' : method === 'bank_transfer' ? 'Bank transfer' : '';
}

export function reminderLetterData(letter: RenderedLetter): DocData {
  return {
    fields: {
      'recipient.name': letter.recipient_name,
      'recipient.address': text(letter.recipient_address),
      date: letter.date,
      title: letter.title,
      body: letter.body,
      copy_label: letter.recipient_type === 'guarantor' ? 'GUARANTOR COPY' : '',
      agreement_no: letter.agreement_no,
      invoice_no: letter.invoice_no,
      stage: letter.stage_label,
    },
    tables: {},
  };
}

export interface ChequePrintValues {
  payee: string;
  amount: number | string;
  /** yyyy-mm-dd */
  date: string;
  chequeNo?: string | null;
  bank?: string | null;
  accountNo?: string | null;
  reference?: string | null;
  memo?: string | null;
  /** Print "A/C PAYEE ONLY" crossing. */
  accountPayee?: boolean;
  notNegotiable?: boolean;
}

/** Values a cheque leaf can print: payee, amount in figures and words, and the date one digit per box. */
export function chequeData(cheque: ChequePrintValues): DocData {
  const [year = '', month = '', day = ''] = (cheque.date || '').slice(0, 10).split('-');
  const digits = `${day.padStart(2, '0')}${month.padStart(2, '0')}${year.padStart(4, '0')}`.split('');
  const hasDate = Boolean(year && month && day);
  const figures = plain(cheque.amount);

  return {
    fields: {
      payee: text(cheque.payee),
      amount: `**${figures}**`,
      amount_plain: figures,
      amount_words: amountInWords(cheque.amount),
      date: hasDate ? `${day}/${month}/${year}` : '',
      'date.spaced': hasDate ? digits.join(' ') : '',
      ...Object.fromEntries(digits.map((digit, index) => [`date.d${index + 1}`, hasDate ? digit : ''])),
      crossing: cheque.accountPayee ? 'A/C PAYEE ONLY' : '',
      not_negotiable: cheque.notNegotiable ? 'NOT NEGOTIABLE' : '',
      cheque_no: text(cheque.chequeNo),
      bank: text(cheque.bank),
      account_no: text(cheque.accountNo),
      reference: text(cheque.reference),
      memo: text(cheque.memo),
    },
    tables: {},
  };
}
