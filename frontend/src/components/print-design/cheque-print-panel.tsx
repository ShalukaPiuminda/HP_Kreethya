'use client';

/** Print Designer > Cheques > Print: supplier cheques waiting to be written, and one-off manual cheques. */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle, Printer, Search } from 'lucide-react';
import { StatusPill } from '@/components/operation-ui';
import { usePrintDesign, withCommonFields } from '@/components/print-design/custom-print';
import { DesignedDocument } from '@/components/print-design/designed-document';
import { api, getApiErrorMessage } from '@/lib/api';
import { chequeLayoutKey, chequePrintHref, type ChequeRecord } from '@/lib/cheques';
import { formatCurrency } from '@/lib/inventory';
import { chequeData } from '@/lib/print-design/data';
import { defaultTemplate } from '@/lib/print-design/defaults';
import type { PaymentBankAccount } from '@/lib/payment-options';
import { usePrintSize } from '@/lib/print-settings';
import { displayDate, numeric } from '@/lib/purchases';

const today = () => new Date().toISOString().slice(0, 10);
const input = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none';

export function ChequePrintPanel({ bankAccounts }: { bankAccounts: PaymentBankAccount[] }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <SupplierChequeList bankAccounts={bankAccounts} />
      <ManualCheque bankAccounts={bankAccounts} />
    </div>
  );
}

