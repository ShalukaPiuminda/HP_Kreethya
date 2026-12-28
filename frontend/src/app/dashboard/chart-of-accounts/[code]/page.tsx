'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, BookText } from 'lucide-react';
import { LoadingTableRow, OperationHeader, OperationMetric, OperationNotice, StatusPill } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { type AccountLedger, financeDate, financeMoney, financeToday } from '@/lib/finance';
import { TablePagination, usePagination } from '@/components/table-pagination';
import { BranchBadge } from '@/components/branch-switcher';
import { useBranchScope } from '@/lib/branch-scope';

const monthStart = () => `${financeToday().slice(0, 8)}01`;

/** Balance on the account's normal side; a balance on the "wrong" side shows in red with its Dr/Cr side. */
function sided(display: number, raw: number) {
  const side = raw > 0 ? 'Dr' : raw < 0 ? 'Cr' : '';
  return <span className={display < 0 ? 'text-rose-600' : ''}>{financeMoney(Math.abs(raw))}{side && <span className="ml-1 text-xs text-slate-500">{side}</span>}</span>;
}

export default function AccountLedgerPage() {
  const params = useParams<{ code: string }>();
  const code = decodeURIComponent(params.code);
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(financeToday);
  const [ledger, setLedger] = useState<AccountLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pagination = usePagination(ledger?.rows || [], 50);
  const { withBranches } = useBranchScope();

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const query = new URLSearchParams();
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      const response = await api.get<AccountLedger>(withBranches(`/v1/accounts/${encodeURIComponent(code)}/ledger?${query}`));
      setLedger(response.data || null);
    } catch (loadError) {
      setError(getApiErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [code, from, to, withBranches]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const summary = ledger?.summary;
  const account = ledger?.account;

  return (
    <div className="space-y-6">
      <Link href="/dashboard/chart-of-accounts" className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:underline"><ArrowLeft className="h-4 w-4" /> Chart of Accounts</Link>
      <OperationHeader
        eyebrow={account ? `${account.category || 'Unclassified'} · ${account.type || ''} · normal balance ${account.nature === 'debit' ? 'Dr' : 'Cr'}` : 'Account ledger'}
        title={account ? `${account.code} · ${account.description}` : code}
        description="Every posting to this account in the period, with the running balance."
        icon={BookText}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {account && !account.is_active ? <StatusPill status="inactive" /> : null}
          </div>
        }
      />
      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-600">From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="mt-1 block rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <label className="text-xs font-semibold text-slate-600">To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="mt-1 block rounded-xl border border-slate-200 px-3 py-2.5 text-sm" /></label>
        <button onClick={() => { setFrom(''); setTo(''); }} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">All dates</button>
      </div>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Opening balance" value={summary ? `${financeMoney(Math.abs(summary.opening_balance))} ${summary.opening_balance > 0 ? 'Dr' : summary.opening_balance < 0 ? 'Cr' : ''}` : '—'} tone="indigo" />
        <OperationMetric label="Total debits" value={financeMoney(summary?.total_debit)} tone="emerald" />
        <OperationMetric label="Total credits" value={financeMoney(summary?.total_credit)} tone="amber" />
        <OperationMetric label="Closing balance" value={summary ? `${financeMoney(Math.abs(summary.closing_balance))} ${summary.closing_balance > 0 ? 'Dr' : summary.closing_balance < 0 ? 'Cr' : ''}` : '—'} tone={summary && summary.closing_display < 0 ? 'rose' : 'emerald'} />
      </section>
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Document</th><th className="px-4 py-3">Source</th><th className="px-4 py-3">Counter account</th><th className="px-4 py-3 text-right">Debit</th><th className="px-4 py-3 text-right">Credit</th><th className="px-4 py-3 text-right">Balance</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {summary && pagination.page === 1 && <tr className="bg-slate-50/60 text-slate-500"><td className="px-4 py-2" colSpan={6}>Opening balance{from ? ` at ${financeDate(from)}` : ''}</td><td className="px-4 py-2 text-right font-semibold">{sided(summary.opening_display, summary.opening_balance)}</td></tr>}
              {loading ? <LoadingTableRow columns={7} label="Loading ledger..." /> : !ledger || ledger.rows.length === 0 ? <tr><td colSpan={7} className="px-5 py-14 text-center text-slate-400">No postings in this period.</td></tr> : pagination.pageItems.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap px-4 py-3">{financeDate(row.date)}</td>
                  <td className="px-4 py-3"><div className="flex items-center gap-1.5 font-mono text-xs font-semibold">{row.trance_no}<BranchBadge code={row.BC} /></div><div className="text-[11px] text-slate-500">{row.trance_type}</div></td>
                  <td className="px-4 py-3 text-xs">{row.source}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{row.counterparts.length ? row.counterparts.join(', ') : '—'}</td>
                  <td className="px-4 py-3 text-right">{row.debit > 0 ? financeMoney(row.debit) : ''}</td>
                  <td className="px-4 py-3 text-right">{row.credit > 0 ? financeMoney(row.credit) : ''}</td>
                  <td className="px-4 py-3 text-right font-semibold">{sided(row.display_balance, row.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && ledger && ledger.rows.length > 0 && <TablePagination page={pagination.page} pageSize={pagination.pageSize} pageCount={pagination.pageCount} total={pagination.total} onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} itemLabel="postings" />}
      </section>
    </div>
  );
}
