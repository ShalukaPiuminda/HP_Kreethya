'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, CheckCircle2, Save, TriangleAlert } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney, financeToday } from '@/lib/finance';
import { LoadingTableRow, OperationHeader, OperationNotice } from '@/components/operation-ui';

type BankOpening = {
  id: number;
  bank_name: string;
  account_no: string;
  opening_balance: number;
  opening_date: string | null;
  ledger_amount: number;
  in_ledger: boolean;
};

type Draft = { opening_balance: string; opening_date: string };

const INPUT = 'rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm';

export default function OpeningBankBalancesPage() {
  const { user, hasPermission } = useAuth();
  const canRead = hasPermission('opening-balances', 'can_read');
  const canUpdate = hasPermission('opening-balances', 'can_update');
  const [banks, setBanks] = useState<BankOpening[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    api
      .get<BankOpening[]>('/v1/opening-balances/banks')
      .then((response) => { if (!cancelled) setBanks(response.data ?? []); })
      .catch((loadError) => { if (!cancelled) setError(getApiErrorMessage(loadError)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [canRead, user]);

  const draftFor = (bank: BankOpening): Draft =>
    drafts[bank.id] ?? { opening_balance: String(bank.opening_balance), opening_date: bank.opening_date ?? financeToday() };

  async function save(bank: BankOpening) {
    const draft = draftFor(bank);
    setSavingId(bank.id);
    setError(null);
    try {
      const response = await api.put<BankOpening[]>(`/v1/opening-balances/banks/${bank.id}`, {
        opening_balance: Number(draft.opening_balance),
        opening_date: draft.opening_date,
      });
      setBanks(response.data ?? []);
      setDrafts((current) => {
        const next = { ...current };
        delete next[bank.id];
        return next;
      });
      setSuccess(`${bank.bank_name} (${bank.account_no}) opening balance saved and posted to the ledger.`);
    } catch (saveError) {
      setError(getApiErrorMessage(saveError));
    } finally {
      setSavingId(null);
    }
  }

  if (!canRead) {
    return <OperationNotice type="warning">You do not have permission to view opening balances.</OperationNotice>;
  }

  const total = banks.reduce((sum, bank) => sum + bank.opening_balance, 0);

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Bank Balances"
        icon={Banknote}
        description="The balance of each bank account on the go-live date. It is posted to the ledger (Dr 1002 Bank / Cr 3001 Opening Balance Equity) and opens the bank book, so both agree from day one."
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {success && <OperationNotice type="success">{success}</OperationNotice>}
      {!loading && banks.length === 0 && (
        <OperationNotice type="warning">
          No bank accounts yet. Add them under <Link href="/dashboard/banks" className="font-semibold underline">Banking → Banks &amp; Branches</Link> first.
        </OperationNotice>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Bank accounts</h2>
          <p className="text-xs text-slate-500">Total opening: {financeMoney(total)}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Bank account</th>
                <th className="px-5 py-3">Opening date</th>
                <th className="px-5 py-3 text-right">Opening balance</th>
                <th className="px-5 py-3">Ledger</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={5} label="Loading bank accounts..." />
              ) : (
                banks.map((bank) => {
                  const draft = draftFor(bank);
                  const changed = drafts[bank.id] !== undefined;
                  return (
                    <tr key={bank.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-800">{bank.bank_name}</div>
                        <div className="text-xs text-slate-500">{bank.account_no}</div>
                      </td>
                      <td className="px-5 py-3">
                        <input
                          type="date"
                          max={financeToday()}
                          disabled={!canUpdate}
                          value={draft.opening_date}
                          onChange={(event) => setDrafts({ ...drafts, [bank.id]: { ...draft, opening_date: event.target.value } })}
                          className={INPUT}
                        />
                      </td>
                      <td className="px-5 py-3 text-right">
                        <input
                          type="number"
                          step="0.01"
                          disabled={!canUpdate}
                          value={draft.opening_balance}
                          onChange={(event) => setDrafts({ ...drafts, [bank.id]: { ...draft, opening_balance: event.target.value } })}
                          className={`${INPUT} w-40 text-right tabular-nums`}
                        />
                      </td>
                      <td className="px-5 py-3">
                        {bank.in_ledger ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Posted</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700" title={`Ledger has ${financeMoney(bank.ledger_amount)}`}>
                            <TriangleAlert className="h-3.5 w-3.5" /> Not in ledger
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {canUpdate && (changed || !bank.in_ledger) && (
                          <button
                            type="button"
                            disabled={savingId === bank.id}
                            onClick={() => save(bank)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                          >
                            <Save className="h-3.5 w-3.5" /> {changed ? 'Save' : 'Post to ledger'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
