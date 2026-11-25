'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { api, getApiErrorMessage } from '@/lib/api';
import { installmentReceiptPath, money, shortDate } from '@/lib/hp';
import { usePrintTracker } from '@/lib/print-tracker';
import { ReprintBadge } from '@/components/reprint-badge';
import { FeatureGate } from '@/components/feature-gate';
import { printPageCss, sheetVars, usePrintSize } from '@/lib/print-settings';
import { CustomPrint, usePrintDesign } from '@/components/print-design/custom-print';
import { installmentReceiptData } from '@/lib/print-design/data';

type ReceiptLine = {
  payment_no: string;
  instalment_no: number | null;
  instalment_date: string | null;
  principal_amount: number;
  penalty_amount: number;
  discount_amount: number;
  total_amount: number;
};

type InstallmentReceipt = {
  receipt_no: string;
  payment_date: string;
  payment_method: string;
  bank_account: { bank_name: string; account_no: string } | null;
  note: string | null;
  collected_by: string | null;
  status: 'active' | 'returned' | 'cancelled';
  cancel_reason?: string | null;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  replaced_by_receipt?: string | null;
  replaces_receipt?: string | null;
  lines: ReceiptLine[];
  totals: {
    principal: number;
    penalty: number;
    discount: number;
    total: number;
    balance_after: number;
    down_payment_outstanding: number;
  };
  next_due: { instalment_no: number; instalment_date: string; balance_amount: string | number } | null;
  agreement: {
    id: number;
    invoice_no: string;
    agreement_no: string;
    customer_code: string;
    customer_name: string;
    customer_nic: string | null;
    customer_phone: string | null;
    customer_address: string | null;
    schema_type: string;
    instalment: string | number;
    no_of_instalment: number;
    status: string;
  };
  company: { name: string; address: string | null; phone: string | null; logo: string | null } | null;
  branch: { name: string; phone: string | null; address: string | null } | null;
};

export default function InstallmentReceiptPrintPage() {
  return (
    <FeatureGate feature="installment_receipts">
      <InstallmentReceiptView />
    </FeatureGate>
  );
}

