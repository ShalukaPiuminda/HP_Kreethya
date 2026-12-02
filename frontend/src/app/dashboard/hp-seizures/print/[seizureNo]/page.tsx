'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, Printer } from 'lucide-react';
import { Letterhead } from '@/components/letterhead';
import { ReprintBadge } from '@/components/reprint-badge';
import { OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { money, shortDate } from '@/lib/hp';
import { type SeizurePrint, seizureApiPath } from '@/lib/hp-seizures';
import { printPageCss, usePrintSize } from '@/lib/print-settings';

/** Printable seizing order handed to the collector. Printing it is recorded (later copies show "Reprint"). */
export default function SeizureOrderPrintPage() {
  const params = useParams<{ seizureNo: string }>();
  const seizureNo = decodeURIComponent(params.seizureNo);
  const [data, setData] = useState<SeizurePrint | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Copies printed before this one; a later copy shows the reprint mark.
  const [printCount, setPrintCount] = useState(0);
  const paper = usePrintSize('reminder_letter');

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get<SeizurePrint>(seizureApiPath(seizureNo, 'print'));
        setData(response.data || null);
        setPrintCount(response.data?.seizure.print_count ?? 0);
      } catch (loadError) {
        setError(getApiErrorMessage(loadError));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [seizureNo]);

  async function print() {
    window.print();
    try {
      const response = await api.post<{ print_count: number }>(seizureApiPath(seizureNo, 'printed'), {});
      setPrintCount(response.data?.print_count ?? printCount + 1);
    } catch {
      // The order printed; only the reprint counter failed.
    }
  }

  if (error && !data) return <div className="rounded-xl bg-rose-50 p-5 text-rose-700">{error}</div>;
  if (!data) return <div className="p-12 text-center text-slate-400">Preparing seizing order...</div>;

  const { seizure, agreement, arrears, guarantors } = data;
  const outstanding = Number(agreement.outstanding_amount || 0) + Number(agreement.down_payment_outstanding || 0);

  return (
    <div className="mx-auto max-w-4xl print:max-w-none">
      <style>{`@media print { ${printPageCss(paper)} }`}</style>

      <div className="mb-5 space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/dashboard/hp-seizures" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600"><ArrowLeft className="h-4 w-4" /> Seized items</Link>
          <button onClick={() => void print()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white"><Printer className="h-4 w-4" /> Print / Save PDF</button>
        </div>
        {seizure.status !== 'ordered' && (
          <OperationNotice type="warning">This seizing order is {seizure.status}. Print it only for your records.</OperationNotice>
        )}
      </div>

      <article className="paper min-h-[1050px] bg-white p-12 text-slate-950 shadow-sm ring-1 ring-slate-200 print:min-h-0 print:p-0 print:shadow-none print:ring-0">
        <Letterhead company={data.company} branch={data.branch} />

        <div className="mt-6 flex items-start justify-between gap-6">
          <div>
            <h1 className="text-xl font-black uppercase tracking-wide">Seizing Order</h1>
            <div className="mt-1 text-sm">No. <span className="font-semibold">{seizure.seizure_no}</span> · Date {shortDate(seizure.order_date)}</div>
          </div>
          <ReprintBadge printCount={printCount} />
        </div>

        <section className="mt-6 grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm">
          <Row label="Agreement No" value={agreement.agreement_no} />
          <Row label="Agreement date" value={shortDate(agreement.invoice_date)} />
          <Row label="Hirer" value={`${agreement.customer_name}${agreement.customer_nic ? ` (${agreement.customer_nic})` : ''}`} />
          <Row label="Phone" value={agreement.customer_phone || '—'} />
          <div className="col-span-2"><Row label="Address" value={agreement.customer_address || '—'} /></div>
          {guarantors.map((guarantor, index) => (
            <div key={guarantor.Code} className="col-span-2"><Row label={`Guarantor ${index + 1}`} value={`${guarantor.name}${guarantor.NIC ? ` (${guarantor.NIC})` : ''}${guarantor.phone ? ` · ${guarantor.phone}` : ''}${guarantor.address ? ` · ${guarantor.address}` : ''}`} /></div>
          ))}
        </section>

        <section className="mt-6">
          <h2 className="mb-2 text-sm font-bold uppercase">Goods to be repossessed</h2>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-y-2 border-slate-900 text-left">
                <th className="py-1.5 pr-3">Item</th>
                <th className="py-1.5 pr-3">Serial / batch</th>
                <th className="py-1.5 text-right">Qty</th>
              </tr>
            </thead>
            <tbody>
              {seizure.details.map((detail) => (
                <tr key={detail.id} className="border-b border-slate-300">
                  <td className="py-1.5 pr-3">{detail.item_description || detail.item_code}<div className="text-xs text-slate-600">{detail.item_code}</div></td>
                  <td className="py-1.5 pr-3">{detail.serial_numbers?.length ? detail.serial_numbers.join(', ') : detail.original_batch_no || '—'}</td>
                  <td className="py-1.5 text-right">{detail.qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="mt-6 grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm">
          <Row label="Contract value" value={money(agreement.contract_amount)} />
          <Row label="Paid so far" value={money(agreement.paid_amount)} />
          {arrears && <Row label="Arrears" value={`${money(arrears.arrears_amount)} (${arrears.overdue_installments} installments since ${shortDate(arrears.oldest_due_date)})`} />}
          <Row label="Total outstanding" value={money(outstanding)} strong />
        </section>

        <p className="mt-6 text-[14px] leading-6">
          The hirer has failed to settle the installments due on the above agreement despite reminders. Under the terms of the agreement, the bearer of this order is authorised to repossess the above goods on behalf of {data.company?.name || 'the company'} and return them to the shop.
        </p>
        {seizure.reason && <p className="mt-4 text-sm"><span className="font-semibold">Remarks:</span> {seizure.reason}</p>}

        <section className="mt-16 grid grid-cols-3 gap-8 text-center text-sm">
          <Signature label="Authorised officer" />
          <Signature label={seizure.collector_name ? `Collector: ${seizure.collector_name}` : 'Collector'} />
          <Signature label="Hirer acknowledgement" />
        </section>
      </article>
    </div>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className="w-32 shrink-0 text-slate-600">{label}</span>
      <span className={strong ? 'font-bold' : 'font-medium'}>{value}</span>
    </div>
  );
}

function Signature({ label }: { label: string }) {
  return (
    <div>
      <div className="border-t border-dotted border-slate-900 pt-1.5">{label}</div>
    </div>
  );
}