function SupplierChequeList({ bankAccounts }: { bankAccounts: PaymentBankAccount[] }) {
  const [cheques, setCheques] = useState<ChequeRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'pending' | 'all'>('pending');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let live = true;
    api
      .getAll<ChequeRecord>('/v1/cheques/supplier')
      .then((res) => live && setCheques(res.data ?? []))
      .catch((loadError) => {
        if (!live) return;
        setCheques([]);
        setError(getApiErrorMessage(loadError, 'Unable to load supplier cheques.'));
      });
    return () => {
      live = false;
    };
  }, []);

  const bankName = (id: number | null | undefined) => bankAccounts.find((bank) => bank.id === id)?.bank_name;
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (cheques ?? [])
      .filter((cheque) => (status === 'pending' ? cheque.status === 'pending' : true))
      .filter((cheque) => (cheque.status as string) !== 'cancelled')
      .filter(
        (cheque) =>
          !term ||
          [cheque.cheques_no, cheque.trans_no, cheque.payee ?? '', cheque.bank].some((value) => value.toLowerCase().includes(term))
      );
  }, [cheques, search, status]);

  return (
    <section className="flex min-h-0 flex-col rounded-2xl border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Supplier cheques</h2>
          <p className="text-xs text-slate-500">Cheques issued from supplier payments and purchases.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search"
              className="w-40 rounded-lg border border-slate-200 py-1.5 pl-7 pr-2 text-xs"
            />
          </div>
          <select value={status} onChange={(event) => setStatus(event.target.value as 'pending' | 'all')} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold">
            <option value="pending">Pending</option>
            <option value="all">All</option>
          </select>
        </div>
      </header>
      {error && <div className="mx-4 mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-2">Cheque</th>
              <th className="px-4 py-2">Payee</th>
              <th className="px-4 py-2">Date</th>
              <th className="px-4 py-2 text-right">Amount</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {cheques === null ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  <LoaderCircle className="mx-auto h-4 w-4 animate-spin" />
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">No cheques to print.</td>
              </tr>
            ) : (
              visible.map((cheque) => (
                <tr key={cheque.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5">
                    <div className="font-mono font-bold text-indigo-700">{cheque.cheques_no}</div>
                    <div className="text-slate-400">{bankName(cheque.source_bank_detail_id) ?? cheque.bank} · {cheque.trans_no}</div>
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{cheque.payee || '—'}</td>
                  <td className="px-4 py-2.5 text-slate-600">{displayDate(cheque.release_date ?? '')}</td>
                  <td className="px-4 py-2.5 text-right font-bold text-slate-900">{formatCurrency(numeric(cheque.amount))}</td>
                  <td className="px-4 py-2.5 text-right">
                    {cheque.status === 'returned' ? (
                      <StatusPill status={cheque.status} />
                    ) : (
                      <Link
                        href={chequePrintHref(cheque.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1.5 font-bold text-indigo-700 ring-1 ring-inset ring-indigo-200 hover:bg-indigo-100"
                      >
                        <Printer className="h-3.5 w-3.5" /> Print
                      </Link>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ManualCheque({ bankAccounts }: { bankAccounts: PaymentBankAccount[] }) {
  const [bankId, setBankId] = useState('');
  const [payee, setPayee] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [chequeNo, setChequeNo] = useState('');
  const [memo, setMemo] = useState('');
  const [accountPayee, setAccountPayee] = useState(true);
  const [notNegotiable, setNotNegotiable] = useState(false);

  const design = usePrintDesign(chequeLayoutKey(bankId));
  const paper = usePrintSize('cheque');
  const bank = bankAccounts.find((item) => String(item.id) === bankId);
  const template = design.design?.template ?? defaultTemplate('cheque', paper);
  const data = withCommonFields(
    chequeData({ payee, amount: amount || 0, date, chequeNo, bank: bank?.bank_name, accountNo: bank?.account_no, memo, accountPayee, notNegotiable }),
    design.design?.company,
    design.design?.branch,
    0
  );

  const query = new URLSearchParams({
    manual: '1',
    bank: bankId,
    bank_name: bank?.bank_name ?? '',
    account_no: bank?.account_no ?? '',
    payee,
    amount: String(numeric(amount)),
    date,
    cheque_no: chequeNo,
    memo,
    ac_payee: accountPayee ? '1' : '0',
    not_negotiable: notNegotiable ? '1' : '0',
  });
  const canPrint = payee.trim() !== '' && numeric(amount) > 0 && date !== '';

  return (
    <section className="flex flex-col rounded-2xl border border-slate-200 bg-white">
      <header className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-bold text-slate-900">Manual cheque</h2>
        <p className="text-xs text-slate-500">Write a one-off cheque. Nothing is saved or posted to the accounts.</p>
      </header>
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
          Our bank account (selects the layout)
          <select value={bankId} onChange={(event) => setBankId(event.target.value)} className={`mt-1 ${input}`}>
            <option value="">Default layout</option>
            {bankAccounts.map((item) => (
              <option key={item.id} value={item.id}>{item.bank_name} · {item.account_no}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
          Pay to
          <input value={payee} onChange={(event) => setPayee(event.target.value)} className={`mt-1 ${input}`} placeholder="Payee name" />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Amount
          <input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className={`mt-1 ${input}`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Cheque date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={`mt-1 ${input}`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Cheque number (optional)
          <input value={chequeNo} onChange={(event) => setChequeNo(event.target.value)} className={`mt-1 ${input}`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Memo (optional)
          <input value={memo} onChange={(event) => setMemo(event.target.value)} className={`mt-1 ${input}`} />
        </label>
        <div className="flex flex-wrap items-center gap-4 text-sm text-slate-700 sm:col-span-2">
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={accountPayee} onChange={(event) => setAccountPayee(event.target.checked)} /> A/C payee only
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={notNegotiable} onChange={(event) => setNotNegotiable(event.target.checked)} /> Not negotiable
          </label>
          <span className="text-xs text-slate-500">{data.fields.amount_words}</span>
        </div>
      </div>
      <div className="overflow-auto border-t border-slate-100 bg-slate-100/80 p-4">
        <div className="mx-auto w-fit [zoom:0.8]">
          <DesignedDocument template={template} data={data} printStyle={false} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
        <span className="text-xs text-slate-500">
          {design.status === 'custom' ? 'Using your custom layout.' : 'Using the standard cheque layout.'}
        </span>
        {canPrint ? (
          <Link
            href={`/dashboard/print-cheques/print?${query.toString()}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Printer className="h-3.5 w-3.5" /> Open print view
          </Link>
        ) : (
          <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-400">Enter payee, amount and date</span>
        )}
      </div>
    </section>
  );
}
