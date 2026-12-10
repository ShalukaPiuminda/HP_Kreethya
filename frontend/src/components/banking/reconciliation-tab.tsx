'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCheck, ListChecks, LoaderCircle, Lock, Plus, Trash2 } from 'lucide-react';
import { OperationField, OperationNotice, StatusPill } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import type { BankBookRow, BankReconciliation, ReconciliationView } from '@/lib/banking';
import { type FinanceOptions, financeDate, financeMoney, financeToday } from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';
import { BankAccountSelect, EmptyState, MoneyCell, ghostButton, inputClass, primaryButton } from './shared';

export function ReconciliationTab({
  options,
  bankId,
  onBankChange,
  onChanged,
}: {
  options: FinanceOptions;
  bankId: string;
  onBankChange: (id: string) => void;
  onChanged: (message: string) => void;
}) {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('accounts', 'can_update');
  const [list, setList] = useState<BankReconciliation[]>([]);
  const [view, setView] = useState<ReconciliationView | null>(null);
  const [statementDate, setStatementDate] = useState(financeToday());
  const [statementBalance, setStatementBalance] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async (id: number) => {
    setError(null);
    try {
      const response = await api.get<ReconciliationView>(`/v1/bank-reconciliations/${id}`);
      setView(response.data ?? null);
    } catch (loadError) {
      setError(getApiErrorMessage(loadError));
    }
  }, []);

  const loadList = useCallback(async () => {
    if (!bankId) {
      setList([]);
      setView(null);
      return;
    }
    try {
      const response = await api.get<BankReconciliation[]>(`/v1/bank-reconciliations?bank_detail_id=${bankId}`);
      const rows = response.data ?? [];
      setList(rows);
      const draft = rows.find((row) => row.status === 'draft');
      if (draft) await open(draft.id);
      else setView(null);
    } catch (loadError) {
      setError(getApiErrorMessage(loadError));
    }
  }, [bankId, open]);

  useEffect(() => {
    const timer = window.setTimeout(loadList, 0);
    return () => window.clearTimeout(timer);
  }, [loadList]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (actionError) {
      setError(getApiErrorMessage(actionError));
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => {
    const response = await api.post<ReconciliationView>('/v1/bank-reconciliations', {
      bank_detail_id: Number(bankId),
      statement_date: statementDate,
      statement_balance: Number(statementBalance),
    });
    setView(response.data ?? null);
    await loadListOnly();
  });

  const loadListOnly = async () => {
    const response = await api.get<BankReconciliation[]>(`/v1/bank-reconciliations?bank_detail_id=${bankId}`);
    setList(response.data ?? []);
  };

  const tick = (rows: BankBookRow[], cleared: boolean) => run(async () => {
    if (!view) return;
    const response = await api.post<ReconciliationView>(`/v1/bank-reconciliations/${view.reconciliation.id}/items`, {
      items: rows.map((row) => ({ key: row.key, cleared })),
    });
    setView(response.data ?? null);
  });

  const updateStatement = (balance: string) => run(async () => {
    if (!view) return;
    const response = await api.put<ReconciliationView>(`/v1/bank-reconciliations/${view.reconciliation.id}`, {
      statement_balance: Number(balance || 0),
    });
    setView(response.data ?? null);
  });

  const finalize = () => run(async () => {
    if (!view) return;
    await api.post(`/v1/bank-reconciliations/${view.reconciliation.id}/finalize`, {});
    onChanged('Bank reconciliation finalized. Cleared entries are now locked.');
    await open(view.reconciliation.id);
    await loadListOnly();
  });

  const discard = () => run(async () => {
    if (!view || !window.confirm('Discard this draft reconciliation? Ticks will be lost.')) return;
    await api.delete(`/v1/bank-reconciliations/${view.reconciliation.id}`);
    setView(null);
    await loadListOnly();
  });

  const draft = view?.reconciliation.status === 'draft';
  const moneyIn = useMemo(() => view?.rows.filter((row) => row.money_in > 0) ?? [], [view]);
  const moneyOut = useMemo(() => view?.rows.filter((row) => row.money_out > 0) ?? [], [view]);
  const balanced = view ? Math.abs(view.totals.difference) < 0.01 : false;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid gap-3 md:grid-cols-[1.4fr_auto]">
          <BankAccountSelect value={bankId} onChange={onBankChange} banks={options.bank_accounts} />
          {list.length > 0 && (
            <select
              value={view?.reconciliation.id ?? ''}
              onChange={(event) => (event.target.value ? open(Number(event.target.value)) : setView(null))}
              className={inputClass}
            >
              <option value="">Start a new reconciliation</option>
              {list.map((row) => (
                <option key={row.id} value={row.id}>
                  Statement {financeDate(row.statement_date)} · {row.status === 'draft' ? 'in progress' : 'finalized'}
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      {!bankId ? (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <EmptyState icon={ListChecks} title="Choose a bank account">
            Compare your bank book with the bank statement: tick each item that appears on the statement until the difference is zero.
          </EmptyState>
        </section>
      ) : !view ? (
        canEdit && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="font-bold text-slate-900">Start a reconciliation</h3>
            <p className="mt-1 text-sm text-slate-500">Enter the closing date and closing balance printed on your bank statement.</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <OperationField label="Statement date" required>
                <input type="date" value={statementDate} onChange={(event) => setStatementDate(event.target.value)} className={inputClass} />
              </OperationField>
              <OperationField label="Statement closing balance (Rs)" required>
                <input type="number" step="0.01" value={statementBalance} onChange={(event) => setStatementBalance(event.target.value)} className={inputClass} />
              </OperationField>
              <button type="button" onClick={start} disabled={busy || !statementDate || statementBalance === ''} className={primaryButton}>
                {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Start
              </button>
            </div>
          </section>
        )
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
          <div className="space-y-4">
            <RowsTable title="Money in (deposits & receipts)" rows={moneyIn} draft={draft && canEdit} busy={busy} onTick={tick} tone="in" />
            <RowsTable title="Money out (cheques & payments)" rows={moneyOut} draft={draft && canEdit} busy={busy} onTick={tick} tone="out" />
          </div>

          <aside className="h-fit space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm xl:sticky xl:top-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Statement {financeDate(view.reconciliation.statement_date)}</h3>
              <StatusPill status={view.reconciliation.status} />
            </div>
            <dl className="space-y-2 text-sm">
              <Line label="Balance per bank book" value={view.totals.book_balance} strong />
              <Line label="Less: deposits not on statement" value={-view.totals.uncleared_in} />
              <Line label="Add: payments not on statement" value={view.totals.uncleared_out} />
              <Line label="Expected statement balance" value={view.totals.expected_statement_balance} strong border />
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Balance per bank statement</dt>
                <dd>
                  {draft && canEdit ? (
                    <input
                      key={String(view.reconciliation.statement_balance)}
                      type="number"
                      step="0.01"
                      defaultValue={Number(view.reconciliation.statement_balance)}
                      onBlur={(event) => Number(event.target.value) !== Number(view.reconciliation.statement_balance) && updateStatement(event.target.value)}
                      className="w-36 rounded-lg border border-slate-300 px-2 py-1 text-right text-sm tabular-nums"
                    />
                  ) : (
                    <span className="font-semibold tabular-nums">{financeMoney(view.totals.statement_balance)}</span>
                  )}
                </dd>
              </div>
            </dl>
            <div className={`rounded-xl px-4 py-3 text-center ${balanced ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
              <div className="text-xs font-semibold uppercase tracking-wide">Difference</div>
              <div className="text-2xl font-bold tabular-nums">{financeMoney(view.totals.difference)}</div>
              {!balanced && <div className="mt-1 text-xs">Tick the items shown on the statement. Anything left over may be a missing entry (e.g. bank charges or interest).</div>}
            </div>
            {draft && canEdit ? (
              <div className="flex flex-col gap-2">
                <button type="button" onClick={finalize} disabled={busy || !balanced} className={`${primaryButton} justify-center`}>
                  <CheckCheck className="h-4 w-4" /> Finalize reconciliation
                </button>
                <button type="button" onClick={discard} disabled={busy} className={`${ghostButton} justify-center`}>
                  <Trash2 className="h-4 w-4" /> Discard draft
                </button>
              </div>
            ) : view.reconciliation.status === 'finalized' && (
              <p className="flex items-center gap-2 text-xs text-slate-500">
                <Lock className="h-3.5 w-3.5" /> Finalized by {view.reconciliation.finalized_by}
                {view.reconciliation.finalized_at ? ` on ${new Date(view.reconciliation.finalized_at).toLocaleDateString('en-LK')}` : ''}
              </p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function Line({ label, value, strong = false, border = false }: { label: string; value: number; strong?: boolean; border?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${border ? 'border-t border-slate-200 pt-2' : ''}`}>
      <dt className={strong ? 'font-semibold text-slate-800' : 'text-slate-600'}>{label}</dt>
      <dd className={`tabular-nums ${strong ? 'font-bold text-slate-900' : 'text-slate-700'}`}>{financeMoney(value)}</dd>
    </div>
  );
}

function RowsTable({
  title,
  rows,
  draft,
  busy,
  onTick,
  tone,
}: {
  title: string;
  rows: BankBookRow[];
  draft: boolean;
  busy: boolean;
  onTick: (rows: BankBookRow[], cleared: boolean) => void;
  tone: 'in' | 'out';
}) {
  const unticked = rows.filter((row) => !row.ticked);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-bold text-slate-800">{title}</h3>
        {draft && unticked.length > 0 && (
          <button type="button" onClick={() => onTick(unticked, true)} disabled={busy} className="text-xs font-semibold text-indigo-700 hover:underline disabled:opacity-50">
            Tick all ({unticked.length})
          </button>
        )}
      </div>
      <div className="content-scrollbar max-h-[28rem] overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="w-10 px-4 py-2">On stmt</th>
              <th className="px-4 py-2">Date</th>
              <th className="px-4 py-2">Reference</th>
              <th className="px-4 py-2">Details</th>
              <th className="px-4 py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-400">Nothing to reconcile.</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row.key} className={row.ticked ? 'bg-emerald-50/50' : ''}>
                <td className="px-4 py-2">
                  <input
                    type="checkbox"
                    checked={Boolean(row.ticked)}
                    disabled={!draft || busy}
                    onChange={(event) => onTick([row], event.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                    aria-label={`Mark ${row.ref} as on statement`}
                  />
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-slate-700">{financeDate(row.date)}</td>
                <td className="px-4 py-2">
                  <div className="font-semibold text-slate-800">{row.ref}</div>
                  <div className="text-xs text-slate-500">{row.source_label}</div>
                </td>
                <td className="max-w-xs truncate px-4 py-2 text-xs text-slate-500">{[row.party, row.description].filter(Boolean).join(' · ')}</td>
                <td className="px-4 py-2 text-right"><MoneyCell value={tone === 'in' ? row.money_in : row.money_out} tone={tone} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
