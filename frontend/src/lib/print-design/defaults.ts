/**
 * The starting design of each document: close to its standard layout, fitted to the
 * paper size from Print Settings. The developer then moves things around.
 */
import type { PrintSize } from '@/lib/print-settings';
import { documentInfo } from './catalog';
import { isChequeKey, type DesignDocumentKey, type DesignElement, type PrintTemplate, type TableColumn } from './types';

type Extra = Partial<DesignElement>;

export function defaultTemplate(key: DesignDocumentKey, paper: PrintSize & Partial<PrintTemplate['paper']>): PrintTemplate {
  const roll = paper.height_mm <= 0;
  const W = paper.width_mm;
  const H = paper.height_mm;
  const mx = Math.min(paper.margin_x_mm, W / 6);
  const my = Math.min(paper.margin_y_mm, roll ? 8 : H / 10);
  const width = round(W - mx * 2);
  const right = W - mx;
  const compact = !roll && H < 180;
  const elements: DesignElement[] = [];
  let counter = 0;

  const add = (type: DesignElement['type'], x: number, y: number, w: number, h: number, extra: Extra = {}) => {
    counter += 1;
    const element: DesignElement = { id: `${type}-${counter}`, type, x: round(x), y: round(y), w: round(w), h: round(h), ...extra };
    elements.push(element);
    return element;
  };
  const t = (x: number, y: number, w: number, h: number, text: string, extra: Extra = {}) => add('text', x, y, w, h, { text, ...extra });
  const line = (y: number, extra: Extra = {}) => add('line', mx, y, width, 0.5, { thickness: 1, ...extra });
  const table = (source: string, keys: string[], y: number, h: number, extra: Extra = {}, repeatAcross = 1) => {
    const info = documentInfo(key).tables.find((item) => item.source === source)!;
    const columns: TableColumn[] = keys.map((k) => ({ ...info.columns.find((c) => c.key === k)! }));
    return add('table', mx, y, width, h, {
      table: { source, columns, showHeader: true, rowLines: true, columnLines: false, repeatAcross },
      ...extra,
    });
  };
  const signatures = (labels: string[], y: number, extra: Extra = {}, height = 6) => {
    const gap = 8;
    const w = (width - gap * (labels.length - 1)) / labels.length;
    labels.forEach((label, i) =>
      t(mx + i * (w + gap), y, w, height, label, { align: 'center', border: 'top', bold: true, ...extra })
    );
  };

  /** Logo + company on the left, title and numbers on the right. Returns the y below it. */
  const header = (title: string, meta: string, logo = true) => {
    const left = width * 0.56;
    if (logo) add('logo', mx, my, 20, 15);
    const textX = logo ? mx + 22 : mx;
    // Narrow receipts need a smaller heading so name and title do not run together.
    const titleSize = width < 150 ? 11 : 13;
    t(textX, my, left - (textX - mx) - 3, 7, '{{company.name}}', { bold: true, uppercase: true, fontSize: titleSize });
    t(textX, my + 7.5, left - (textX - mx), 10, '{{company.address}}\nTel: {{company.phone}}', { fontSize: 8.5 });
    t(mx + left, my, width - left, 7, title, { bold: true, uppercase: true, fontSize: titleSize, align: 'right' });
    t(mx + left, my + 8, width - left, 10, meta, { align: 'right' });
    line(my + 19);
    return my + 21;
  };

  let font = compact ? 8.5 : 9;

  if (isChequeKey(key)) {
    // Typical leaf: crossing top-left, date boxes top-right, payee, words on two lines, amount box.
    // Positions are relative to the leaf, not the margins, so they line up with the printed boxes.
    font = 11;
    const digitW = 5;
    const dateX = W - 8 - digitW * 8;
    t(6, 4, 40, 5, '{{crossing}}', { bold: true, fontSize: 9, border: 'bottom' });
    t(6, 10, 40, 5, '{{not_negotiable}}', { bold: true, fontSize: 8 });
    for (let i = 0; i < 8; i += 1) {
      t(dateX + i * digitW, 8, digitW, 6, `{{date.d${i + 1}}}`, { align: 'center', bold: true, fontSize: 12 });
    }
    t(18, 24, W - 40, 7, '{{payee}}', { bold: true, fontSize: 12 });
    t(24, 33, W - 80, 14, '{{amount_words}}', { fontSize: 11 });
    t(W - 52, 40, 46, 8, '{{amount}}', { bold: true, align: 'right', fontSize: 13 });
  } else if (key === 'sales_invoice' || key === 'sales_delivery_order') {
    const invoice = key === 'sales_invoice';
    let y = header(invoice ? 'Invoice' : 'Delivery Order', 'No: {{invoice_no}}\nDate: {{invoice_date}}');
    if (invoice) t(right - 50, y, 50, 5, '{{reprint}}', { align: 'right', bold: true });
    const infoH = compact ? 19 : 23;
    t(mx, y, width * 0.55, infoH, `${invoice ? 'CUSTOMER' : 'DELIVER TO'}\n{{customer.name}}\n{{customer.nic}}\n{{customer.phone}}\n{{customer.address}}`);
    t(mx + width * 0.58, y + 5, width * 0.42, infoH - 5, `Reference: {{reference_no}}\nStore: {{store}}\nSalesperson: {{salesperson}}${invoice ? '\nPayment: {{payment_status}}' : ''}`, { align: 'right' });
    y += infoH + 2;

    const below = invoice ? (compact ? 36 : 44) : compact ? 30 : 36;
    const tableH = roll ? 20 : Math.max(20, H - my - y - below);
    const items = table('items', invoice ? ['item', 'serial', 'qty', 'unit_price', 'discount', 'net'] : ['no', 'item', 'serial', 'qty'], y, tableH);
    const f = { follows: items.id };
    const after = y + tableH + 1;

    if (invoice) {
      t(mx, after + 1, width * 0.5, 22, 'PAYMENT BREAKDOWN\nCash: {{pay.cash}}\nCard: {{pay.card}}\nCheque: {{pay.cheque}}\nBank transfer: {{pay.bank_transfer}}\nAdvance applied: {{pay.advance}}', { ...f, fontSize: font - 0.5 });
      t(mx + width * 0.52, after + 1, width * 0.48, 9, 'Gross amount: {{gross_amount}}\nTotal discount: {{discount}}', { ...f, align: 'right' });
      t(mx + width * 0.52, after + 10.5, width * 0.48, 5.5, 'Net amount: {{net_amount}}', { ...f, align: 'right', bold: true, border: 'top', fontSize: font + 2 });
      t(mx + width * 0.52, after + 16.5, width * 0.48, 9, 'Paid amount: {{paid_amount}}\nCredit balance: {{credit_balance}}', { ...f, align: 'right' });
      signatures(['Received in good condition (Customer)', 'Cashier', 'Authorized signature'], after + (compact ? 27 : 34), f, 8);
    } else {
      t(mx, after + 1, width, 5, 'Total items ({{line_count}} lines): {{total_qty}}', { ...f, align: 'right', bold: true, border: 'top' });
      signatures(['Sales Person (Name / Signature / Date)', 'Store Manager (Name / Signature / Date)'], after + (compact ? 20 : 26), f);
    }
    if (!compact) t(mx, roll ? after + 42 : H - my - 4, width, 4, 'System generated on {{printed_at}} · {{invoice_no}}', { align: 'center', fontSize: 7, ...(roll ? f : {}) });
  } else if (key === 'hp_agreement' || key === 'hp_invoice' || key === 'hp_delivery_order') {
    const delivery = key === 'hp_delivery_order';
    const agreement = key === 'hp_agreement';
    let y = header(delivery ? 'Delivery Order' : agreement ? 'Hire Purchase Agreement' : 'Hire Purchase Invoice', 'No: {{agreement_no}}\nDate: {{agreement_date}}');
    if (key === 'hp_invoice') t(right - 50, y, 50, 5, '{{reprint}}', { align: 'right', bold: true });
    t(mx, y + 2, width * 0.55, 20, `${delivery ? 'DELIVER TO' : 'CUSTOMER'}\n{{customer.name}}\n{{customer.nic}}\n{{customer.phone}}`);
    t(mx + width * 0.58, y + 6, width * 0.42, 17, delivery ? 'Invoice no: {{invoice_no}}\nStore: {{store}}' : 'Invoice no: {{invoice_no}}\nScheme: {{scheme}}\nStatus: {{status}}', { align: 'right' });
    y += 25;

    if (delivery) {
      const tableH = roll ? 20 : Math.max(20, H - my - y - 40);
      const items = table('items', ['no', 'item', 'serial', 'qty'], y, tableH);
      const f = { follows: items.id };
      t(mx, y + tableH + 1, width, 5, 'Total items ({{line_count}} lines): {{total_qty}}', { ...f, align: 'right', bold: true, border: 'top' });
      signatures(['Sales Person (Name / Signature / Date)', 'Store Manager (Name / Signature / Date)'], y + tableH + 26, f);
    } else {
      const below = agreement ? 110 : 76;
      const tableH = roll ? 20 : Math.max(20, Math.min(60, H - my - y - below));
      const items = table('items', ['item', 'serial', 'qty', 'unit_price', 'net'], y, tableH);
      const f = { follows: items.id };
      let after = y + tableH + 2;
      const totalsX = mx + width * 0.45;
      const totalsW = width * 0.55;
      t(mx, after, width * 0.42, 41, 'Note: {{note}}', { ...f, fontSize: 8.5 });
      t(totalsX, after, totalsW, 17, 'Item net amount: {{item_net}}\nInterest: {{interest}}\nDocument charge: {{document_charge}}\nTransport: {{transport}}', { ...f, align: 'right' });
      t(totalsX, after + 18, totalsW, 6, `${agreement ? 'Contract value' : 'Total contract'}: {{contract_amount}}`, { ...f, align: 'right', bold: true, border: 'top', fontSize: font + 2 });
      t(totalsX, after + 25, totalsW, 17, 'Down payment: {{down_payment}}\nDown payment balance due: {{down_payment_due}}\nInstallment balance: {{installment_balance}}\nMonthly installment: {{monthly_installment}}', { ...f, align: 'right' });
      after += 44;
      if (agreement) {
        t(mx, after, width, 10, 'The customer acknowledges receipt of the listed goods and agrees to settle the hire purchase balance according to the attached repayment schedule. Late installments may attract the configured scheme penalty after its grace period.', { ...f, fontSize: 8 });
        signatures(['Customer signature', 'Guarantor signature', 'Authorized officer'], after + 24, f);
        after += 34;
      }
      t(mx, after, width, 5, 'REPAYMENT SCHEDULE', { ...f, bold: true });
      const plan = table('schedule', ['line', 'amount'], after + 6, 20, f, 2);
      t(mx, after + 29, width, 4, 'System generated on {{printed_at}} · {{agreement_no}}', { follows: plan.id, align: 'center', fontSize: 7 });
    }
  } else if (key === 'hp_downpayment_receipt') {
    let y = header('Down Payment Receipt', 'No: {{agreement_no}}\nDate: {{agreement_date}}');
    t(right - 50, y, 50, 5, '{{reprint}}', { align: 'right', bold: true });
    y += 5;
    t(mx, y, width * 0.55, 20, 'CUSTOMER\n{{customer.name}}\n{{customer.nic}}\n{{customer.phone}}');
    t(mx + width * 0.58, y, width * 0.42, 17, 'Invoice no: {{invoice_no}}\nScheme: {{scheme}}\nStatus: {{status}}', { align: 'right' });
    y += 25;
    const x = mx + width * 0.4;
    t(x, y, width * 0.6, 5, 'Agreed down payment: {{down_payment}}', { align: 'right' });
    t(x, y + 6, width * 0.6, 7, 'Amount received: {{down_payment_received}}', { align: 'right', bold: true, border: 'top', fontSize: font + 3 });
    t(x, y + 14, width * 0.6, 5, 'Down payment balance due: {{down_payment_due}}', { align: 'right', bold: true });
    t(mx, roll ? y + 24 : H - my - 5, width, 4, 'System generated on {{printed_at}} · {{agreement_no}}', { align: 'center', fontSize: 7 });
  } else if (key === 'installment_receipt') {
    let y = header('Installment Receipt', 'Receipt: {{receipt_no}}\nDate: {{payment_date}}');
    t(mx, y, width, 5, '{{reprint}}', { align: 'right', bold: true });
    t(mx, y + 5, width, 5, '{{status_note}}', { align: 'center', bold: true, border: 'all' });
    t(mx, y + 10, width, 5, '{{replaces}}', { align: 'center', bold: true });
    y += 16;
    t(mx, y, width * 0.55, 22, 'RECEIVED FROM\n{{customer.name}}\nNIC: {{customer.nic}}\n{{customer.phone}}\n{{customer.address}}');
    t(mx + width * 0.57, y, width * 0.43, 18, 'Agreement: {{agreement_no}}\nInvoice: {{invoice_no}}\nScheme: {{scheme}}\nMonthly: {{monthly_installment}}', { align: 'right' });
    y += 24;
    const tableH = roll ? 14 : Math.max(14, H - my - y - 50);
    const lines = table('lines', ['instalment', 'due_date', 'principal', 'penalty', 'discount', 'total'], y, tableH, { fontSize: 8 });
    const f = { follows: lines.id };
    const after = y + tableH + 2;
    t(mx, after, width * 0.48, 17, 'Paid by: {{payment_method}}\nAccount: {{bank_account}}\nCollected by: {{collected_by}}\nNext due: {{next_due}}', f);
    t(mx + width * 0.5, after, width * 0.5, 9, 'Penalty: {{penalty}}\nDiscount: {{discount}}', { ...f, align: 'right' });
    t(mx + width * 0.5, after + 9.5, width * 0.5, 6, 'Amount received: {{amount_received}}', { ...f, align: 'right', bold: true, border: 'top', fontSize: 11 });
    t(mx + width * 0.5, after + 16, width * 0.5, 9, 'Installment balance: {{balance_after}}\nDown payment due: {{down_payment_due}}', { ...f, align: 'right', bold: true });
    t(mx, after + 26, width, 5, 'Note: {{note}}', f);
    signatures(['Customer signature', 'Cashier'], after + 40, f);
    t(mx, after + 48, width, 4, 'Thank you for your payment · System generated on {{printed_at}}', { ...f, align: 'center', fontSize: 7 });
  } else if (key === 'after_sales_intake' || key === 'after_sales_handover') {
    const handover = key === 'after_sales_handover';
    font = 9;
    add('logo', mx, my, 24, 15);
    t(mx + 26, my, width * 0.36 - 26, 15, '{{company.name}}\n{{company.address}}\nTel: {{company.phone}}', { bold: true });
    t(mx + width * 0.37, my + 2, width * 0.3, 7, '{{title}}', { bold: true, uppercase: true, align: 'center', border: 'bottom', fontSize: 13 });
    t(mx + width * 0.37, my + 10, width * 0.3, 5, '{{reprint}}', { align: 'center', bold: true });
    t(mx + width * 0.69, my, width * 0.31, 11, handover ? '{{kind}} No: {{doc_no}}\nHanded over: {{handover_date}}' : '{{kind}} No: {{doc_no}}\nReceived: {{date}}', { align: 'right', bold: true });
    line(my + 17, { thickness: 2 });
    let y = my + 19;
    t(mx, y, width * 0.44, 13, 'CUSTOMER\n{{customer.name}}\n{{customer.details}}');
    t(mx + width * 0.46, y, width * 0.54, 13, 'ITEM\n{{item.description}}\n{{item.code}}  ·  {{unit_label}}');
    y += 15;
    t(mx, y, width, handover ? 17 : 23, 'Fault reported: {{fault}}\nAccessories: {{accessories}}\nCondition: {{condition}}\nWarranty: {{warranty}}', { border: 'all' });
    y += handover ? 19 : 25;
    if (handover) {
      t(mx, y, width, 14, 'Outcome: {{outcome}}\nReceived by: {{received_by}}\nNote: {{handover_note}}', { border: 'all', thickness: 2, bold: true });
      y += 16;
    }
    t(mx, y, width, 8, 'Warranty terms: {{warranty_terms}}', { fontSize: 8 });
    t(
      mx, y + 9, width, 5,
      handover
        ? 'I have received the above item in good condition, together with the accessories listed.'
        : 'Please bring this receipt when collecting the item. We are not responsible for items not collected within 60 days of notice.',
      { fontSize: 8 }
    );
    const bottom = roll ? y + 28 : H - my - 11;
    signatures(
      handover ? ['Customer signature (received)', 'Handed over by', 'Authorized signature'] : ['Customer signature', 'Received by', 'Authorized signature'],
      bottom, { bold: false }
    );
    t(mx, bottom + 7, width, 4, `System generated on {{printed_at}} · {{doc_no}}${handover ? ' · {{handled_by}}' : ''}`, { align: 'center', fontSize: 7.5 });
  } else if (key === 'purchase_grn' || key === 'purchase_return') {
    const grn = key === 'purchase_grn';
    let y = header(
      grn ? 'Goods Received Note' : 'Purchase Return',
      grn ? 'GRN: {{grn_no}}\nDate: {{grn_date}}' : 'Return: {{return_no}}\nDate: {{return_date}}'
    );
    t(right - 50, y, 50, 5, '{{reprint}}', { align: 'right', bold: true });
    y += 5;
    t(mx, y + 1, width * 0.55, 20, `${grn ? 'SUPPLIER' : 'RETURNED TO'}\n{{supplier.name}} ({{supplier.code}})\n{{supplier.phone}}\n{{supplier.address}}`);
    t(
      mx + width * 0.58, y + 1, width * 0.42, 20,
      grn
        ? 'Supplier ref: {{reference_no}}\nPO: {{purchase_order_no}}\nStore: {{store}}\nPayment: {{payment_status}}'
        : 'Original GRN: {{grn_no}}\nGRN date: {{grn_date}}\nStore: {{store}}\nReason: {{reason}}',
      { align: 'right' }
    );
    y += 23;

    const below = grn ? 48 : 40;
    const tableH = roll ? 20 : Math.max(20, H - my - y - below);
    const items = table(
      'items',
      grn ? ['no', 'item', 'serial', 'qty', 'free_qty', 'unit_cost', 'discount', 'net'] : ['no', 'item', 'serial', 'qty', 'unit_cost', 'amount'],
      y, tableH, { fontSize: font - 0.5 }
    );
    const f = { follows: items.id };
    const after = y + tableH + 1;
    const totalsX = mx + width * 0.52;
    const totalsW = width * 0.48;

    if (grn) {
      t(mx, after + 1, width * 0.48, 14, 'Total units ({{line_count}} lines): {{total_qty}}\nPaid by cash: {{pay.cash}}\nPaid by cheque: {{pay.cheque}}', { ...f, fontSize: font - 0.5 });
      t(totalsX, after + 1, totalsW, 9, 'Gross amount: {{gross_amount}}\nGRN discount: {{discount}}', { ...f, align: 'right' });
      t(totalsX, after + 10.5, totalsW, 5.5, 'Net amount: {{net_amount}}', { ...f, align: 'right', bold: true, border: 'top', fontSize: font + 2 });
      t(totalsX, after + 16.5, totalsW, 13, 'Paid amount: {{paid_amount}}\nReturned: {{returned_amount}}\nBalance due: {{balance_due}}', { ...f, align: 'right' });
      signatures(['Received by (Store)', 'Checked by', 'Authorized signature'], after + 38, f);
    } else {
      t(mx, after + 1, width * 0.48, 9, 'Total qty ({{line_count}} lines): {{total_qty}}\nRefund method: {{refund_method}}', { ...f, fontSize: font - 0.5 });
      t(totalsX, after + 1, totalsW, 5.5, 'Return total: {{total_amount}}', { ...f, align: 'right', bold: true, border: 'top', fontSize: font + 2 });
      t(totalsX, after + 7.5, totalsW, 9, 'Payable reduced: {{payable_adjustment}}\nSupplier refund: {{refund_amount}}', { ...f, align: 'right' });
      signatures(['Prepared by', 'Supplier acknowledgement', 'Authorized signature'], after + 30, f);
    }
    t(mx, roll ? after + (grn ? 46 : 38) : H - my - 4, width, 4, `System generated on {{printed_at}} · ${grn ? '{{grn_no}}' : '{{return_no}}'} · {{entered_by}}`, { align: 'center', fontSize: 7, ...(roll ? f : {}) });
  } else {
    font = 11;
    add('logo', mx, my, 24, 22);
    t(mx + 28, my, width - 28, 9, '{{company.name}}', { bold: true, uppercase: true, fontSize: 17 });
    t(mx + 28, my + 10, width - 28, 12, '{{company.address}}\nTel: {{company.phone}}  ·  Email: {{company.email}}', { fontSize: 10 });
    line(my + 25, { thickness: 2 });
    t(mx, my + 32, width * 0.55, 24, '{{recipient.name}}\n{{recipient.address}}');
    t(right - 48, my + 32, 48, 7, '{{copy_label}}', { align: 'center', bold: true, border: 'all', thickness: 2, fontSize: 9 });
    t(mx, my + 59, width * 0.5, 6, '{{date}}');
    t(mx, my + 70, width, 7, '{{title}}', { align: 'center', bold: true, uppercase: true, underline: true, fontSize: 12 });
    t(mx, my + 82, width, roll ? 140 : Math.max(30, H - my * 2 - 82), '{{body}}');
  }

  return {
    version: 1,
    paper: {
      width_mm: W,
      height_mm: H,
      margin_x_mm: paper.margin_x_mm ?? mx,
      margin_y_mm: paper.margin_y_mm ?? my,
      margin_top_mm: paper.margin_top_mm ?? paper.margin_y_mm ?? my,
      margin_bottom_mm: paper.margin_bottom_mm ?? paper.margin_y_mm ?? my,
      margin_left_mm: paper.margin_left_mm ?? paper.margin_x_mm ?? mx,
      margin_right_mm: paper.margin_right_mm ?? paper.margin_x_mm ?? mx,
    },
    font: { family: 'Arial, Helvetica, sans-serif', size: font },
    elements,
  };
}

function round(value: number): number {
  return Math.round(value * 2) / 2;
}
