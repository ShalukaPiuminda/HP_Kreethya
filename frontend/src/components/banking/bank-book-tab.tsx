'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, CheckCircle2, Download, Printer, RefreshCcw } from 'lucide-react';
import { LoadingTableRow, OperationMetric, OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { type BankBook, downloadCsv, firstOfMonth } from '@/lib/banking';
import { type FinanceOptions, financeDate, financeMoney, financeToday } from '@/lib/finance';
import { BalanceCell, BankAccountSelect, EmptyState, MoneyCell, ghostButton, inputClass } from './shared';

export function BankBookTab({
  options,
  bankId,
  onBankChange,
  reloadKey,
}: {
  options: FinanceOptions;
  bankId: string;
  onBankChange: (id: string) => void;
  reloadKey: number;
}) {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(financeToday());
  const [book, setBook] = useState<BankBook | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!bankId || !from || !to) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<BankBook>(`/v1/banking/book?bank_detail_id=${bankId}&from=${from}&to=${to}`);
      setBook(response.data ?? null);
    } catch (loadError) {
      setError(getApiErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [bankId, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load, reloadKey]);

  const exportCsv = () => {
    if (!book) return;
    downloadCsv(
      `bank-book-${book.bank_account.account_no}-${book.from}-to-${book.to}.csv`,
      ['Date', 'Reference', 'Type', 'Description', 'Party', 'Money in', 'Money out', 'Balance', 'Cleared'],
      [
        [book.from, '', 'Opening balance', '', '', '', '', book.opening_balance, ''],
        ...book.rows.map((row) => [
          row.date, row.ref, row.source_label, row.description ?? '', row.party ?? '',
          row.money_in || '', row.money_out || '', row.balance ?? '', row.cleared_date ?? '',
        ]),
        [book.to, '', 'Closing balance', '', '', book.total_in, book.total_out, book.closing_balance, ''],
      ],
    );
  };

  const print = () => {
    if (!book) return;
    const escape = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char] as string));
    const money = (value: number) => (value ? financeMoney(value) : '');
    const body = book.rows.map((row) => `<tr><td>${escape(financeDate(row.date))}</td><td>${escape(row.ref)}</td><td>${escape(row.source_label)}</td><td>${escape([row.party, row.description].filter(Boolean).join(' · '))}</td><td class="n">${money(row.money_in)}</td><td class="n">${money(row.money_out)}</td><td class="n">${financeMoney(row.balance ?? 0)}</td><td>${row.cleared ? '✓' : ''}</td></tr>`).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bank book</title><style>
      body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:24px}
      h1{font-size:18px;margin:0}p{margin:4px 0 12px;color:#555}
      table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ddd;padding:5px 6px;text-align:left;vertical-align:top}
      th{background:#f3f4f6;font-size:11px;text-transform:uppercase}.n{text-align:right;white-space:nowrap}tr.s td{font-weight:bold;background:#fafafa}
    </style></head><body>
      <h1>Bank Book — ${escape(book.bank_account.bank_name)} (${escape(book.bank_account.account_no)})</h1>
      <p>${escape(financeDate(book.from))} to ${escape(financeDate(book.to))}</p>
      <table><thead><tr><th>Date</th><th>Ref</th><th>Type</th><th>Details</th><th class="n">Money in</th><th class="n">Money out</th><th class="n">Balance</th><th>Cleared</th></tr></thead>
      <tbody><tr class="s"><td colspan="6">Opening balance</td><td class="n">${financeMoney(book.opening_balance)}</td><td></td></tr>${body}
      <tr class="s"><td colspan="4">Totals / closing balance</td><td class="n">${financeMoney(book.total_in)}</td><td class="n">${financeMoney(book.total_out)}</td><td class="n">${financeMoney(book.closing_balance)}</td><td></td></tr></tbody></table>
      <script>window.onload=function(){window.print()}</script></body></html>`;
    const popup = window.open('', '_blank');
    if (!popup) return;
    popup.document.write(html);
    popup.document.close();
  };

  return (
    <div className="space-y-4">
      <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-[1.4fr_0.8fr_0.8fr_auto]">
        <BankAccountSelect value={bankId} onChange={onBankChange} banks={options.bank_accounts} />
        <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={inputClass} aria-label="From date" />
        <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className={inputClass} aria-label="To date" />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={load} className={ghostButton} disabled={loading || !bankId}>
            <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Load
          </button>
          <button type="button" onClick={print} className={ghostButton} disabled={!book}><Printer className="h-4 w-4" /> Print</button>
          <button type="button" onClick={exportCsv} className={ghostButton} disabled={!book}><Download className="h-4 w-4" /> Excel</button>
        </div>
      </section>

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      {!bankId ? (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <EmptyState icon={BookOpen} title="Choose a bank account">The bank book lists every deposit, payment, cheque and transfer for the account, with a running balance.</EmptyState>
        </section>
      ) : (
        <>
          {book && (
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <OperationMetric label="Opening balance" value={financeMoney(book.opening_balance)} tone="slate" help={`As at ${financeDate(book.from)}`} />
              <OperationMetric label="Money in" value={financeMoney(book.total_in)} tone="emerald" />
              <OperationMetric label="Money out" value={financeMoney(book.total_out)} tone="amber" />
              <OperationMetric label="Closing balance" value={financeMoney(book.closing_balance)} tone="indigo" help={`As at ${financeDate(book.to)}`} />
            </section>
          )}

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="content-scrollbar overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Reference</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3 text-right">Money in</th>
                    <th className="px-4 py-3 text-right">Money out</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    <th className="px-4 py-3 text-center">Cleared</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && !book ? (
                    <LoadingTableRow columns={7} label="Loading bank book..." />
                  ) : book && (
                    <>
                      <tr className="bg-slate-50/70 font-semibold">
                        <td className="px-4 py-3" colSpan={5}>Opening balance</td>
                        <td className="px-4 py-3 text-right"><BalanceCell value={book.opening_balance} /></td>
                        <td />
                      </tr>
                      {book.rows.length === 0 && (
                        <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No transactions in this period.</td></tr>
                      )}
                      {book.rows.map((row) => (
                        <tr key={`${row.key}-${row.bank_detail_id}`} className="hover:bg-slate-50/60">
                          <td className="whitespace-nowrap px-4 py-3 text-slate-700">{financeDate(row.date)}</td>
                          <td className="px-4 py-3">
                            <Link href={row.link} className="font-semibold text-indigo-700 hover:underline">{row.ref}</Link>
                            <div className="text-xs text-slate-500">{row.source_label}</div>
                          </td>
                          <td className="max-w-sm px-4 py-3">
                            {row.party && <div className="truncate text-slate-800">{row.party}</div>}
                            {row.description && <div className="truncate text-xs text-slate-500">{row.description}</div>}
                          </td>
                          <td className="px-4 py-3 text-right"><MoneyCell value={row.money_in} tone="in" /></td>
                          <td className="px-4 py-3 text-right"><MoneyCell value={row.money_out} tone="out" /></td>
                          <td className="px-4 py-3 text-right"><BalanceCell value={row.balance ?? 0} /></td>
                          <td className="px-4 py-3 text-center">
                            {row.cleared && (
                              <span title={row.cleared_date ? `Cleared ${financeDate(row.cleared_date)}` : 'Cleared'}>
                                <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600" />
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50/70 font-semibold">
                        <td className="px-4 py-3" colSpan={3}>Totals / closing balance</td>
                        <td className="px-4 py-3 text-right"><MoneyCell value={book.total_in} tone="in" /></td>
                        <td className="px-4 py-3 text-right"><MoneyCell value={book.total_out} tone="out" /></td>
                        <td className="px-4 py-3 text-right"><BalanceCell value={book.closing_balance} /></td>
                        <td />
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
