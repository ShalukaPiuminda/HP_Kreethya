'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Banknote,
  Boxes,
  ClipboardList,
  FileUp,
  Landmark,
  PackageX,
  ScrollText,
  Truck,
  UsersRound,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney } from '@/lib/finance';
import { OperationHeader, OperationMetric, OperationNotice } from '@/components/operation-ui';

type Summary = {
  customers: { count: number; amount: number; outstanding: number };
  suppliers: { count: number; amount: number; outstanding: number };
  cheques: { count: number; amount: number; pending: number };
  advances: { count: number; amount: number; remaining: number };
  seized: { count: number; value: number };
  banks: { count: number; opening: number };
  stock: { count: number; value: number };
  hp: { count: number; outstanding: number };
  opening_balance_equity: number;
  trial_balance: { debit: number; credit: number; difference: number };
};

type StepKey = 'import' | 'ledger' | 'banks' | 'stock' | 'hp' | 'customers' | 'suppliers' | 'cheques' | 'advances' | 'seized';

type Step = {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
  key: StepKey;
};

/** What has been entered so far for a step, or null when nothing is recorded for it yet. */
function progress(key: StepKey, summary: Summary | null): string | null {
  if (!summary) return null;
  switch (key) {
    case 'banks':
      return summary.banks.opening !== 0 ? `${financeMoney(summary.banks.opening)} in ${summary.banks.count} account(s)` : null;
    case 'stock':
      return summary.stock.count > 0 ? `${summary.stock.count} receipt(s) · ${financeMoney(summary.stock.value)}` : null;
    case 'hp':
      return summary.hp.count > 0 ? `${summary.hp.count} agreement(s) · ${financeMoney(summary.hp.outstanding)} outstanding` : null;
    case 'customers':
      return summary.customers.count > 0 ? `${summary.customers.count} · ${financeMoney(summary.customers.amount)}` : null;
    case 'suppliers':
      return summary.suppliers.count > 0 ? `${summary.suppliers.count} · ${financeMoney(summary.suppliers.amount)}` : null;
    case 'cheques':
      return summary.cheques.count > 0 ? `${summary.cheques.count} · ${financeMoney(summary.cheques.amount)}` : null;
    case 'advances':
      return summary.advances.count > 0 ? `${summary.advances.count} · ${financeMoney(summary.advances.amount)}` : null;
    case 'seized':
      return summary.seized.count > 0 ? `${summary.seized.count} · ${financeMoney(summary.seized.value)}` : null;
    default:
      return null;
  }
}

const STEPS: Step[] = [
  { title: 'Bulk import (Excel/CSV)', description: 'Optional first step: upload customers, guarantors, suppliers, stock and balances from spreadsheets.', href: '/dashboard/opening-balances/import', icon: FileUp, key: 'import' },
  { title: 'Ledger balances', description: 'Cash in hand and any other account balance on the go-live date.', href: '/dashboard/opening-balances/ledger', icon: Landmark, key: 'ledger' },
  { title: 'Bank balances', description: 'Each bank account balance, posted to the ledger and the bank book.', href: '/dashboard/opening-balances/banks', icon: Banknote, key: 'banks' },
  { title: 'Opening stock', description: 'Stock on hand with cost price, selling price, batch and serial numbers.', href: '/dashboard/opening-balances/stock', icon: Boxes, key: 'stock' },
  { title: 'Opening HP agreements', description: 'Running agreements with paid instalments, arrears and penalty due.', href: '/dashboard/opening-balances/hp', icon: ScrollText, key: 'hp' },
  { title: 'Customer outstanding', description: 'Credit-sale balances customers still owe, per customer.', href: '/dashboard/opening-balances/customers', icon: UsersRound, key: 'customers' },
  { title: 'Supplier outstanding', description: 'Amounts owed to suppliers, per supplier.', href: '/dashboard/opening-balances/suppliers', icon: Truck, key: 'suppliers' },
  { title: 'Cheques in hand', description: 'Customer cheques already held, including post-dated ones.', href: '/dashboard/opening-balances/cheques', icon: BadgeCheck, key: 'cheques' },
  { title: 'Customer advances', description: 'Advances already received in the old system.', href: '/dashboard/opening-balances/advances', icon: WalletCards, key: 'advances' },
  { title: 'Seized goods', description: 'Goods already seized, with value and old agreement reference.', href: '/dashboard/opening-balances/seized', icon: PackageX, key: 'seized' },
];

export default function OpeningBalancesOverviewPage() {
  const { user, hasPermission } = useAuth();
  const canRead = hasPermission('opening-balances', 'can_read');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !canRead) return;
    let cancelled = false;
    api
      .get<Summary>('/v1/opening-balances/summary')
      .then((response) => { if (!cancelled) setSummary(response.data ?? null); })
      .catch((loadError) => { if (!cancelled) setError(getApiErrorMessage(loadError)); });
    return () => { cancelled = true; };
  }, [canRead, user]);

  if (!canRead) {
    return <OperationNotice type="warning">You do not have permission to view opening balances.</OperationNotice>;
  }

  const unbalanced = summary ? Math.abs(summary.trial_balance.difference) > 0.009 : false;

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Opening Balances"
        title="Go-live overview & checklist"
        icon={ClipboardList}
        description="Bring in everything from the old system on the go-live date. Every opening entry posts against 3001 Opening Balance Equity without moving stock or cash. When all balances are in, 3001 should equal the old system's capital / net worth."
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}
      {unbalanced && (
        <OperationNotice type="warning">
          The ledger is out of balance by {financeMoney(summary?.trial_balance.difference)}. Check the opening entries before going live.
        </OperationNotice>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Opening Balance Equity (3001)" value={summary ? financeMoney(summary.opening_balance_equity) : '…'} tone="indigo" help="Credit balance; compare with the old system's capital." />
        <OperationMetric label="Customer opening outstanding" value={summary ? financeMoney(summary.customers.outstanding) : '…'} tone="emerald" help={summary ? `${summary.customers.count} entries · ${financeMoney(summary.customers.amount)} entered` : undefined} />
        <OperationMetric label="Supplier opening outstanding" value={summary ? financeMoney(summary.suppliers.outstanding) : '…'} tone="amber" help={summary ? `${summary.suppliers.count} entries · ${financeMoney(summary.suppliers.amount)} entered` : undefined} />
        <OperationMetric label="Trial balance difference" value={summary ? financeMoney(summary.trial_balance.difference) : '…'} tone={unbalanced ? 'rose' : 'slate'} help="Should be 0.00" />
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Go-live checklist</h2>
          <p className="mt-0.5 text-xs text-slate-500">Work through these in order. Master data (customers, suppliers, items, guarantors) must exist first.</p>
        </div>
        <ul className="divide-y divide-slate-100">
          {STEPS.map((step, index) => {
            const Icon = step.icon;
            const entered = progress(step.key, summary);
            return (
              <li key={step.key}>
                <Link href={step.href} className="flex items-center gap-4 px-5 py-3.5 transition hover:bg-slate-50">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${entered ? 'bg-emerald-50 text-emerald-600 ring-emerald-100' : 'bg-indigo-50 text-indigo-600 ring-indigo-100'}`}>
                    {entered ? <CheckCircle2 className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900">
                      {index + 1}. {step.title}
                    </p>
                    <p className="text-xs text-slate-500">{step.description}</p>
                  </div>
                  {entered && (
                    <span className="hidden shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 sm:inline">{entered}</span>
                  )}
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