function InstallmentReceiptView() {
  const params = useParams<{ receiptNo: string }>();
  const receiptNo = decodeURIComponent(params.receiptNo);
  const [receipt, setReceipt] = useState<InstallmentReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasPrinted = useRef(false);
  const printTracker = usePrintTracker('hp-installment-receipt', receiptNo);
  // Paper size is set per installation (Developer > Print Settings).
  const paper = usePrintSize('installment_receipt');
  const design = usePrintDesign('installment_receipt');

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get<InstallmentReceipt>(`/v1/hp/installment-receipts/${encodeURIComponent(receiptNo)}`);
        setReceipt(response.data ?? null);
      } catch (loadError) {
        setError(getApiErrorMessage(loadError, 'Unable to prepare the receipt.'));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [receiptNo]);

  useEffect(() => {
    // A cancelled receipt is opened to look at, not to hand out: no automatic print.
    if (!receipt || !printTracker.ready || !design.canPrint || hasPrinted.current || receipt.status === 'cancelled') return;
    const timer = window.setTimeout(() => {
      window.print();
      hasPrinted.current = true;
    }, 350);
    return () => window.clearTimeout(timer);
  }, [receipt, printTracker.ready, design.canPrint]);

  if (error) return <div className="rounded-xl bg-rose-50 p-5 text-rose-700">{error}</div>;
  if (!receipt) return <div className="p-12 text-center text-slate-400">Preparing receipt...</div>;

  const { agreement, company, branch, totals } = receipt;
  const address = company?.address || branch?.address;
  const phone = branch?.phone || company?.phone;

  return (
    <div className="mx-auto w-fit print:w-auto">
      <style>{`
        @media print {
          ${printPageCss(paper)}
        }
        .receipt-sheet { font-family: Arial, Helvetica, sans-serif; font-size: 12px; }
        .receipt-sheet, .receipt-sheet * { color: #000 !important; }
        .receipt-sheet .amount { white-space: nowrap; font-variant-numeric: tabular-nums; }
      `}</style>

      <div className="mb-5 flex items-center justify-between gap-4 print:hidden">
        <Link href="/dashboard/installments" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
          <ArrowLeft className="h-4 w-4" />
          Installments
        </Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">
          <Printer className="h-4 w-4" />
          {printTracker.isReprint ? 'Reprint receipt' : 'Print receipt'}
        </button>
      </div>
      {receipt.status === 'cancelled' && (
        <div style={sheetVars(paper)} className="mb-5 w-[var(--sheet-w)] rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 print:hidden">
          <div className="font-bold">This receipt was cancelled{receipt.cancelled_by ? ` by ${receipt.cancelled_by}` : ''}{receipt.cancelled_at ? ` on ${shortDate(receipt.cancelled_at)}` : ''}.</div>
          {receipt.cancel_reason && <div className="mt-1">Reason: {receipt.cancel_reason}</div>}
          {receipt.replaced_by_receipt && (
            <Link href={installmentReceiptPath(receipt.replaced_by_receipt)} className="mt-1 inline-block font-semibold text-indigo-700 underline">
              Open corrected receipt {receipt.replaced_by_receipt}
            </Link>
          )}
        </div>
      )}

      <CustomPrint state={design} printCount={printTracker.printCount} documents={() => [installmentReceiptData(receipt)]}>
      <article style={sheetVars(paper)} className="receipt-sheet w-[var(--sheet-w)] bg-white p-[var(--sheet-pad)] leading-snug shadow-sm ring-1 ring-slate-200 print:w-full print:p-0 print:shadow-none print:ring-0">
        <header className="flex items-start justify-between gap-3 border-b border-black pb-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {company?.logo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={company.logo} alt="" className="h-[16mm] w-[20mm] shrink-0 object-contain" />
            )}
            <div className="min-w-0">
              <div className="text-[16px] font-black uppercase leading-tight">{company?.name || 'HP-Kreethya'}</div>
              {address && <div className="whitespace-pre-line text-[11px]">{address}</div>}
              {phone && <div className="text-[11px]">Tel: {phone}</div>}
            </div>
          </div>
          <dl className="grid shrink-0 grid-cols-[auto_auto] gap-x-2 gap-y-0.5 text-[11px]">
            <dt>Receipt No</dt>
            <dd className="text-right font-mono font-bold">{receipt.receipt_no}</dd>
            <dt>Date</dt>
            <dd className="text-right font-semibold">{shortDate(receipt.payment_date)}</dd>
          </dl>
        </header>

        <div className="relative mt-2 flex justify-center">
          <h1 className="border-b-2 border-black px-3 pb-0.5 text-[15px] font-black uppercase tracking-[0.2em]">Installment Receipt</h1>
          <ReprintBadge printCount={printTracker.printCount} className="absolute right-0 top-0" />
        </div>
        {receipt.status === 'returned' && (
          <div className="mt-2 border-2 border-black py-1 text-center text-[12px] font-black uppercase tracking-widest">Cheque returned · Payment cancelled</div>
        )}
        {receipt.status === 'cancelled' && (
          <div className="mt-2 border-2 border-black py-1 text-center text-[12px] font-black uppercase tracking-widest">
            Cancelled{receipt.replaced_by_receipt ? ` · Replaced by ${receipt.replaced_by_receipt}` : ''}
          </div>
        )}
        {receipt.replaces_receipt && (
          <div className="mt-2 text-center text-[11px] font-semibold">Corrected receipt · replaces {receipt.replaces_receipt}</div>
        )}

        <section className="mt-3 grid grid-cols-2 gap-4 text-[11.5px]">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase">Received from</div>
            <div className="text-[13px] font-bold">{agreement.customer_name}</div>
            {agreement.customer_nic && <div>NIC: {agreement.customer_nic}</div>}
            {agreement.customer_phone && <div>{agreement.customer_phone}</div>}
            {agreement.customer_address && <div className="whitespace-pre-line">{agreement.customer_address}</div>}
          </div>
          <dl className="grid h-fit grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
            <dt>Agreement</dt><dd className="text-right font-semibold">{agreement.agreement_no}</dd>
            <dt>Invoice</dt><dd className="text-right font-semibold">{agreement.invoice_no}</dd>
            <dt>Scheme</dt><dd className="text-right font-semibold">{agreement.schema_type}</dd>
            <dt>Monthly</dt><dd className="amount text-right font-semibold">{money(agreement.instalment)}</dd>
          </dl>
        </section>

        <table className="mt-3 w-full text-[11px]">
          <thead>
            <tr className="border-b border-black text-left text-[10px] uppercase">
              <th className="py-1">Inst.</th>
              <th className="py-1">Due date</th>
              <th className="py-1 text-right">Principal</th>
              <th className="py-1 text-right">Penalty</th>
              <th className="py-1 text-right">Discount</th>
              <th className="py-1 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((line) => (
              <tr key={line.payment_no} className="border-b border-slate-300">
                <td className="py-1 font-semibold">#{line.instalment_no ?? '—'}</td>
                <td className="py-1">{line.instalment_date ? shortDate(line.instalment_date) : '—'}</td>
                <td className="amount py-1 text-right">{money(line.principal_amount)}</td>
                <td className="amount py-1 text-right">{line.penalty_amount ? money(line.penalty_amount) : '—'}</td>
                <td className="amount py-1 text-right">{line.discount_amount ? money(line.discount_amount) : '—'}</td>
                <td className="amount py-1 text-right font-semibold">{money(line.total_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="mt-3 grid grid-cols-2 gap-4 text-[11.5px]">
          <dl className="grid h-fit grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
            <dt>Paid by</dt>
            <dd className="text-right font-semibold capitalize">{receipt.payment_method.replaceAll('_', ' ')}</dd>
            {receipt.bank_account && <><dt>Account</dt><dd className="text-right">{receipt.bank_account.bank_name} · {receipt.bank_account.account_no}</dd></>}
            {receipt.collected_by && <><dt>Collected by</dt><dd className="text-right">{receipt.collected_by}</dd></>}
            {receipt.next_due && <><dt>Next due</dt><dd className="text-right font-semibold">#{receipt.next_due.instalment_no} · {shortDate(receipt.next_due.instalment_date)}</dd></>}
          </dl>
          <dl className="space-y-0.5">
            {totals.penalty > 0 && <div className="flex justify-between"><dt>Penalty</dt><dd className="amount">{money(totals.penalty)}</dd></div>}
            {totals.discount > 0 && <div className="flex justify-between"><dt>Discount</dt><dd className="amount">{money(totals.discount)}</dd></div>}
            <div className="flex justify-between border-t-2 border-black pt-1 text-[14px] font-black"><dt>Amount received</dt><dd className="amount">{money(totals.total)}</dd></div>
            <div className="flex justify-between font-bold"><dt>Installment balance</dt><dd className="amount">{money(totals.balance_after)}</dd></div>
            {totals.down_payment_outstanding > 0 && <div className="flex justify-between font-bold"><dt>Down payment due</dt><dd className="amount">{money(totals.down_payment_outstanding)}</dd></div>}
          </dl>
        </section>

        {receipt.note && <p className="mt-2 text-[11px]">Note: {receipt.note}</p>}

        <section className="mt-8 grid grid-cols-2 gap-10 text-center text-[11px] font-semibold">
          <div className="border-t border-black pt-1">Customer signature</div>
          <div className="border-t border-black pt-1">Cashier</div>
        </section>

        <footer className="mt-3 text-center text-[9px]">
          Thank you for your payment · System generated on {new Date().toLocaleString('en-LK')}
        </footer>
      </article>
      </CustomPrint>
    </div>
  );
}
