'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { api, getApiErrorMessage } from '@/lib/api';
import { formatCurrency } from '@/lib/inventory';
import { displayDate, numeric, type PurchaseReceipt } from '@/lib/purchases';
import { isLandscape, printPageCss, sheetVars, usePrintSize } from '@/lib/print-settings';
import { usePrintTracker } from '@/lib/print-tracker';
import { ReprintBadge } from '@/components/reprint-badge';
import { CustomPrint, usePrintDesign, type PrintParty } from '@/components/print-design/custom-print';
import { grnData } from '@/lib/print-design/data';

interface GrnPrintPayload {
  receipt: PurchaseReceipt;
  company: PrintParty | null;
  branch: PrintParty | null;
}

/** Keeps background fills (table head) when the browser prints. */
const PRINT_EXACT = 'print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]';

const amount = (value: string | number | null | undefined) =>
  numeric(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function GrnPrintPage() {
  const params = useParams<{ id: string }>();
  const [payload, setPayload] = useState<GrnPrintPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasPrinted = useRef(false);
  const printTracker = usePrintTracker('purchase-grn', params.id);
  // Paper size is set per installation (Developer > Print Settings).
  const paper = usePrintSize('purchase_grn');
  const compact = isLandscape(paper);
  const design = usePrintDesign('purchase_grn');

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get<GrnPrintPayload>(`/v1/purchase-receipts/${params.id}/print-data`);
        setPayload(response.data ?? null);
      } catch (loadError) {
        setError(getApiErrorMessage(loadError, 'Unable to prepare the GRN print view.'));
      }
    }, 0);

    return () => window.clearTimeout(timer);
  }, [params.id]);

  useEffect(() => {
    if (!payload || !printTracker.ready || !design.canPrint || hasPrinted.current) return;

    const timer = window.setTimeout(() => {
      window.print();
      hasPrinted.current = true;
    }, 350);

    return () => window.clearTimeout(timer);
  }, [payload, printTracker.ready, design.canPrint]);

  if (error) {
    return <div className="rounded-xl bg-rose-50 p-5 text-rose-700">{error}</div>;
  }

  if (!payload) {
    return <div className="p-12 text-center text-slate-400">Preparing printable GRN...</div>;
  }

  const { receipt, company, branch } = payload;
  const address = company?.address || branch?.address;
  const net = numeric(receipt.Net_Amount);
  const paid = numeric(receipt.paid_amount);
  const returned = numeric(receipt.returned_amount);
  const billedQty = receipt.details.reduce((sum, line) => sum + line.QTY, 0);
  const freeQty = receipt.details.reduce((sum, line) => sum + numeric(line.free_qty), 0);

  return (
    <div className="mx-auto w-fit print:w-auto">
      <style>{`
        @media print {
          ${printPageCss(paper)}
        }
        .grn-sheet { font-family: Arial, Helvetica, sans-serif; font-size: 12px; font-weight: 500; }
        .grn-sheet, .grn-sheet * { color: #000 !important; }
        .grn-sheet table { font-size: 11px; }
        .grn-sheet th { background: white; font-size: 10.5px; border-bottom: 1px solid black; }
        .grn-sheet td { padding: 4px 3px; border: 0; overflow-wrap: anywhere; }
        .grn-sheet tbody tr { border-bottom: 1px dotted #999; }
        .grn-sheet .amount { white-space: nowrap; overflow-wrap: normal; font-variant-numeric: tabular-nums; }
        .grn-closing { break-inside: avoid; page-break-inside: avoid; }
      `}</style>

      <div className="mb-5 flex items-center justify-between gap-4 print:hidden">
        <Link href="/dashboard/purchases" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
          <ArrowLeft className="h-4 w-4" />
          Purchase receipts
        </Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">
          <Printer className="h-4 w-4" />
          Print / Save PDF
        </button>
      </div>

      <CustomPrint state={design} printCount={printTracker.printCount} documents={() => [grnData(receipt)]}>
        <article style={sheetVars(paper)} className="paper grn-sheet flex w-[var(--sheet-w)] flex-col bg-white p-[var(--sheet-pad)] text-[11px] leading-snug text-slate-950 shadow-sm ring-1 ring-slate-200 print:w-full print:p-0 print:shadow-none print:ring-0">
          <header className="grid grid-cols-[1fr_auto] items-start gap-3 border-b border-slate-300 pb-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {company?.logo && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={company.logo} alt="" className={`${compact ? 'h-[16mm] w-[22mm]' : 'h-[20mm] w-[24mm]'} shrink-0 object-contain`} />
              )}
              <div className="min-w-0">
                <div className="text-[17px] font-black uppercase leading-tight tracking-tight">{company?.name || 'HP-Kreethya'}</div>
                {address && <div className="mt-0.5 whitespace-pre-line text-[12px]">{address}</div>}
                {(company?.phone || branch?.phone) && <div className="text-[11px]">Tel: {company?.phone || branch?.phone}</div>}
              </div>
            </div>
            <dl className="grid grid-cols-[auto_auto] gap-x-2 gap-y-0.5 pt-1 text-[11px]">
              <dt>GRN No</dt>
              <dd className="text-right font-mono font-bold">{receipt.Invoice_no}</dd>
              <dt>Date</dt>
              <dd className="text-right font-semibold">{displayDate(receipt.Invoice_date)}</dd>
            </dl>
          </header>

          <div className="relative mt-1 flex justify-center">
            <h1 className="w-fit border-b-2 border-slate-900 px-3 pb-0.5 text-[16px] font-black uppercase tracking-[0.25em]">Goods Received Note</h1>
            <ReprintBadge printCount={printTracker.printCount} className="absolute right-0 top-0" />
          </div>

          <section className="mt-2 grid grid-cols-2 items-start gap-4">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wide">Supplier</div>
              <div className="mt-0.5 text-[13px] font-bold">{receipt.supplier?.name || receipt.supplier_code}</div>
              <div className="font-mono">{receipt.supplier_code}</div>
              {receipt.supplier?.phone && <div>{receipt.supplier.phone}</div>}
              {receipt.supplier?.address && <div className="mt-0.5 whitespace-pre-line">{receipt.supplier.address}</div>}
            </div>
            <dl className="ml-auto grid h-fit w-full max-w-[70mm] grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
              <dt>Supplier ref</dt>
              <dd className="text-right font-semibold">{receipt.Ref_no || '—'}</dd>
              <dt>Purchase order</dt>
              <dd className="text-right font-semibold">{receipt.purchase_order_no || 'Direct receipt'}</dd>
              <dt>Receiving store</dt>
              <dd className="text-right font-semibold">{receipt.store?.name || `Store ${receipt.store_id}`}</dd>
              <dt>Payment status</dt>
              <dd className="text-right font-semibold capitalize">{receipt.payment_status}</dd>
            </dl>
          </section>

          <section className="mt-2">
            <div className="mb-1 text-right text-[10px] font-semibold">All amounts in LKR</div>
            <table className="w-full table-fixed">
              <colgroup>
                <col className="w-[5%]" />
                <col />
                <col className="w-[16%]" />
                <col className="w-[6%]" />
                <col className="w-[6%]" />
                <col className="w-[13%]" />
                <col className="w-[11%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead className={`text-left uppercase ${PRINT_EXACT}`}>
                <tr>
                  <th className="px-1 py-0.5">#</th>
                  <th className="px-1 py-0.5">Item</th>
                  <th className="px-1 py-0.5">Batch / Serial</th>
                  <th className="px-1 py-0.5 text-right">Qty</th>
                  <th className="px-1 py-0.5 text-right">Free</th>
                  <th className="px-1 py-0.5 text-right">Unit cost</th>
                  <th className="px-1 py-0.5 text-right">Discount</th>
                  <th className="px-1 py-0.5 text-right">Net value</th>
                </tr>
              </thead>
              <tbody>
                {receipt.details.map((detail, index) => (
                  <tr key={detail.id} className="break-inside-avoid align-top">
                    <td>{index + 1}</td>
                    <td>
                      <div className="font-semibold">{detail.Item_code}</div>
                      <div>{detail.Item_description || detail.item?.item_description || '—'}</div>
                    </td>
                    <td className="text-[10px]">{detail.serial_numbers?.join(', ') || detail.batch_no || '—'}</td>
                    <td className="text-right">{detail.QTY}</td>
                    <td className="text-right">{numeric(detail.free_qty) > 0 ? detail.free_qty : '—'}</td>
                    <td className="amount text-right">{amount(detail.Unit_price)}</td>
                    <td className="amount text-right">{amount(detail.Discount)}</td>
                    <td className="amount text-right font-bold">{amount(detail.Net_value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="grn-closing">
            <section className="mt-2 grid grid-cols-2 gap-4 border-t border-black pt-1.5">
              <div className="grid h-fit gap-0.5">
                <div className="flex justify-between"><span>Lines</span><span className="font-semibold">{receipt.details.length}</span></div>
                <div className="flex justify-between"><span>Billed qty</span><span className="font-semibold">{billedQty}</span></div>
                <div className="flex justify-between"><span>Free qty</span><span className="font-semibold">{freeQty}</span></div>
                <div className="flex justify-between"><span>Paid by cash</span><span className="font-semibold">{formatCurrency(numeric(receipt.cash_payment))}</span></div>
                <div className="flex justify-between"><span>Paid by cheque</span><span className="font-semibold">{formatCurrency(numeric(receipt.cheque_payment))}</span></div>
              </div>

              <dl className="space-y-0.5">
                <div className="flex justify-between"><dt>Gross amount</dt><dd className="font-semibold">{formatCurrency(numeric(receipt.Gross_Amount))}</dd></div>
                <div className="flex justify-between">
                  <dt>GRN discount{receipt.discount_type === 'percent' && numeric(receipt.discount_value) > 0 ? ` (${numeric(receipt.discount_value)}%)` : ''}</dt>
                  <dd className="font-semibold">{formatCurrency(numeric(receipt.Discount))}</dd>
                </div>
                <div className="flex justify-between border-t-2 border-slate-900 pt-0.5 text-[13px] font-black"><dt>Net amount</dt><dd>{formatCurrency(net)}</dd></div>
                <div className="flex justify-between"><dt>Paid amount</dt><dd className="font-semibold">{formatCurrency(paid)}</dd></div>
                {returned > 0 && <div className="flex justify-between"><dt>Returned to supplier</dt><dd className="font-semibold">{formatCurrency(returned)}</dd></div>}
                <div className="flex justify-between font-bold"><dt>Balance due</dt><dd>{formatCurrency(Math.max(0, net - paid - returned))}</dd></div>
              </dl>
            </section>

            <section className="mt-2 grid grid-cols-3 gap-6 pt-10 text-center">
              {['Received by (Store)', 'Checked by', 'Authorized signature'].map((label) => (
                <div key={label} className="border-t border-black pt-1 text-[11px] font-semibold">{label}</div>
              ))}
            </section>

            {!compact && (
              <footer className="mt-3 text-center text-[9px]">
                System generated on {new Date().toLocaleString('en-LK')} · {receipt.Invoice_no}{receipt.UID ? ` · ${receipt.UID}` : ''}
              </footer>
            )}
          </div>
        </article>
      </CustomPrint>
    </div>
  );
}
