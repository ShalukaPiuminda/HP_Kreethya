'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { api, getApiErrorMessage } from '@/lib/api';
import { formatCurrency } from '@/lib/inventory';
import { displayDate, numeric, type PurchaseReturn } from '@/lib/purchases';
import { isLandscape, printPageCss, sheetVars, usePrintSize } from '@/lib/print-settings';
import { usePrintTracker } from '@/lib/print-tracker';
import { ReprintBadge } from '@/components/reprint-badge';
import { CustomPrint, usePrintDesign, type PrintParty } from '@/components/print-design/custom-print';
import { purchaseReturnData, refundMethodLabel } from '@/lib/print-design/data';

interface PurchaseReturnPrintPayload {
  purchase_return: PurchaseReturn;
  company: PrintParty | null;
  branch: PrintParty | null;
}

/** Keeps background fills (table head) when the browser prints. */
const PRINT_EXACT = 'print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]';

const amount = (value: string | number | null | undefined) =>
  numeric(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function PurchaseReturnPrintPage() {
  const params = useParams<{ id: string }>();
  const [payload, setPayload] = useState<PurchaseReturnPrintPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasPrinted = useRef(false);
  const printTracker = usePrintTracker('purchase-return', params.id);
  // Paper size is set per installation (Developer > Print Settings).
  const paper = usePrintSize('purchase_return');
  const compact = isLandscape(paper);
  const design = usePrintDesign('purchase_return');

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get<PurchaseReturnPrintPayload>(`/v1/purchase-returns/${params.id}/print-data`);
        setPayload(response.data ?? null);
      } catch (loadError) {
        setError(getApiErrorMessage(loadError, 'Unable to prepare the purchase return print view.'));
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
    return <div className="p-12 text-center text-slate-400">Preparing printable purchase return...</div>;
  }

  const { purchase_return: purchaseReturn, company, branch } = payload;
  const address = company?.address || branch?.address;
  const refund = numeric(purchaseReturn.refund_amount);

  return (
    <div className="mx-auto w-fit print:w-auto">
      <style>{`
        @media print {
          ${printPageCss(paper)}
        }
        .return-sheet { font-family: Arial, Helvetica, sans-serif; font-size: 12px; font-weight: 500; }
        .return-sheet, .return-sheet * { color: #000 !important; }
        .return-sheet table { font-size: 11px; }
        .return-sheet th { background: white; font-size: 10.5px; border-bottom: 1px solid black; }
        .return-sheet td { padding: 4px 3px; border: 0; overflow-wrap: anywhere; }
        .return-sheet tbody tr { border-bottom: 1px dotted #999; }
        .return-sheet .amount { white-space: nowrap; overflow-wrap: normal; font-variant-numeric: tabular-nums; }
        .return-closing { break-inside: avoid; page-break-inside: avoid; }
      `}</style>

      <div className="mb-5 flex items-center justify-between gap-4 print:hidden">
        <Link href="/dashboard/purchase-returns" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
          <ArrowLeft className="h-4 w-4" />
          Purchase returns
        </Link>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">
          <Printer className="h-4 w-4" />
          Print / Save PDF
        </button>
      </div>

      <CustomPrint state={design} printCount={printTracker.printCount} documents={() => [purchaseReturnData(purchaseReturn)]}>
        <article style={sheetVars(paper)} className="paper return-sheet flex w-[var(--sheet-w)] flex-col bg-white p-[var(--sheet-pad)] text-[11px] leading-snug text-slate-950 shadow-sm ring-1 ring-slate-200 print:w-full print:p-0 print:shadow-none print:ring-0">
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
              <dt>Return No</dt>
              <dd className="text-right font-mono font-bold">{purchaseReturn.return_no}</dd>
              <dt>Date</dt>
              <dd className="text-right font-semibold">{displayDate(purchaseReturn.return_date)}</dd>
            </dl>
          </header>

          <div className="relative mt-1 flex justify-center">
            <h1 className="w-fit border-b-2 border-slate-900 px-3 pb-0.5 text-[16px] font-black uppercase tracking-[0.25em]">Purchase Return</h1>
            <ReprintBadge printCount={printTracker.printCount} className="absolute right-0 top-0" />
          </div>

          <section className="mt-2 grid grid-cols-2 items-start gap-4">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wide">Returned to</div>
              <div className="mt-0.5 text-[13px] font-bold">{purchaseReturn.supplier?.name || purchaseReturn.supplier_code}</div>
              <div className="font-mono">{purchaseReturn.supplier_code}</div>
              {purchaseReturn.supplier?.phone && <div>{purchaseReturn.supplier.phone}</div>}
              {purchaseReturn.supplier?.address && <div className="mt-0.5 whitespace-pre-line">{purchaseReturn.supplier.address}</div>}
            </div>
            <dl className="ml-auto grid h-fit w-full max-w-[75mm] grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
              <dt>Original GRN</dt>
              <dd className="text-right font-mono font-semibold">{purchaseReturn.grn_no}</dd>
              {purchaseReturn.purchase?.Invoice_date && (
                <>
                  <dt>GRN date</dt>
                  <dd className="text-right font-semibold">{displayDate(purchaseReturn.purchase.Invoice_date)}</dd>
                </>
              )}
              <dt>Store</dt>
              <dd className="text-right font-semibold">{purchaseReturn.store?.name || (purchaseReturn.store_id ? `Store ${purchaseReturn.store_id}` : '—')}</dd>
              <dt>Reason</dt>
              <dd className="text-right font-semibold">{purchaseReturn.reason || '—'}</dd>
            </dl>
          </section>

          <section className="mt-2">
            <div className="mb-1 text-right text-[10px] font-semibold">All amounts in LKR</div>
            <table className="w-full table-fixed">
              <colgroup>
                <col className="w-[5%]" />
                <col />
                <col className="w-[20%]" />
                <col className="w-[7%]" />
                <col className="w-[15%]" />
                <col className="w-[16%]" />
              </colgroup>
              <thead className={`text-left uppercase ${PRINT_EXACT}`}>
                <tr>
                  <th className="px-1 py-0.5">#</th>
                  <th className="px-1 py-0.5">Item</th>
                  <th className="px-1 py-0.5">Batch / Serial</th>
                  <th className="px-1 py-0.5 text-right">Qty</th>
                  <th className="px-1 py-0.5 text-right">Unit cost</th>
                  <th className="px-1 py-0.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {purchaseReturn.details.map((detail, index) => (
                  <tr key={detail.id} className="break-inside-avoid align-top">
                    <td>{index + 1}</td>
                    <td>
                      <div className="font-semibold">{detail.item_code}</div>
                      <div>{detail.item?.item_description || '—'}</div>
                    </td>
                    <td className="text-[10px]">{detail.serial_numbers?.join(', ') || detail.batch_no || '—'}</td>
                    <td className="text-right">{detail.qty}</td>
                    <td className="amount text-right">{amount(detail.unit_cost)}</td>
                    <td className="amount text-right font-bold">{amount(detail.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="return-closing">
            <section className="mt-2 grid grid-cols-2 gap-4 border-t border-black pt-1.5">
              <div className="grid h-fit gap-0.5">
                <div className="flex justify-between"><span>Lines</span><span className="font-semibold">{purchaseReturn.details.length}</span></div>
                <div className="flex justify-between"><span>Total qty</span><span className="font-semibold">{purchaseReturn.details.reduce((sum, line) => sum + line.qty, 0)}</span></div>
                {refund > 0 && (
                  <div className="flex justify-between"><span>Refund method</span><span className="font-semibold">{refundMethodLabel(purchaseReturn.refund_method) || '—'}</span></div>
                )}
              </div>

              <dl className="space-y-0.5">
                <div className="flex justify-between border-t-2 border-slate-900 pt-0.5 text-[13px] font-black"><dt>Return total</dt><dd>{formatCurrency(numeric(purchaseReturn.total_amount))}</dd></div>
                <div className="flex justify-between"><dt>Payable reduced</dt><dd className="font-semibold">{formatCurrency(numeric(purchaseReturn.payable_adjustment))}</dd></div>
                <div className="flex justify-between"><dt>Refund due from supplier</dt><dd className="font-semibold">{formatCurrency(refund)}</dd></div>
              </dl>
            </section>

            <section className="mt-2 grid grid-cols-3 gap-6 pt-10 text-center">
              {['Prepared by', 'Supplier acknowledgement', 'Authorized signature'].map((label) => (
                <div key={label} className="border-t border-black pt-1 text-[11px] font-semibold">{label}</div>
              ))}
            </section>

            {!compact && (
              <footer className="mt-3 text-center text-[9px]">
                System generated on {new Date().toLocaleString('en-LK')} · {purchaseReturn.return_no}{purchaseReturn.UID ? ` · ${purchaseReturn.UID}` : ''}
              </footer>
            )}
          </div>
        </article>
      </CustomPrint>
    </div>
  );
}
