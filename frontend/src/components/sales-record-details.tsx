import type { ReactNode } from 'react';
import { OperationModal } from '@/components/operation-ui';
import { formatCurrency } from '@/lib/inventory';
import { displayDate, numeric } from '@/lib/purchases';
import type { CustomerPayment, SalesInvoice, SalesReturn } from '@/lib/sales';

function money(value: string | number) {
  return formatCurrency(numeric(value));
}

type Fields = Array<[string, ReactNode]>;

function Details({ title, fields, caption, columns, rows, onClose }: {
  title: string;
  fields: Fields;
  caption: string;
  columns: string[];
  rows: Array<{ id: number; cells: ReactNode[] }>;
  onClose: () => void;
}) {
  return (
    <OperationModal title={title} onClose={onClose}>
      <div className="space-y-6 p-6">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="break-words text-sm font-semibold text-slate-900">{value || '—'}</dd>
            </div>
          ))}
        </dl>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="pb-3 text-left font-bold">{caption}</caption>
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>{columns.map(column => <th key={column} scope="col" className="px-3 py-2">{column}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(row => <tr key={row.id}>{row.cells.map((cell, i) => <td key={columns[i]} className="px-3 py-2">{cell}</td>)}</tr>)}
              {!rows.length && <tr><td colSpan={columns.length} className="p-3 text-slate-500">No entries recorded.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </OperationModal>
  );
}

export function InvoiceDetails({ invoice, onClose }: { invoice: SalesInvoice; onClose: () => void }) {
  return <Details title={`Sales invoice ${invoice.Invoice_no}`} onClose={onClose}
    fields={[
      ['Date', displayDate(invoice.Invoice_date)], ['Customer', invoice.Customer_Name || invoice.customer_code],
      ['Reference', invoice.reference_no], ['Store', invoice.store?.name || String(invoice.store_id)],
      ['Salesperson', invoice.salesman?.name], ['Payment status', invoice.payment_status],
      ['Gross amount', money(invoice.Gross_Amount)], ['Invoice discount', money(invoice.Discount)],
      ['Net amount', money(invoice.Net_Amount)], ['Cash', money(invoice.Cash_Pay)],
      ['Card', money(invoice.card_payment)], ['Cheque', money(invoice.Cheque)],
      ['Bank transfer', money(invoice.bank_transfer)], ['Advance applied', money(invoice.advance_applied)],
      ['Paid amount', money(invoice.paid_amount)], ['Credit', money(invoice.Credite)],
    ]}
    caption="Invoice items" columns={['Item', 'Batch', 'Quantity', 'Unit price', 'Discount', 'Net value']}
    rows={invoice.details.map(line => ({ id: line.id, cells: [
      <div key="item"><strong>{line.Item_code}</strong><div>{line.Item_description || line.item?.item_description}</div></div>,
      line.batch_no || '—', line.QTY, money(line.Unit_price), money(line.Discount), money(line.Net_value),
    ] }))}
  />;
}

export function ReturnDetails({ record, onClose }: { record: SalesReturn; onClose: () => void }) {
  return <Details title={`Sales return ${record.return_no}`} onClose={onClose}
    fields={[
      ['Date', displayDate(record.return_date)], ['Original invoice', record.invoice_no],
      ['Customer', record.invoice?.Customer_Name || record.customer_nic], ['Reason', record.reason?.reason],
      ['Status', record.status], ['Net amount', money(record.net_amount)],
      ['Credit adjustment', money(record.credit_adjustment)], ['Refund', money(record.refund_amount)],
      ['Refund method', record.refund_method],
    ]}
    caption="Returned items" columns={['Item', 'Batch', 'Quantity', 'Unit price', 'Net value']}
    rows={record.details.map(line => ({ id: line.id, cells: [
      line.item_code, line.batch_no || '—', line.qty, money(line.unit_price), money(line.net_value),
    ] }))}
  />;
}

export function PaymentDetails({ payment, onClose }: { payment: CustomerPayment; onClose: () => void }) {
  return <Details title={`Customer payment ${payment.Payment_no}`} onClose={onClose}
    fields={[
      ['Date', displayDate(payment.Payment_date)], ['Customer', payment.Customer_Name || payment.customer?.name],
      ['Customer NIC', payment.Customer_NIC], ['Total received', money(payment.Payment_Amount)],
      ['Cash', money(payment.cash_payment)], ['Card', money(payment.card_payment)],
      ['Cheque', money(payment.cheque_payment)], ['Bank transfer', money(payment.bank_transfer)],
      ['Bank account', payment.bank_account && `${payment.bank_account.bank_name} · ${payment.bank_account.account_no}`],
      ['Note', payment.Payment_note],
    ]}
    caption="Invoice allocations" columns={['Invoice', 'Amount allocated']}
    rows={payment.allocations.map(line => ({ id: line.id, cells: [line.sales_invoice_no, money(line.amount_allocated)] }))}
  />;
}
