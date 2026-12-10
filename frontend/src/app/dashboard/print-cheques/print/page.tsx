'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Printer, TriangleAlert } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';
import { usePrintDesign, withCommonFields } from '@/components/print-design/custom-print';
import { DesignedDocument } from '@/components/print-design/designed-document';
import { api, getApiErrorMessage } from '@/lib/api';
import { chequeLayoutKey, type SupplierChequePrint } from '@/lib/cheques';
import { chequeData, type ChequePrintValues } from '@/lib/print-design/data';
import { defaultTemplate } from '@/lib/print-design/defaults';
import { usePrintSize } from '@/lib/print-settings';
import { usePrintTracker } from '@/lib/print-tracker';

export default function ChequePrintPage() {
  return (
    <Suspense fallback={null}>
      <ChequePrint />
    </Suspense>
  );
}

/** Manual cheques arrive as query values: bank, payee, amount, date, memo, bank_name, account_no, cheque_no. */
function manualValues(params: URLSearchParams): (ChequePrintValues & { bankId: string | null }) | null {
  if (params.get('manual') !== '1') return null;
  return {
    bankId: params.get('bank'),
    payee: params.get('payee') ?? '',
    amount: params.get('amount') ?? '0',
    date: params.get('date') ?? '',
    chequeNo: params.get('cheque_no'),
    bank: params.get('bank_name'),
    accountNo: params.get('account_no'),
    memo: params.get('memo'),
  };
}

function ChequePrint() {
  const params = useSearchParams();
  const confirm = useConfirm();
  const chequeId = params.get('cheque');
  const manual = useMemo(() => manualValues(new URLSearchParams(params.toString())), [params]);
  const [cheque, setCheque] = useState<SupplierChequePrint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accountPayee, setAccountPayee] = useState(params.get('ac_payee') !== '0');
  const [notNegotiable, setNotNegotiable] = useState(params.get('not_negotiable') === '1');
  const [dateOverride, setDateOverride] = useState('');

  useEffect(() => {
    if (!chequeId) return;
    let live = true;
    api
      .get<SupplierChequePrint>(`/v1/cheques/supplier/${chequeId}/print`)
      .then((res) => live && setCheque(res.data ?? null))
      .catch((loadError) => live && setError(getApiErrorMessage(loadError, 'Unable to load the cheque.')));
    return () => {
      live = false;
    };
  }, [chequeId]);

  const bankId = cheque?.source_bank_detail_id ?? manual?.bankId ?? null;
  const design = usePrintDesign(chequeLayoutKey(bankId));
  const paper = usePrintSize('cheque');
  const tracker = usePrintTracker(chequeId ? 'supplier-cheque' : null, chequeId);

  const values: ChequePrintValues | null = cheque
    ? {
        payee: cheque.payee,
        amount: cheque.amount,
        date: cheque.release_date ?? '',
        chequeNo: cheque.cheques_no,
        bank: cheque.bank,
        accountNo: cheque.acc_no,
        reference: cheque.trans_no,
      }
    : manual;

  if (!chequeId && !manual) {
    return <div className="rounded-xl bg-amber-50 p-5 text-amber-800">Choose a cheque to print from the Print Cheques page.</div>;
  }
  if (error) return <div className="rounded-xl bg-rose-50 p-5 text-rose-700">{error}</div>;
  if (!values || design.status === 'loading') {
    return <div className="p-12 text-center text-slate-400">Preparing cheque...</div>;
  }

  const template = design.design?.template ?? defaultTemplate('cheque', paper);
  // printCount 0: a REPRINT stamp must never land on a cheque leaf.
  const data = withCommonFields(
    chequeData({ ...values, date: dateOverride || values.date, accountPayee, notNegotiable }),
    design.design?.company,
    design.design?.branch,
    0
  );

  const print = async () => {
    if (tracker.isReprint) {
      const ok = await confirm({
        title: 'Print this cheque again?',
        message: `Cheque ${cheque?.cheques_no ?? ''} has already been printed ${tracker.printCount} time(s). Only reprint if the earlier leaf was spoiled and cancelled.`,
        confirmLabel: 'Print again',
        tone: 'warning',
      });
      if (!ok) return;
    }
    window.print();
  };

  return (
    <div className="mx-auto w-fit space-y-4 print:w-auto print:space-y-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/dashboard/print-cheques" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600">
          <ArrowLeft className="h-4 w-4" />
          Back
        </Link>
        <button
          type="button"
          onClick={() => void print()}
          disabled={!tracker.ready}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          <Printer className="h-4 w-4" />
          Print cheque
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 print:hidden">
        <div className="font-semibold text-slate-900">
          {values.payee || 'No payee'} · {Number(values.amount).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
          {cheque && <span className="ml-2 text-xs font-normal text-slate-500">Cheque {cheque.cheques_no} · {cheque.bank}</span>}
        </div>
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={accountPayee} onChange={(e) => setAccountPayee(e.target.checked)} />
          A/C payee only
        </label>
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={notNegotiable} onChange={(e) => setNotNegotiable(e.target.checked)} />
          Not negotiable
        </label>
        <label className="inline-flex items-center gap-2">
          Date
          <input
            type="date"
            value={dateOverride || values.date?.slice(0, 10) || ''}
            onChange={(e) => setDateOverride(e.target.value)}
            className="rounded-lg border border-slate-200 px-2 py-1 text-sm"
          />
        </label>
        <span className="text-xs text-slate-500">
          Layout: {design.status === 'custom' ? 'custom design' : 'standard cheque layout'}
          {' · '}
          <Link href={`/dashboard/developer/print-designer?tab=cheques&document=${chequeLayoutKey(bankId)}`} className="font-semibold text-indigo-600 underline">
            adjust
          </Link>
        </span>
        {tracker.isReprint && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
            <TriangleAlert className="h-3.5 w-3.5" /> Already printed {tracker.printCount}×
          </span>
        )}
        {design.status === 'error' && (
          <span className="text-xs font-semibold text-amber-700">Could not load the custom layout; the standard layout is shown.</span>
        )}
      </div>

      <DesignedDocument template={template} data={data} />
    </div>
  );
}
