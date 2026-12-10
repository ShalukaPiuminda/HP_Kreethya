'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, LayoutGrid, Landmark, ListChecks, Plus, ReceiptText } from 'lucide-react';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';
import { BankBookTab } from '@/components/banking/bank-book-tab';
import { BankEntryModal } from '@/components/banking/entry-modal';
import { EntriesTab } from '@/components/banking/entries-tab';
import { OverviewTab } from '@/components/banking/overview-tab';
import { ReconciliationTab } from '@/components/banking/reconciliation-tab';
import { TabButton, primaryButton } from '@/components/banking/shared';
import { api, getApiErrorMessage } from '@/lib/api';
import { type BankingSummary, firstOfMonth } from '@/lib/banking';
import { type FinanceOptions, financeToday } from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';

type Tab = 'overview' | 'book' | 'entries' | 'reconcile';

export default function BankingPage() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('accounts', 'can_create');
  const [tab, setTab] = useState<Tab>('overview');
  const [options, setOptions] = useState<FinanceOptions | null>(null);
  const [summary, setSummary] = useState<BankingSummary | null>(null);
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(financeToday());
  const [bankId, setBankId] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const [optionResponse, summaryResponse] = await Promise.all([
        api.get<FinanceOptions>('/v1/finance/options'),
        api.get<BankingSummary>(`/v1/banking/summary?from=${from}&to=${to}`),
      ]);
      setOptions(optionResponse.data ?? null);
      setSummary(summaryResponse.data ?? null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    const timer = window.setTimeout(loadSummary, 0);
    return () => window.clearTimeout(timer);
  }, [loadSummary, reloadKey]);

  // Pre-select the only / first bank account so the book and reconciliation open ready to use.
  useEffect(() => {
    if (!bankId && options?.bank_accounts.length) {
      const timer = window.setTimeout(() => setBankId(String(options.bank_accounts[0].id)), 0);
      return () => window.clearTimeout(timer);
    }
  }, [bankId, options]);

  const changed = (message: string) => {
    setNotice({ type: 'success', text: message });
    setReloadKey((key) => key + 1);
  };

  const openFor = (target: Tab) => (id: string) => {
    setBankId(id);
    setTab(target);
  };

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Treasury"
        title="Banking"
        description="Bank balances, a bank book for every account, deposits, withdrawals and transfers, and reconciliation with your bank statement."
        icon={Landmark}
        actions={canCreate && options ? (
          <button type="button" onClick={() => setCreating(true)} className={primaryButton}>
            <Plus className="h-4 w-4" /> New bank entry
          </button>
        ) : null}
      />

      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1">
        <TabButton active={tab === 'overview'} label="Accounts" icon={LayoutGrid} onClick={() => setTab('overview')} />
        <TabButton active={tab === 'book'} label="Bank book" icon={BookOpen} onClick={() => setTab('book')} />
        <TabButton active={tab === 'entries'} label="Bank entries" icon={ReceiptText} onClick={() => setTab('entries')} />
        <TabButton active={tab === 'reconcile'} label="Reconciliation" icon={ListChecks} onClick={() => setTab('reconcile')} />
      </div>

      {tab === 'overview' && (
        <OverviewTab
          summary={summary}
          loading={loading}
          from={from}
          to={to}
          onPeriodChange={(nextFrom, nextTo) => { setFrom(nextFrom); setTo(nextTo); }}
          onOpenBook={openFor('book')}
          onReconcile={openFor('reconcile')}
        />
      )}
      {tab === 'book' && options && (
        <BankBookTab options={options} bankId={bankId} onBankChange={setBankId} reloadKey={reloadKey} />
      )}
      {tab === 'entries' && options && (
        <EntriesTab options={options} bankId={bankId} onBankChange={setBankId} reloadKey={reloadKey} onChanged={changed} />
      )}
      {tab === 'reconcile' && options && (
        <ReconciliationTab options={options} bankId={bankId} onBankChange={setBankId} onChanged={changed} />
      )}

      {creating && options && (
        <BankEntryModal
          options={options}
          defaultBankId={bankId}
          onClose={() => setCreating(false)}
          onSaved={(message) => { setCreating(false); changed(message); }}
        />
      )}
    </div>
  );
}
