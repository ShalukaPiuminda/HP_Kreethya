'use client';

import { useCallback, useEffect, useState } from 'react';
import { Banknote, Ban, CheckCircle2, Pencil, Plus, Trash2 } from 'lucide-react';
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
import { type FinanceOptions, type FinanceSummary, type Voucher, financeDate, financeMoney, financeToday } from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';
import { SearchSelect } from '@/components/search-select';
import { useConfirm, useConfirmInput } from '@/components/confirm-dialog';

export default function VouchersPage() {
  const { hasPermission, isSuperAdmin } = useAuth();
  const [rows, setRows] = useState<Voucher[]>([]);
  const [options, setOptions] = useState<FinanceOptions | null>(null);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Voucher | null>(null);
  const [deleting, setDeleting] = useState<Voucher | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, optionResponse, summaryResponse] = await Promise.all([
        api.get<Voucher[]>(`/v1/vouchers${status ? `?status=${status}` : ''}`),
        api.get<FinanceOptions>('/v1/finance/options'),
        api.get<FinanceSummary>('/v1/finance/summary'),
      ]);
      setRows(list.data || []);
      setOptions(optionResponse.data || null);
      setSummary(summaryResponse.data || null);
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

  const confirm = useConfirm();
  const confirmInput = useConfirmInput();
  async function transition(row: Voucher, action: 'post' | 'cancel') {
    const reason = action === 'cancel'
      ? await confirmInput({ title: `Cancel voucher ${row.invoice_no}?`, message: 'The draft will be marked as cancelled and can no longer be posted.', inputLabel: 'Cancellation reason', placeholder: 'Why is this voucher being cancelled?', confirmLabel: 'Cancel voucher', cancelLabel: 'Keep voucher', tone: 'danger', multiline: true })
      : null;
    if (action === 'cancel' && !reason) return;
    if (action === 'post' && !(await confirm({ title: `Post voucher ${row.invoice_no}?`, message: 'Posting creates ledger entries. Later edits or deletes reverse them and keep a full audit trail.', confirmLabel: 'Post voucher', tone: 'success' }))) return;
    try {
      await api.post(`/v1/vouchers/${row.id}/${action}`, action === 'cancel' ? { reason } : {});
      setNotice({ type: 'success', text: action === 'post' ? 'Voucher posted.' : 'Voucher cancelled.' });
      load();
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  const canUpdate = hasPermission('accounts', 'can_update');
  const canDelete = hasPermission('accounts', 'can_delete');
  const draftTotal = rows.filter((row) => row.status === 'draft').reduce((sum, row) => sum + Number(row.amount), 0);
  const postedTotal = rows.filter((row) => row.status === 'posted').reduce((sum, row) => sum + Number(row.amount), 0);

  return <div className="space-y-6">
    <OperationHeader eyebrow="Payment Control" title="Payment Vouchers" description="Prepare payment documents as drafts, review their debit and funding accounts, then post approved entries to the ledger." icon={Banknote} actions={hasPermission('accounts', 'can_create') ? <button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus className="h-4 w-4" /> New voucher</button> : null} />
    {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}
    <section className="grid gap-4 sm:grid-cols-3"><OperationMetric label="Draft value" value={financeMoney(draftTotal)} tone="amber" /><OperationMetric label="Posted value" value={financeMoney(postedTotal)} tone="emerald" /><OperationMetric label="Draft documents" value={String(summary?.draft_vouchers || 0)} tone="indigo" /></section>
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 p-4"><select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="">All statuses</option><option value="draft">Draft</option><option value="posted">Posted</option><option value="cancelled">Cancelled</option><option value="void">Void (deleted)</option></select></div>
      <div className="content-scrollbar overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Voucher</th><th className="px-5 py-3">Debit</th><th className="px-5 py-3">Funding</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{loading ? <LoadingTableRow columns={6} label="Loading vouchers..." /> : rows.length === 0 ? <tr><td colSpan={6} className="px-5 py-14 text-center text-slate-400">No vouchers found.</td></tr> : rows.map((row) => <tr key={row.id}>
          <td className="px-5 py-4"><div className="font-semibold">{row.invoice_no}{(row.edit_count || 0) > 0 && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">edited ×{row.edit_count}</span>}</div><div className="text-xs text-slate-500">{financeDate(row.date)} · {row.description || 'No description'}</div>{row.status === 'void' && row.void_reason && <div className="mt-1 text-xs text-rose-600">Deleted by {row.voided_by}: {row.void_reason}</div>}</td>
          <td className="px-5 py-4">{row.drcode} · {row.debit_account?.description}</td>
          <td className="px-5 py-4">{row.payment_method === 'bank' ? row.bank_account?.bank_name : 'Cash in Hand'}</td>
          <td className="px-5 py-4 font-semibold">{financeMoney(row.amount)}</td>
          <td className="px-5 py-4"><StatusPill status={row.status} /></td>
          <td className="px-5 py-4 text-right"><div className="inline-flex flex-wrap justify-end gap-1">
            {row.status === 'draft' && canUpdate && <><button onClick={() => transition(row, 'post')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><CheckCircle2 className="h-4 w-4" /> Post</button><button onClick={() => transition(row, 'cancel')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-amber-700 hover:bg-amber-50"><Ban className="h-4 w-4" /> Cancel</button></>}
            {canUpdate && row.status !== 'void' && row.status !== 'cancelled' && <button onClick={() => setEditing(row)} disabled={!row.can_edit} title={row.can_edit ? 'Edit voucher' : row.change_blockers?.join(' ')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40"><Pencil className="h-4 w-4" /> Edit</button>}
            {canDelete && row.status !== 'void' && <button onClick={() => setDeleting(row)} disabled={!row.can_delete} title={row.can_delete ? 'Delete voucher' : row.change_blockers?.join(' ')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"><Trash2 className="h-4 w-4" /> Delete</button>}
          </div></td>
        </tr>)}</tbody></table></div>
    </section>
    {createOpen && options && <VoucherModal options={options} isSuperAdmin={isSuperAdmin} onClose={() => setCreateOpen(false)} onSaved={(text) => { setCreateOpen(false); setNotice({ type: 'success', text }); load(); }} />}
    {editing && options && <VoucherModal voucher={editing} options={options} isSuperAdmin={isSuperAdmin} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setNotice({ type: 'success', text }); load(); }} />}
    {deleting && <DeleteModal voucher={deleting} isSuperAdmin={isSuperAdmin} onClose={() => setDeleting(null)} onDone={(text) => { setDeleting(null); setNotice({ type: 'success', text }); load(); }} />}
  </div>;
}

const inputClass = 'w-full rounded-xl border border-slate-200 px-3 py-2.5';

function VoucherModal({ voucher, options, isSuperAdmin, onClose, onSaved }: { voucher?: Voucher; options: FinanceOptions; isSuperAdmin: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const isEdit = Boolean(voucher);
  const isPosted = voucher?.status === 'posted';
  const [date, setDate] = useState(voucher?.date?.slice(0, 10) || financeToday());
  const [account, setAccount] = useState(voucher?.drcode || '');
  const [amount, setAmount] = useState(voucher ? String(Number(voucher.amount)) : '');
  const [method, setMethod] = useState(voucher?.payment_method || 'cash');
  const [bankId, setBankId] = useState(voucher?.bank_detail_id ? String(voucher.bank_detail_id) : '');
  const [description, setDescription] = useState(voucher?.description || '');
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError(null);
    const body = { date, debit_account_code: account, amount: Number(amount), payment_method: method, bank_detail_id: method === 'bank' && bankId ? Number(bankId) : null, description: description || null };
    try {
      if (voucher) {
        await api.put(`/v1/vouchers/${voucher.id}`, { ...body, reason: isPosted ? reason : null, override_day_end: override });
        onSaved(`Voucher ${voucher.invoice_no} updated.`);
      } else {
        await api.post('/v1/vouchers', body);
        onSaved('Draft voucher created.');
      }
    } catch (submitError) { setError(getApiErrorMessage(submitError)); } finally { setSaving(false); }
  }

  return <OperationModal title={voucher ? `Edit voucher ${voucher.invoice_no}` : 'New payment voucher'} description={isEdit ? (isPosted ? 'This voucher is posted. Saving reverses its ledger entries and posts the new figures.' : 'The voucher stays a draft until it is posted.') : 'The document remains a draft until an authorized user posts it.'} onClose={onClose} width="max-w-xl">
    <form onSubmit={submit} className="space-y-4 p-6">
      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <OperationField label="Voucher date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} /></OperationField>
      <OperationField label="Debit account" required><SearchSelect value={account} onChange={setAccount} options={options.accounts.filter((item) => item.is_active && !['1001', '1002'].includes(item.code)).map((item) => ({ value: item.code, label: `${item.code} · ${item.description}` }))} placeholder="Select account" searchPlaceholder="Search by code or name..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>
      <OperationField label="Amount" required><input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className={inputClass} /></OperationField>
      <OperationField label="Payment source" required><select value={method} onChange={(event) => setMethod(event.target.value)} className={inputClass}><option value="cash">Cash in Hand</option><option value="bank">Bank account</option></select></OperationField>
      {method === 'bank' && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>}
      <OperationField label="Description"><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} className={inputClass} /></OperationField>
      {isPosted && <OperationField label="Reason for edit" required><textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Wrong amount entered" /></OperationField>}
      {isEdit && isPosted && isSuperAdmin && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Allow changes in a day that is already closed (Super Admin override)</label>}
      <OperationActions saving={saving} submitLabel={isEdit ? 'Save changes' : 'Create draft'} onCancel={onClose} disabled={!account || !amount || (method === 'bank' && !bankId) || (isPosted && reason.trim().length < 3)} />
    </form>
  </OperationModal>;
}

function DeleteModal({ voucher, isSuperAdmin, onClose, onDone }: { voucher: Voucher; isSuperAdmin: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const isPosted = voucher.status === 'posted';
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError(null);
    try {
      await api.post(`/v1/vouchers/${voucher.id}/delete`, { reason: reason || null, override_day_end: override });
      onDone(isPosted ? `Voucher ${voucher.invoice_no} deleted. Its ledger entries were reversed.` : `Voucher ${voucher.invoice_no} deleted.`);
    } catch (submitError) { setError(getApiErrorMessage(submitError)); } finally { setSaving(false); }
  }

  return <OperationModal title={`Delete voucher ${voucher.invoice_no}?`} description={`${financeDate(voucher.date)} · ${financeMoney(voucher.amount)}`} onClose={onClose} width="max-w-lg" icon={Trash2}>
    <form onSubmit={submit} className="space-y-4 p-6">
      {error && <OperationNotice type="error">{error}</OperationNotice>}
      <OperationNotice type="warning">{isPosted
        ? 'This voucher is posted. Its ledger entries will be reversed and it stays in the list marked as void for the audit trail. This cannot be undone.'
        : 'This voucher never reached the ledger and will be removed permanently.'}</OperationNotice>
      {isPosted && <OperationField label="Reason" required><textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Entered twice" /></OperationField>}
      {isPosted && isSuperAdmin && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Allow changes in a day that is already closed (Super Admin override)</label>}
      <OperationActions saving={saving} submitLabel="Delete voucher" onCancel={onClose} disabled={isPosted && reason.trim().length < 3} />
    </form>
  </OperationModal>;
}
