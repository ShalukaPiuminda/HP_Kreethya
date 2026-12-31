'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpenCheck, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Eye, Pencil, Plus, Trash2, X } from 'lucide-react';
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
import {
  type JournalEntry,
  type LedgerAccount,
  type RegisterEntry,
  financeDate,
  financeMoney,
  financeToday,
} from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';
import { SearchSelect } from '@/components/search-select';
import { useConfirm } from '@/components/confirm-dialog';
import { TablePagination } from '@/components/table-pagination';

type Notice = { type: 'success' | 'error'; text: string } | null;
type Meta = { current_page: number; last_page: number; per_page: number; total: number };

const inputClass = 'w-full rounded-xl border border-slate-200 px-3 py-2.5';
const smallInput = 'w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm';

export default function JournalsPage() {
  const [tab, setTab] = useState<'journals' | 'register'>('journals');
  const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    api.getAll<LedgerAccount>('/v1/accounts')
      .then((response) => setAccounts(response.data || []))
      .catch((error) => setNotice({ type: 'error', text: getApiErrorMessage(error) }));
  }, []);

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="General Ledger"
        title="Journal Entries"
        description="Record manual journal vouchers with balanced debit and credit lines, and review every posting in the general ledger."
        icon={BookOpenCheck}
      />
      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}
      <div className="inline-flex rounded-xl bg-slate-100 p-1 text-sm font-semibold">
        <button onClick={() => setTab('journals')} className={`rounded-lg px-4 py-2 ${tab === 'journals' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'}`}>Journal vouchers</button>
        <button onClick={() => setTab('register')} className={`rounded-lg px-4 py-2 ${tab === 'register' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'}`}>GL register</button>
      </div>
      {tab === 'journals'
        ? <JournalVouchers accounts={accounts} onNotice={setNotice} />
        : <GlRegister accounts={accounts} onNotice={setNotice} />}
    </div>
  );
}

/* ---------------------------------------------------------------- Journal vouchers */

