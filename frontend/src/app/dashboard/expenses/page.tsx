'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeDollarSign, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  LoadingTableRow,
  OperationActions,
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
  StatusPill,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { type Expense, type FinanceOptions, financeDate, financeMoney, financeToday } from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';
import { SearchSelect } from '@/components/search-select';

export default function ExpensesPage() {
  const { hasPermission, isSuperAdmin } = useAuth();
  const [rows, setRows] = useState<Expense[]>([]);
  const [options, setOptions] = useState<FinanceOptions | null>(null);
  const [status, setStatus] = useState('posted');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, optionResponse] = await Promise.all([
        api.getAll<Expense>(`/v1/expenses${status ? `?status=${status}` : ''}`),
        api.get<FinanceOptions>('/v1/finance/options'),
      ]);
      setRows(list.data || []);
      setOptions(optionResponse.data || null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const totals = useMemo(() => {
    const posted = rows.filter((row) => row.status === 'posted');
    const sum = (list: Expense[]) => list.reduce((total, row) => total + Number(row.Expense_Amount), 0);
    return {
      total: sum(posted),
      cash: sum(posted.filter((row) => row.payment_method === 'cash')),
      bank: sum(posted.filter((row) => row.payment_method === 'bank')),
    };
  }, [rows]);

  const canUpdate = hasPermission('accounts', 'can_update');
  const canDelete = hasPermission('accounts', 'can_delete');
  const saved = (text: string) => { setCreateOpen(false); setEditing(null); setDeleting(null); setNotice({ type: 'success', text }); load(); };

  return <div className="space-y-6">
    <OperationHeader eyebrow="Operating Costs" title="Expenses" description="Capture branch expenses against the correct ledger account and funding source with immediate double-entry posting." icon={BadgeDollarSign} actions={hasPermission('accounts', 'can_create') ? <button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus className="h-4 w-4" /> Post expense</button> : null} />
    {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}
    <section className="grid gap-4 sm:grid-cols-3"><OperationMetric label="Total expenses" value={financeMoney(totals.total)} tone="rose" /><OperationMetric label="Paid by cash" value={financeMoney(totals.cash)} tone="amber" /><OperationMetric label="Paid by bank" value={financeMoney(totals.bank)} tone="indigo" /></section>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 p-4"><select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="posted">Posted</option><option value="void">Void (deleted)</option><option value="">All statuses</option></select></div>
      <div className="content-scrollbar overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Expense</th><th className="px-5 py-3">Account</th><th className="px-5 py-3">Payment source</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{loading ? <LoadingTableRow columns={6} label="Loading expenses..." /> : rows.length === 0 ? <tr><td colSpan={6} className="px-5 py-14 text-center text-slate-400">No expenses found.</td></tr> : rows.map((row) => <tr key={row.id}>
          <td className="px-5 py-4"><div className="font-semibold">{row.Expense_no}{(row.edit_count || 0) > 0 && <span title={row.last_edit_reason || undefined} className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">edited ×{row.edit_count}</span>}</div><div className="text-xs text-slate-500">{financeDate(row.Expense_date)} · {row.Expense_note || 'No note'}</div>{row.status === 'void' && row.void_reason && <div className="mt-1 text-xs text-rose-600">Deleted by {row.voided_by}: {row.void_reason}</div>}</td>
          <td className="px-5 py-4">{row.expense_account_code} · {row.ExpenseType}</td>
          <td className="px-5 py-4 capitalize">{row.payment_method === 'bank' ? row.bank_account?.bank_name : 'Cash in Hand'}</td>
          <td className="px-5 py-4 font-semibold text-rose-700">{financeMoney(row.Expense_Amount)}</td>
          <td className="px-5 py-4"><StatusPill status={row.status} /></td>
          <td className="px-5 py-4 text-right">{row.status !== 'void' && <div className="inline-flex flex-wrap justify-end gap-1">
            {canUpdate && <button onClick={() => setEditing(row)} disabled={!row.can_edit} title={row.can_edit ? 'Edit expense' : row.change_blockers?.join(' ')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40"><Pencil className="h-4 w-4" /> Edit</button>}
            {canDelete && <button onClick={() => setDeleting(row)} disabled={!row.can_delete} title={row.can_delete ? 'Delete expense' : row.change_blockers?.join(' ')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"><Trash2 className="h-4 w-4" /> Delete</button>}
          </div>}</td>
        </tr>)}</tbody></table></div>
    </section>
    {createOpen && options && <ExpenseModal options={options} isSuperAdmin={isSuperAdmin} onClose={() => setCreateOpen(false)} onSaved={saved} />}
    {editing && options && <ExpenseModal expense={editing} options={options} isSuperAdmin={isSuperAdmin} onClose={() => setEditing(null)} onSaved={saved} />}
    {deleting && <DeleteModal expense={deleting} isSuperAdmin={isSuperAdmin} onClose={() => setDeleting(null)} onDone={saved} />}
  </div>;
}

const inputClass = 'w-full rounded-xl border border-slate-200 px-3 py-2.5';

function ExpenseModal({ expense, options, isSuperAdmin, onClose, onSaved }: { expense?: Expense; options: FinanceOptions; isSuperAdmin: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const isEdit = Boolean(expense);
  const [date, setDate] = useState(expense?.Expense_date?.slice(0, 10) || financeToday());
  const [account, setAccount] = useState(expense?.expense_account_code || '');
  const [amount, setAmount] = useState(expense ? String(Number(expense.Expense_Amount)) : '');
  const [method, setMethod] = useState(expense?.payment_method || 'cash');
  const [bankId, setBankId] = useState(expense?.bank_detail_id ? String(expense.bank_detail_id) : '');
  const [note, setNote] = useState(expense?.Expense_note || '');
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError(null);
    const body = { expense_date: date, expense_account_code: account, amount: Number(amount), payment_method: method, bank_detail_id: method === 'bank' && bankId ? Number(bankId) : null, note: note || null };
    try {
      if (expense) {
        await api.put(`/v1/expenses/${expense.id}`, { ...body, reason, override_day_end: override });
        onSaved(`Expense ${expense.Expense_no} updated. Its ledger entries were reversed and re-posted.`);
      } else {
        await api.post('/v1/expenses', body);
        onSaved('Expense posted.');
      }
    } catch (submitError) { setError(getApiErrorMessage(submitError)); } finally { setSaving(false); }
  }

  const expenseAccounts = options.accounts.filter((item) => (item.is_active && item.type?.category?.name === 'Expenses') || item.code === expense?.expense_account_code);
  return <OperationModal title={expense ? `Edit expense ${expense.Expense_no}` : 'Post operating expense'} description={isEdit ? 'Saving reverses this expense\'s ledger entries and posts the new figures.' : undefined} onClose={onClose} width="max-w-xl">
    <form onSubmit={submit} className="space-y-4 p-6">
      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <OperationField label="Expense date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} /></OperationField>
      <OperationField label="Expense account" required><SearchSelect value={account} onChange={setAccount} options={expenseAccounts.map((item) => ({ value: item.code, label: `${item.code} · ${item.description}` }))} placeholder="Select expense account" searchPlaceholder="Search by code or name..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>
      <OperationField label="Amount" required><input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className={inputClass} /></OperationField>
      <OperationField label="Payment source" required><select value={method} onChange={(event) => setMethod(event.target.value)} className={inputClass}><option value="cash">Cash in Hand</option><option value="bank">Bank account</option></select></OperationField>
      {method === 'bank' && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>}
      <OperationField label="Expense note"><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} className={inputClass} /></OperationField>
      {isEdit && <OperationField label="Reason for edit" required><textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Wrong amount entered" /></OperationField>}
      {isEdit && isSuperAdmin && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Allow changes in a day that is already closed (Super Admin override)</label>}
      <OperationActions saving={saving} submitLabel={isEdit ? 'Save changes' : 'Post expense'} onCancel={onClose} disabled={!account || !amount || (method === 'bank' && !bankId) || (isEdit && reason.trim().length < 3)} />
    </form>
  </OperationModal>;
}

function DeleteModal({ expense, isSuperAdmin, onClose, onDone }: { expense: Expense; isSuperAdmin: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError(null);
    try {
      await api.post(`/v1/expenses/${expense.id}/delete`, { reason, override_day_end: override });
      onDone(`Expense ${expense.Expense_no} deleted. Its ledger entries were reversed.`);
    } catch (submitError) { setError(getApiErrorMessage(submitError)); } finally { setSaving(false); }
  }

  return <OperationModal title={`Delete expense ${expense.Expense_no}?`} description={`${financeDate(expense.Expense_date)} · ${financeMoney(expense.Expense_Amount)}`} onClose={onClose} width="max-w-lg" icon={Trash2}>
    <form onSubmit={submit} className="space-y-4 p-6">
      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <OperationNotice type="warning">Its ledger entries will be reversed and it stays in the list marked as void for the audit trail. This cannot be undone.</OperationNotice>
      <OperationField label="Reason" required><textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Entered twice" /></OperationField>
      {isSuperAdmin && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Allow changes in a day that is already closed (Super Admin override)</label>}
      <OperationActions saving={saving} submitLabel="Delete expense" onCancel={onClose} disabled={reason.trim().length < 3} />
    </form>
  </OperationModal>;
}
