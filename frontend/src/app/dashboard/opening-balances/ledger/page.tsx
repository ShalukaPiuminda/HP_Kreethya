'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Landmark, Lock, Save } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney, type LedgerAccount } from '@/lib/finance';
import { useConfirm } from '@/components/confirm-dialog';
import { LoadingTableRow, OperationHeader, OperationNotice } from '@/components/operation-ui';

const INPUT = 'w-36 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm tabular-nums';

/**
 * Accounts whose opening balance comes from its own Opening Balances page, so the detail
 * (per customer, per bank, per item...) is kept. Entering them here would only move the total.
 */
const DEDICATED: Record<string, { label: string; href: string }> = {
  '1002': { label: 'Bank Balances', href: '/dashboard/opening-balances/banks' },
  '1101': { label: 'Customer Outstanding', href: '/dashboard/opening-balances/customers' },
  '1102': { label: 'Cheques in Hand', href: '/dashboard/opening-balances/cheques' },
  '1201': { label: 'Opening Stock', href: '/dashboard/opening-balances/stock' },
  '1301': { label: 'Opening HP Agreements', href: '/dashboard/opening-balances/hp' },
  '2001': { label: 'Supplier Outstanding', href: '/dashboard/opening-balances/suppliers' },
  '2101': { label: 'Customer Advances', href: '/dashboard/opening-balances/advances' },
  '3001': { label: 'the contra account of every opening entry', href: '/dashboard/opening-balances' },
};

export default function OpeningLedgerBalancesPage() {
  const { user, hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('accounts', 'can_read');
  const canUpdate = hasPermission('accounts', 'can_update');
  const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      api
        .get<LedgerAccount[]>('/v1/accounts')
        .then((response) => {
          if (cancelled) return;
          setAccounts(response.data ?? []);
          setDrafts({});
        })
        .catch((loadError) => { if (!cancelled) setError(getApiErrorMessage(loadError)); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [canRead, user, version]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return accounts.filter((account) => !term || account.code.toLowerCase().includes(term) || account.description.toLowerCase().includes(term));
  }, [accounts, search]);

  const total = useMemo(() => accounts.reduce((sum, account) => sum + Number(account.opening_balance || 0), 0), [accounts]);

  async function save(account: LedgerAccount) {
    const value = Number(drafts[account.id]);
    if (Number.isNaN(value)) return;
    const accepted = await confirm({
      title: `Set opening balance of ${account.code} ${account.description}?`,
      message: `${financeMoney(value)} (positive = debit, negative = credit). Posted against 3001 Opening Balance Equity.`,
      confirmLabel: 'Save',
    });
    if (!accepted) return;
    setSavingId(account.id);
    setError(null);
    try {
      await api.put(`/v1/accounts/${account.id}`, {
        description: account.description,
        type_id: account.type_id,
        is_active: account.is_active,
        opening_balance: value,
      });
      setSuccess(`Opening balance of ${account.code} saved.`);
      setVersion((current) => current + 1);
    } catch (saveError) {
      setError(getApiErrorMessage(saveError));
    } finally {
      setSavingId(null);
    }
  }

  if (!canRead) {
    return <OperationNotice type="warning">Viewing ledger balances needs the Finance &amp; Treasury (accounts) permission.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Ledger Balances"
        icon={Landmark}
        description="Cash in hand and any other account balance on the go-live date. Positive = debit, negative = credit; each is posted against 3001 Opening Balance Equity. An account is locked once it has other transactions; correct it with a journal entry then."
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {success && <OperationNotice type="success">{success}</OperationNotice>}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Chart of accounts</h2>
            <p className="text-xs text-slate-500">Net of opening balances entered here: {financeMoney(total)}</p>
          </div>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search code or account..." className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm sm:max-w-xs" />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Code</th>
                <th className="px-5 py-3">Account</th>
                <th className="px-5 py-3 text-right">Current balance</th>
                <th className="px-5 py-3 text-right">Opening balance</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={5} label="Loading accounts..." />
              ) : (
                visible.map((account) => {
                  const dedicated = DEDICATED[account.code];
                  const locked = account.opening_balance_lock;
                  const draft = drafts[account.id];
                  const changed = draft !== undefined && Number(draft) !== Number(account.opening_balance || 0);
                  return (
                    <tr key={account.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-mono text-xs text-slate-600">{account.code}</td>
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-800">{account.description}</div>
                        <div className="text-xs text-slate-500">{account.type?.name}</div>
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums text-slate-600">
                        {financeMoney(account.display_balance ?? account.balance)} {account.balance_side}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {dedicated ? (
                          <span className="text-xs text-slate-500">
                            Use{' '}
                            <Link href={dedicated.href} className="font-semibold text-indigo-600 hover:underline">{dedicated.label}</Link>
                          </span>
                        ) : locked ? (
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500" title={locked}>
                            <Lock className="h-3.5 w-3.5" /> {financeMoney(account.opening_balance)}
                          </span>
                        ) : (
                          <input
                            type="number"
                            step="0.01"
                            disabled={!canUpdate}
                            value={draft ?? String(Number(account.opening_balance || 0))}
                            onChange={(event) => setDrafts({ ...drafts, [account.id]: event.target.value })}
                            className={INPUT}
                          />
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {changed && !dedicated && !locked && (
                          <button
                            type="button"
                            disabled={savingId === account.id}
                            onClick={() => save(account)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                          >
                            <Save className="h-3.5 w-3.5" /> Save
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