function JournalVouchers({ accounts, onNotice }: { accounts: LedgerAccount[]; onNotice: (notice: Notice) => void }) {
  const { hasPermission, isSuperAdmin } = useAuth();
  const [rows, setRows] = useState<JournalEntry[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [viewing, setViewing] = useState<JournalEntry | null>(null);
  const [deleting, setDeleting] = useState<JournalEntry | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), per_page: String(pageSize) });
      if (status) params.set('status', status);
      if (search.trim()) params.set('search', search.trim());
      const response = await api.get<JournalEntry[]>(`/v1/journals?${params}`);
      setRows(response.data || []);
      setMeta(response.meta || null);
    } catch (error) {
      onNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, status, search, onNotice]);

  useEffect(() => {
    const timer = window.setTimeout(load, 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const confirm = useConfirm();
  async function post(row: JournalEntry) {
    const closedNote = row.day_closed ? ' The day is already closed, so this needs a Super Admin override.' : '';
    if (!(await confirm({ title: `Post journal ${row.jv_no}?`, message: `This writes ${financeMoney(row.total)} to the ledger. Later edits or deletes reverse it and keep a full audit trail.${closedNote}`, confirmLabel: 'Post to ledger', tone: 'success' }))) return;
    try {
      await api.post(`/v1/journals/${row.id}/post`, { override_day_end: Boolean(row.day_closed && isSuperAdmin) });
      onNotice({ type: 'success', text: `Journal ${row.jv_no} posted.` });
      load();
    } catch (error) {
      onNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  const done = (text: string) => { setCreating(false); setEditing(null); setDeleting(null); onNotice({ type: 'success', text }); load(); };
  const canCreate = hasPermission('accounts', 'can_create');
  const canUpdate = hasPermission('accounts', 'can_update');
  const canDelete = hasPermission('accounts', 'can_delete');
  const drafts = rows.filter((row) => row.status === 'draft');
  const posted = rows.filter((row) => row.status === 'posted');

  return (
    <>
      <section className="grid gap-4 sm:grid-cols-3">
        <OperationMetric label="Drafts on this page" value={String(drafts.length)} tone="amber" />
        <OperationMetric label="Posted value on this page" value={financeMoney(posted.reduce((sum, row) => sum + Number(row.total), 0))} tone="emerald" />
        <OperationMetric label="Journal vouchers" value={String(meta?.total ?? rows.length)} tone="indigo" />
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search JV no, narration or reference..." className="min-w-[240px] flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm" />
          <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
            <option value="">All statuses</option><option value="draft">Draft</option><option value="posted">Posted</option><option value="void">Void (deleted)</option>
          </select>
          {canCreate && <button onClick={() => setCreating(true)} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus className="h-4 w-4" /> New journal</button>}
        </div>
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Journal</th><th className="px-5 py-3">Accounts</th><th className="px-5 py-3 text-right">Amount</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <LoadingTableRow columns={5} label="Loading journals..." /> : rows.length === 0 ? <tr><td colSpan={5} className="px-5 py-14 text-center text-slate-400">No journal entries found.</td></tr> : rows.map((row) => (
                <tr key={row.id} className="align-top">
                  <td className="px-5 py-4">
                    <div className="font-semibold">{row.jv_no}{row.edit_count > 0 && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">edited ×{row.edit_count}</span>}</div>
                    <div className="text-xs text-slate-500">{financeDate(row.date)}{row.reference ? ` · Ref ${row.reference}` : ''}</div>
                    <div className="mt-1 max-w-md text-xs text-slate-600">{row.narration}</div>
                    {row.status === 'void' && row.void_reason && <div className="mt-1 text-xs text-rose-600">Deleted by {row.voided_by}: {row.void_reason}</div>}
                  </td>
                  <td className="px-5 py-4 text-xs">
                    {row.lines.slice(0, 4).map((line) => <div key={line.id ?? line.line_no} className={Number(line.credit) > 0 ? 'pl-4 text-slate-500' : 'text-slate-700'}>{Number(line.debit) > 0 ? 'Dr' : 'Cr'} {line.account_code} · {line.account?.description}</div>)}
                    {row.lines.length > 4 && <div className="text-slate-400">+{row.lines.length - 4} more lines</div>}
                  </td>
                  <td className="px-5 py-4 text-right font-semibold">{financeMoney(row.total)}</td>
                  <td className="px-5 py-4"><StatusPill status={row.status} /></td>
                  <td className="px-5 py-4 text-right"><div className="inline-flex flex-wrap justify-end gap-1">
                    <button onClick={() => setViewing(row)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"><Eye className="h-4 w-4" /> View</button>
                    {row.status === 'draft' && canUpdate && <button onClick={() => post(row)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><CheckCircle2 className="h-4 w-4" /> Post</button>}
                    {canUpdate && row.status !== 'void' && <button onClick={() => setEditing(row)} disabled={!row.can_edit} title={row.can_edit ? 'Edit journal' : row.change_blockers?.join(' ')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40"><Pencil className="h-4 w-4" /> Edit</button>}
                    {canDelete && row.status !== 'void' && <button onClick={() => setDeleting(row)} disabled={!row.can_delete} title={row.can_delete ? 'Delete journal' : row.change_blockers?.join(' ')} className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"><Trash2 className="h-4 w-4" /> Delete</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {meta && meta.total > 0 && <TablePagination page={meta.current_page} pageSize={pageSize} pageCount={meta.last_page} total={meta.total} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} disabled={loading} itemLabel="journals" />}
      </section>
      {creating && <JournalModal accounts={accounts} isSuperAdmin={isSuperAdmin} canPost={canUpdate} onClose={() => setCreating(false)} onSaved={done} />}
      {editing && <JournalModal entry={editing} accounts={accounts} isSuperAdmin={isSuperAdmin} canPost={canUpdate} onClose={() => setEditing(null)} onSaved={done} />}
      {viewing && <JournalView entry={viewing} onClose={() => setViewing(null)} />}
      {deleting && <DeleteJournalModal entry={deleting} isSuperAdmin={isSuperAdmin} onClose={() => setDeleting(null)} onDone={done} />}
    </>
  );
}

type DraftLine = { key: number; account_code: string; debit: string; credit: string; memo: string };
let lineKey = 0;
const blankLine = (): DraftLine => ({ key: ++lineKey, account_code: '', debit: '', credit: '', memo: '' });
const cents = (value: string | number) => Math.round(Number(value || 0) * 100);

function JournalModal({ entry, accounts, isSuperAdmin, canPost, onClose, onSaved }: { entry?: JournalEntry; accounts: LedgerAccount[]; isSuperAdmin: boolean; canPost: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const isPosted = entry?.status === 'posted';
  const [date, setDate] = useState(entry?.date?.slice(0, 10) || financeToday());
  const [narration, setNarration] = useState(entry?.narration || '');
  const [reference, setReference] = useState(entry?.reference || '');
  const [lines, setLines] = useState<DraftLine[]>(() => entry?.lines.length
    ? entry.lines.map((line) => ({ key: ++lineKey, account_code: line.account_code, debit: Number(line.debit) > 0 ? String(Number(line.debit)) : '', credit: Number(line.credit) > 0 ? String(Number(line.credit)) : '', memo: line.memo || '' }))
    : [blankLine(), blankLine()]);
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [allowControl, setAllowControl] = useState(() => Boolean(entry?.lines.some((line) => accounts.find((account) => account.code === line.account_code)?.is_control)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountOptions = useMemo(() => accounts
    .filter((account) => account.is_active && (allowControl || !account.is_control))
    .map((account) => ({ value: account.code, label: `${account.code} · ${account.description}`, description: account.type?.category?.name })), [accounts, allowControl]);

  const totalDebit = lines.reduce((sum, line) => sum + cents(line.debit), 0);
  const totalCredit = lines.reduce((sum, line) => sum + cents(line.credit), 0);
  const difference = totalDebit - totalCredit;
  const filled = lines.filter((line) => line.account_code || cents(line.debit) || cents(line.credit));
  const lineProblems = filled.some((line) => !line.account_code || (cents(line.debit) > 0) === (cents(line.credit) > 0) || cents(line.debit) < 0 || cents(line.credit) < 0);
  const distinctAccounts = new Set(filled.map((line) => line.account_code)).size;
  const balanced = totalDebit > 0 && difference === 0 && !lineProblems && filled.length >= 2 && distinctAccounts >= 2;

  function update(key: number, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line) => {
      if (line.key !== key) return line;
      const next = { ...line, ...patch };
      // A line sits on one side only: typing a debit clears the credit and vice versa.
      if (patch.debit !== undefined && patch.debit !== '') next.credit = '';
      if (patch.credit !== undefined && patch.credit !== '') next.debit = '';
      return next;
    }));
  }

  function fillDifference(key: number) {
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    const others = lines.filter((item) => item.key !== key);
    const diff = others.reduce((sum, item) => sum + cents(item.debit) - cents(item.credit), 0);
    if (diff === 0) return;
    update(key, diff > 0 ? { credit: (diff / 100).toFixed(2) } : { debit: (-diff / 100).toFixed(2) });
  }

  async function submit(postNow: boolean) {
    setSaving(true); setError(null);
    const body = {
      date,
      narration,
      reference: reference || null,
      lines: filled.map((line) => ({ account_code: line.account_code, debit: Number(line.debit || 0), credit: Number(line.credit || 0), memo: line.memo || null })),
      allow_control_accounts: allowControl,
      override_day_end: override,
    };
    try {
      if (entry) {
        await api.put(`/v1/journals/${entry.id}`, { ...body, reason: isPosted ? reason : null });
        onSaved(isPosted ? `Journal ${entry.jv_no} updated. The old posting was reversed and the new lines posted.` : `Journal ${entry.jv_no} updated.`);
      } else {
        await api.post('/v1/journals', { ...body, post_now: postNow });
        onSaved(postNow ? 'Journal entry posted.' : 'Draft journal entry saved.');
      }
    } catch (submitError) { setError(getApiErrorMessage(submitError)); } finally { setSaving(false); }
  }

  const disabled = !balanced || narration.trim().length < 3 || !date || (isPosted && reason.trim().length < 3);

  return (
    <OperationModal
      title={entry ? `Edit journal ${entry.jv_no}` : 'New journal entry'}
      description={isPosted ? 'This journal is posted. Saving reverses its ledger posting and posts the new lines; both stay in the GL register.' : 'Debits must equal credits. Save as a draft to review, or post straight to the ledger.'}
      onClose={onClose}
      width="max-w-5xl"
      icon={BookOpenCheck}
    >
      <form onSubmit={(event) => { event.preventDefault(); submit(false); }} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <div className="grid gap-4 sm:grid-cols-[180px_1fr_200px]">
          <OperationField label="Date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} /></OperationField>
          <OperationField label="Narration" required><input value={narration} onChange={(event) => setNarration(event.target.value)} placeholder="e.g. Reclassify March rent to prepaid" className={inputClass} /></OperationField>
          <OperationField label="Reference"><input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Doc / bill no." className={inputClass} /></OperationField>
        </div>

        <div className="rounded-2xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="w-8 px-3 py-2">#</th><th className="px-3 py-2 text-left">Account</th><th className="w-36 px-3 py-2 text-right">Debit</th><th className="w-36 px-3 py-2 text-right">Credit</th><th className="px-3 py-2 text-left">Line memo</th><th className="w-10" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((line, index) => (
                <tr key={line.key}>
                  <td className="px-3 py-2 text-center text-xs text-slate-400">{index + 1}</td>
                  <td className="min-w-[240px] px-3 py-2"><SearchSelect value={line.account_code} onChange={(value) => update(line.key, { account_code: value })} options={accountOptions} placeholder="Select account" searchPlaceholder="Search by code or name..." className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm" /></td>
                  <td className="px-3 py-2"><input type="number" min="0" step="0.01" value={line.debit} onChange={(event) => update(line.key, { debit: event.target.value })} onDoubleClick={() => fillDifference(line.key)} className={`${smallInput} text-right`} /></td>
                  <td className="px-3 py-2"><input type="number" min="0" step="0.01" value={line.credit} onChange={(event) => update(line.key, { credit: event.target.value })} onDoubleClick={() => fillDifference(line.key)} className={`${smallInput} text-right`} /></td>
                  <td className="px-3 py-2"><input value={line.memo} onChange={(event) => update(line.key, { memo: event.target.value })} className={smallInput} /></td>
                  <td className="px-2 py-2"><button type="button" onClick={() => setLines((current) => current.length > 2 ? current.filter((item) => item.key !== line.key) : current)} disabled={lines.length <= 2} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30" aria-label="Remove line"><X className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
              <tr>
                <td colSpan={2} className="px-3 py-2"><button type="button" onClick={() => setLines((current) => [...current, blankLine()])} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"><Plus className="h-3.5 w-3.5" /> Add line</button><span className="ml-3 text-xs font-normal text-slate-400">Double-click an amount to fill the difference.</span></td>
                <td className="px-3 py-2 text-right">{financeMoney(totalDebit / 100)}</td>
                <td className="px-3 py-2 text-right">{financeMoney(totalCredit / 100)}</td>
                <td colSpan={2} className={`px-3 py-2 text-xs ${difference === 0 && totalDebit > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{difference === 0 ? (totalDebit > 0 ? 'Balanced' : 'Enter amounts') : `Out of balance by ${financeMoney(Math.abs(difference) / 100)} (${difference > 0 ? 'more debit' : 'more credit'})`}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {lineProblems && <p className="text-xs text-rose-600">Every line needs an account and either a debit or a credit amount, not both.</p>}
        {!lineProblems && filled.length >= 2 && distinctAccounts < 2 && <p className="text-xs text-rose-600">Use at least two different accounts.</p>}

        {isPosted && <OperationField label="Reason for edit" required><textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Wrong expense account used" /></OperationField>}
        {isSuperAdmin && <div className="space-y-2 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <label className="flex items-center gap-2"><input type="checkbox" checked={allowControl} onChange={(event) => setAllowControl(event.target.checked)} /> Allow control accounts (receivables, payables, bank, cheques, advances). Their sub-ledgers will not be updated.</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Allow posting in a day that is already closed (Super Admin override)</label>
        </div>}

        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-5">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
          {entry ? (
            <button type="submit" disabled={saving || disabled} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white disabled:bg-slate-300">{saving ? 'Saving...' : 'Save changes'}</button>
          ) : (
            <>
              <button type="submit" disabled={saving || disabled} className="rounded-xl border border-indigo-200 px-5 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">{saving ? 'Saving...' : 'Save draft'}</button>
              {canPost && <button type="button" onClick={() => submit(true)} disabled={saving || disabled} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white disabled:bg-slate-300">Save &amp; post</button>}
            </>
          )}
        </div>
      </form>
    </OperationModal>
  );
}

function JournalView({ entry, onClose }: { entry: JournalEntry; onClose: () => void }) {
  return (
    <OperationModal title={`Journal ${entry.jv_no}`} description={`${financeDate(entry.date)} · ${entry.narration}`} onClose={onClose} width="max-w-3xl" icon={BookOpenCheck}>
      <div className="space-y-4 p-6 text-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
          <span>Status: <StatusPill status={entry.status} /></span>
          {entry.reference && <span>Reference: {entry.reference}</span>}
          {entry.gl_number && <span>Ledger no: <span className="font-mono">{entry.gl_number}</span></span>}
          {entry.posted_by && <span>Posted by {entry.posted_by}</span>}
          {entry.UID && <span>Last changed by {entry.UID}</span>}
        </div>
        {entry.last_edit_reason && <OperationNotice type="warning">Last edit reason: {entry.last_edit_reason}</OperationNotice>}
        {entry.void_reason && <OperationNotice type="error" popup={false}>Deleted by {entry.voided_by}: {entry.void_reason}</OperationNotice>}
        <table className="w-full">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2 text-left">Account</th><th className="px-3 py-2 text-left">Memo</th><th className="px-3 py-2 text-right">Debit</th><th className="px-3 py-2 text-right">Credit</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {entry.lines.map((line) => <tr key={line.id ?? line.line_no}><td className={`px-3 py-2 ${Number(line.credit) > 0 ? 'pl-8' : ''}`}><Link href={`/dashboard/chart-of-accounts/${encodeURIComponent(line.account_code)}`} className="text-indigo-700 hover:underline">{line.account_code}</Link> · {line.account?.description}</td><td className="px-3 py-2 text-slate-500">{line.memo}</td><td className="px-3 py-2 text-right">{Number(line.debit) > 0 ? financeMoney(line.debit) : ''}</td><td className="px-3 py-2 text-right">{Number(line.credit) > 0 ? financeMoney(line.credit) : ''}</td></tr>)}
          </tbody>
          <tfoot className="border-t-2 border-slate-200 font-semibold"><tr><td colSpan={2} className="px-3 py-2">Total</td><td className="px-3 py-2 text-right">{financeMoney(entry.total)}</td><td className="px-3 py-2 text-right">{financeMoney(entry.total)}</td></tr></tfoot>
        </table>
      </div>
    </OperationModal>
  );
}

function DeleteJournalModal({ entry, isSuperAdmin, onClose, onDone }: { entry: JournalEntry; isSuperAdmin: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const isPosted = entry.status === 'posted';
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setError(null);
    try {
      await api.post(`/v1/journals/${entry.id}/delete`, { reason: reason || null, override_day_end: override });
      onDone(isPosted ? `Journal ${entry.jv_no} deleted. Its ledger posting was reversed.` : `Draft journal ${entry.jv_no} deleted.`);
    } catch (submitError) { setError(getApiErrorMessage(submitError)); } finally { setSaving(false); }
  }

  return (
    <OperationModal title={`Delete journal ${entry.jv_no}?`} description={`${financeDate(entry.date)} · ${financeMoney(entry.total)}`} onClose={onClose} width="max-w-lg" icon={Trash2}>
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <OperationNotice type="warning">{isPosted
          ? 'This journal is posted. A reversing entry will cancel its effect on every account, and the journal stays in the list marked as void for the audit trail. This cannot be undone.'
          : 'This draft never reached the ledger and will be removed permanently.'}</OperationNotice>
        {isPosted && <OperationField label="Reason" required><textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="e.g. Entered twice" /></OperationField>}
        {isPosted && isSuperAdmin && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Allow changes in a day that is already closed (Super Admin override)</label>}
        <OperationActions saving={saving} submitLabel="Delete journal" onCancel={onClose} disabled={isPosted && reason.trim().length < 3} />
      </form>
    </OperationModal>
  );
}

/* ---------------------------------------------------------------- GL register */

function GlRegister({ accounts, onNotice }: { accounts: LedgerAccount[]; onNotice: (notice: Notice) => void }) {
  const [rows, setRows] = useState<RegisterEntry[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [type, setType] = useState('');
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<string[]>('/v1/journals/register/types').then((response) => setTypes(response.data || [])).catch(() => setTypes([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), per_page: String(pageSize) });
      Object.entries({ from, to, kind, type, account, search: search.trim() }).forEach(([key, value]) => { if (value) params.set(key, value); });
      const response = await api.get<RegisterEntry[]>(`/v1/journals/register?${params}`);
      setRows(response.data || []);
      setMeta(response.meta || null);
    } catch (error) {
      onNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, from, to, kind, type, account, search, onNotice]);

  useEffect(() => {
    const timer = window.setTimeout(load, 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const reset = <T,>(setter: (value: T) => void) => (value: T) => { setter(value); setPage(1); };
  const toggle = (key: string) => setExpanded((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const unbalanced = rows.filter((row) => !row.balanced).length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 xl:grid-cols-6">
        <input type="date" value={from} onChange={(event) => reset(setFrom)(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" aria-label="From date" />
        <input type="date" value={to} onChange={(event) => reset(setTo)(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" aria-label="To date" />
        <select value={kind} onChange={(event) => reset(setKind)(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="">All postings</option><option value="manual">Manual journals</option><option value="system">System postings</option><option value="reversal">Reversals only</option></select>
        <select value={type} onChange={(event) => reset(setType)(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"><option value="">All transaction types</option>{types.map((item) => <option key={item} value={item}>{item}</option>)}</select>
        <SearchSelect value={account} onChange={reset(setAccount)} options={[{ value: '', label: 'All accounts' }, ...accounts.map((item) => ({ value: item.code, label: `${item.code} · ${item.description}` }))]} placeholder="All accounts" searchPlaceholder="Search accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm" />
        <input value={search} onChange={(event) => reset(setSearch)(event.target.value)} placeholder="Document / ref no..." className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm" />
      </div>
      {unbalanced > 0 && <div className="border-b border-rose-100 bg-rose-50 px-5 py-2 text-xs font-semibold text-rose-700">{unbalanced} posting(s) on this page are not balanced. Check them with the system administrator.</div>}
      <div className="content-scrollbar overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="w-8 px-3 py-3" /><th className="px-4 py-3">Date</th><th className="px-4 py-3">Document</th><th className="px-4 py-3">Source</th><th className="px-4 py-3 text-right">Debit</th><th className="px-4 py-3 text-right">Credit</th><th className="px-4 py-3">By</th><th className="px-4 py-3 text-right">Change</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? <LoadingTableRow columns={8} label="Loading ledger postings..." /> : rows.length === 0 ? <tr><td colSpan={8} className="px-5 py-14 text-center text-slate-400">No postings found.</td></tr> : rows.map((row) => {
              const open = expanded.has(row.key);
              return (
                <Fragment key={row.key}>
                  <tr className={`cursor-pointer hover:bg-slate-50 ${row.balanced ? '' : 'bg-rose-50/60'}`} onClick={() => toggle(row.key)}>
                    <td className="px-3 py-3 text-slate-400">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                    <td className="whitespace-nowrap px-4 py-3">{financeDate(row.date)}</td>
                    <td className="px-4 py-3"><div className="font-mono text-xs font-semibold">{row.trance_no}</div><div className="text-[11px] text-slate-500">{row.trance_type}</div></td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.is_manual ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>{row.source}</span>{row.is_reversal && <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Reversal</span>}</td>
                    <td className="px-4 py-3 text-right font-semibold">{financeMoney(row.total_debit)}</td>
                    <td className="px-4 py-3 text-right font-semibold">{financeMoney(row.total_credit)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{row.uid}</td>
                    <td className="px-4 py-3 text-right text-xs" onClick={(event) => event.stopPropagation()}>
                      {row.source_path
                        ? <Link href={row.source_path} className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline">{row.is_manual ? 'Journal vouchers' : `Edit in ${row.source}`} <ExternalLink className="h-3 w-3" /></Link>
                        : <span className="text-slate-400">System posting</span>}
                    </td>
                  </tr>
                  {open && <tr className="bg-slate-50/70"><td /><td colSpan={7} className="px-4 pb-4 pt-1">
                    <table className="w-full text-xs">
                      <tbody>{row.lines.map((line, index) => <tr key={index}><td className={`py-1 ${line.credit > 0 ? 'pl-8' : ''}`}><Link href={`/dashboard/chart-of-accounts/${encodeURIComponent(line.account_code)}`} className="text-indigo-700 hover:underline">{line.account_code}</Link> · {line.account_name}</td><td className="py-1 text-slate-400">{line.reference !== row.trance_no ? line.reference : ''}</td><td className="w-36 py-1 text-right">{line.debit > 0 ? financeMoney(line.debit) : ''}</td><td className="w-36 py-1 text-right">{line.credit > 0 ? financeMoney(line.credit) : ''}</td></tr>)}</tbody>
                    </table>
                  </td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {meta && meta.total > 0 && <TablePagination page={meta.current_page} pageSize={pageSize} pageCount={meta.last_page} total={meta.total} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} disabled={loading} itemLabel="postings" />}
    </section>
  );
}
