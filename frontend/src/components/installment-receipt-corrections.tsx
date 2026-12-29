'use client';

import { useEffect, useMemo, useState } from 'react';
import { Ban, Eye, LoaderCircle, PencilLine, Printer, ShieldAlert } from 'lucide-react';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { useConfirm, useConfirmInput } from '@/components/confirm-dialog';
import { OperationActions, OperationField, OperationModal, OperationNotice, StatusPill } from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import {
  type HpInstallment,
  type HpOptions,
  type HpPayment,
  type HpReceiptCorrectionCheck,
  type HpReceiptSnapshot,
  installmentReceiptPath,
  money,
  openInstallmentReceipt,
  paymentReceiptNo,
  shortDate,
} from '@/lib/hp';

/** Permission module Super Admin grants per role: can_update = Edit, can_delete = Cancel. */
export const RECEIPT_CORRECTION_MODULE = 'installment-corrections';

export type ReceiptGroup = {
  receiptNo: string;
  date: string;
  method: string;
  bankDetailId: number | null;
  total: number;
  principal: number;
  penalty: number;
  discount: number;
  note: string | null;
  status: string;
  source: string;
  lastId: number;
  instalmentNos: number[];
  cancelReason: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  replacedBy: string | null;
  replaces: string | null;
};

const num = (value: string | number | null | undefined) => Number(value || 0);
const methodLabel = (method: string) => method.replaceAll('_', ' ');

/** One entry per receipt (collection), newest first. */
export function groupReceipts(instalments: HpInstallment[]): ReceiptGroup[] {
  const groups = new Map<string, ReceiptGroup>();
  for (const row of instalments) {
    for (const payment of row.payments || []) {
      const receiptNo = paymentReceiptNo(payment);
      const group = groups.get(receiptNo) ?? newGroup(receiptNo, payment);
      group.total += num(payment.total_amount);
      group.principal += num(payment.principal_amount);
      group.penalty += num(payment.penalty_amount);
      group.discount += num(payment.discount_amount);
      group.lastId = Math.max(group.lastId, payment.id);
      group.instalmentNos.push(row.instalment_no);
      groups.set(receiptNo, group);
    }
  }

  return [...groups.values()]
    .map((group) => ({ ...group, instalmentNos: [...new Set(group.instalmentNos)].sort((a, b) => a - b) }))
    .sort((a, b) => b.lastId - a.lastId);
}

function newGroup(receiptNo: string, payment: HpPayment): ReceiptGroup {
  return {
    receiptNo,
    date: payment.payment_date,
    method: payment.payment_method,
    bankDetailId: payment.bank_detail_id ?? null,
    total: 0,
    principal: 0,
    penalty: 0,
    discount: 0,
    note: payment.note ?? null,
    status: payment.status || 'posted',
    source: payment.source || 'collection',
    lastId: payment.id,
    instalmentNos: [],
    cancelReason: payment.cancel_reason ?? null,
    cancelledBy: payment.cancelled_by ?? null,
    cancelledAt: payment.cancelled_at ?? null,
    replacedBy: payment.replaced_by_receipt ?? null,
    replaces: payment.replaces_receipt ?? null,
  };
}

const receiptUrl = (receiptNo: string, action = '') => `/v1/hp/installment-receipts/${encodeURIComponent(receiptNo)}${action}`;

/** Receipt list with Edit / Cancel for users granted the corrections permission. */
export function ReceiptCorrectionsSection({ instalments, agreementOpen, onChanged }: {
  instalments: HpInstallment[];
  /** Active or completed agreements only; converted / returned ones are final. */
  agreementOpen: boolean;
  onChanged: (message: string) => void;
}) {
  const { hasPermission } = useAuth();
  const confirm = useConfirm();
  const confirmInput = useConfirmInput();
  const canEdit = hasPermission(RECEIPT_CORRECTION_MODULE, 'can_update');
  const canCancel = hasPermission(RECEIPT_CORRECTION_MODULE, 'can_delete');
  const receipts = useMemo(() => groupReceipts(instalments), [instalments]);
  const latestPosted = receipts.find((receipt) => receipt.status === 'posted')?.receiptNo;
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; text: string; details?: string[] } | null>(null);
  const [editing, setEditing] = useState<{ receipt: ReceiptGroup; check: HpReceiptCorrectionCheck } | null>(null);

  if (receipts.length === 0) return null;

  async function loadCheck(receipt: ReceiptGroup): Promise<HpReceiptCorrectionCheck | null> {
    setNotice(null);
    setBusy(receipt.receiptNo);
    try {
      const response = await api.get<HpReceiptCorrectionCheck>(receiptUrl(receipt.receiptNo, '/correction-check'));
      const check = response.data ?? null;
      if (check && !check.can_cancel) {
        setNotice({ type: 'error', text: `Receipt ${receipt.receiptNo} cannot be changed:`, details: check.blockers });
        return null;
      }
      return check;
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function confirmClosedDay(check: HpReceiptCorrectionCheck, receipt: ReceiptGroup): Promise<boolean> {
    if (!check.day_closed) return true;
    return confirm({
      title: 'This day is already closed',
      message: `Day-end for ${shortDate(receipt.date)} is closed. As Super Admin you can override; the reversal is posted with today's date so the closed day's cash stays unchanged, and the change is flagged in the activity log.`,
      tone: 'warning',
      confirmLabel: 'Override and continue',
    });
  }

  async function cancelReceipt(receipt: ReceiptGroup) {
    const check = await loadCheck(receipt);
    if (!check || !(await confirmClosedDay(check, receipt))) return;
    const reason = await confirmInput({
      title: `Cancel receipt ${receipt.receiptNo}?`,
      message: `${money(receipt.total)} collected on ${shortDate(receipt.date)} will be reversed: installment balances, agreement totals, customer ledger, accounts${receipt.method === 'cheque' ? ' and the pending cheque' : ''}. The receipt stays on record as CANCELLED.`,
      inputLabel: 'Cancellation reason',
      placeholder: 'Why is this receipt being cancelled?',
      multiline: true,
      tone: 'danger',
      confirmLabel: 'Cancel receipt',
    });
    if (reason === null) return;

    setBusy(receipt.receiptNo);
    try {
      const response = await api.post(receiptUrl(receipt.receiptNo, '/cancel'), {
        reason,
        override_closed_day: check.day_closed,
      });
      onChanged(response.message || `Receipt ${receipt.receiptNo} cancelled.`);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function editReceipt(receipt: ReceiptGroup) {
    const check = await loadCheck(receipt);
    if (!check || !(await confirmClosedDay(check, receipt))) return;
    setEditing({ receipt, check });
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-slate-900">Receipts</h3>
        <span className="text-xs text-slate-500">
          {canEdit || canCancel
            ? 'Only the latest receipt can be edited or cancelled. To fix an older one, cancel the newer receipts first.'
            : 'Newest first.'}
        </span>
      </div>
      {notice && <div className="mb-3"><OperationNotice type={notice.type} details={notice.details}>{notice.text}</OperationNotice></div>}
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Receipt</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Method</th>
              <th className="px-4 py-3">Installments</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {receipts.map((receipt) => {
              const isVoid = receipt.status !== 'posted';
              const changeable = agreementOpen && !isVoid && receipt.source !== 'agreement' && receipt.receiptNo === latestPosted;
              const lockedReason = isVoid
                ? `This receipt is ${receipt.status}.`
                : receipt.source === 'agreement'
                  ? 'Collected with the agreement at sale; cannot be changed here.'
                  : !agreementOpen
                    ? 'The agreement is closed.'
                    : 'Only the latest receipt can be changed. Cancel newer receipts first.';
              return (
                <tr key={receipt.receiptNo} className={`align-top ${isVoid ? 'bg-slate-50/60 text-slate-400' : ''}`}>
                  <td className="px-4 py-3">
                    <div className={`font-semibold ${isVoid ? 'line-through' : 'text-slate-900'}`}>{receipt.receiptNo}</div>
                    {receipt.replaces && <div className="text-xs text-slate-500">Replaces <button type="button" className="font-semibold text-indigo-600 hover:underline" onClick={() => openInstallmentReceipt(receipt.replaces!)}>{receipt.replaces}</button></div>}
                    {receipt.replacedBy && <div className="text-xs text-slate-500">Replaced by <button type="button" className="font-semibold text-indigo-600 hover:underline" onClick={() => openInstallmentReceipt(receipt.replacedBy!)}>{receipt.replacedBy}</button></div>}
                    {receipt.status === 'cancelled' && receipt.cancelReason && (
                      <div className="mt-1 max-w-xs text-xs text-rose-600" title={receipt.cancelReason}>
                        {receipt.cancelReason}{receipt.cancelledBy ? ` — ${receipt.cancelledBy}` : ''}{receipt.cancelledAt ? `, ${shortDate(receipt.cancelledAt)}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{shortDate(receipt.date)}</td>
                  <td className="px-4 py-3 capitalize">{methodLabel(receipt.method)}</td>
                  <td className="px-4 py-3">#{receipt.instalmentNos.join(', #')}</td>
                  <td className={`px-4 py-3 text-right font-semibold ${isVoid ? 'line-through' : 'text-slate-900'}`}>
                    {money(receipt.total)}
                    {receipt.discount > 0 && <div className="text-xs font-normal text-slate-500">+ {money(receipt.discount)} discount</div>}
                  </td>
                  <td className="px-4 py-3"><StatusPill status={receipt.status} /></td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      <IconButton label={`Print receipt ${receipt.receiptNo}`} onClick={() => openInstallmentReceipt(receipt.receiptNo)} icon={<Printer className="h-4 w-4" />} />
                      {canEdit && (
                        <IconButton
                          label={changeable ? `Edit receipt ${receipt.receiptNo}` : lockedReason}
                          disabled={!changeable || busy !== null}
                          busy={busy === receipt.receiptNo}
                          onClick={() => void editReceipt(receipt)}
                          icon={<PencilLine className="h-4 w-4" />}
                        />
                      )}
                      {canCancel && (
                        <IconButton
                          label={changeable ? `Cancel receipt ${receipt.receiptNo}` : lockedReason}
                          tone="danger"
                          disabled={!changeable || busy !== null}
                          onClick={() => void cancelReceipt(receipt)}
                          icon={<Ban className="h-4 w-4" />}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editing && (
        <EditReceiptModal
          receipt={editing.receipt}
          check={editing.check}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            onChanged(message);
          }}
        />
      )}
    </section>
  );
}

function IconButton({ label, onClick, icon, disabled = false, busy = false, tone = 'default' }: {
  label: string;
  onClick: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'default' | 'danger';
}) {
  const hover = tone === 'danger' ? 'hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700' : 'hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white ${hover}`}
    >
      {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : icon}
    </button>
  );
}

type EditResult = {
  preview: boolean;
  receipt_no: string;
  new_receipt_no?: string;
  before: HpReceiptSnapshot;
  after: HpReceiptSnapshot;
};

/** Edit = the original is cancelled and the corrected collection is posted as a new receipt. */
function EditReceiptModal({ receipt, check, onClose, onSaved }: {
  receipt: ReceiptGroup;
  check: HpReceiptCorrectionCheck;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { isSuperAdmin } = useAuth();
  const [options, setOptions] = useState<HpOptions | null>(null);
  const [paymentDate, setPaymentDate] = useState(receipt.date.slice(0, 10));
  const [amount, setAmount] = useState(String(Math.round(receipt.total * 100) / 100));
  const [method, setMethod] = useState(receipt.method);
  const [bankId, setBankId] = useState(receipt.bankDetailId ? String(receipt.bankDetailId) : '');
  const [discount, setDiscount] = useState(String(Math.round(receipt.discount * 100) / 100));
  const [waive, setWaive] = useState(false);
  const [note, setNote] = useState(receipt.note || '');
  const [cheque, setCheque] = useState({ bank_id: '', bank_branch_id: '', cheque_no: '', account_no: '', date: receipt.date.slice(0, 10) });
  const [reason, setReason] = useState('');
  // Closed-day override is only possible for Super Admin; it also covers the new payment date.
  const [override, setOverride] = useState(check.day_closed);
  const [preview, setPreview] = useState<EditResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<HpOptions>('/v1/hp/options')
      .then((response) => setOptions(response.data || null))
      .catch((loadError) => setError(getApiErrorMessage(loadError)));
  }, []);

  const payload = (asPreview: boolean) => ({
    reason: reason.trim(),
    preview: asPreview,
    override_closed_day: isSuperAdmin && override,
    payment_date: paymentDate,
    amount: Number(amount),
    payment_method: method,
    bank_detail_id: bankId ? Number(bankId) : null,
    discount: Number(discount || 0),
    waive_penalty: waive,
    note: note || null,
    cheque: method === 'cheque'
      ? {
          bank_id: Number(cheque.bank_id),
          bank_branch_id: Number(cheque.bank_branch_id),
          cheque_no: cheque.cheque_no,
          account_no: cheque.account_no,
          due_date: cheque.date,
        }
      : null,
  });

  async function runPreview() {
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<EditResult>(receiptUrl(receipt.receiptNo, '/edit'), payload(true));
      setPreview(response.data ?? null);
    } catch (previewError) {
      setPreview(null);
      setError(getApiErrorMessage(previewError));
    } finally {
      setSaving(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    // Opened before the request so the browser does not block it as a pop-up.
    const printWindow = window.open('', '_blank');
    printWindow?.document.write('<p style="font-family:sans-serif;padding:24px;color:#475569">Preparing corrected receipt...</p>');
    try {
      const response = await api.post<EditResult>(receiptUrl(receipt.receiptNo, '/edit'), payload(false));
      const newReceipt = response.data?.new_receipt_no;
      if (newReceipt && printWindow && !printWindow.closed) {
        printWindow.location.replace(installmentReceiptPath(newReceipt));
      } else {
        printWindow?.close();
        if (newReceipt) openInstallmentReceipt(newReceipt);
      }
      onSaved(response.message || `Receipt ${receipt.receiptNo} corrected.`);
    } catch (submitError) {
      printWindow?.close();
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  const reasonMissing = reason.trim().length < 3;
  const inputClass = 'w-full rounded-xl border border-slate-200 px-3 py-2.5';

  return (
    <OperationModal
      title={`Edit receipt ${receipt.receiptNo}`}
      description={`${shortDate(receipt.date)} · ${methodLabel(receipt.method)} · ${money(receipt.total)}`}
      icon={PencilLine}
      onClose={onClose}
      width="max-w-3xl"
    >
      <form onSubmit={submit} className="space-y-5 p-6">
        <OperationNotice type="warning">
          Saving cancels {receipt.receiptNo} (all its effects are reversed) and posts the corrected collection as a new receipt.
          Penalty is recalculated for the payment date — use Preview to check the split before saving.
        </OperationNotice>
        {check.day_closed && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Day-end for {shortDate(receipt.date)} is closed. The reversal is posted with today&apos;s date and the change is flagged in the activity log.</span>
          </div>
        )}
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <div className="grid gap-4 sm:grid-cols-2">
          <OperationField label="Payment date" required><input type="date" value={paymentDate} onChange={(event) => { setPaymentDate(event.target.value); setPreview(null); }} className={inputClass} /></OperationField>
          <OperationField label="Payment amount" required help="Includes any penalty collected."><input type="number" step="0.01" min="0" value={amount} onChange={(event) => { setAmount(event.target.value); setPreview(null); }} className={inputClass} /></OperationField>
          <OperationField label="Payment method" required>
            <select value={method} onChange={(event) => { setMethod(event.target.value); setPreview(null); }} className={inputClass}>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="bank_transfer">Bank transfer</option>
              <option value="cheque">Cheque</option>
            </select>
          </OperationField>
          <OperationField label="Principal discount"><input type="number" step="0.01" min="0" value={discount} onChange={(event) => { setDiscount(event.target.value); setPreview(null); }} className={inputClass} /></OperationField>
          {['card', 'bank_transfer'].includes(method) && (
            <OperationField label="Bank account" required>
              <SearchSelect
                value={bankId}
                onChange={(value) => { setBankId(value); setPreview(null); }}
                options={(options?.bank_accounts || []).map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))}
                placeholder="Select account"
                searchPlaceholder="Search bank accounts..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5"
              />
            </OperationField>
          )}
          <label className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
            <input type="checkbox" checked={waive} onChange={(event) => { setWaive(event.target.checked); setPreview(null); }} /> Waive calculated penalty
          </label>
        </div>
        {method === 'cheque' && options && <ChequeEntryFields banks={options.cheque_banks} value={cheque} onChange={(value) => { setCheque(value); setPreview(null); }} />}
        <OperationField label="Collection note"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} className={inputClass} /></OperationField>
        <OperationField label="Reason for the correction" required help="Saved on the cancelled receipt and in the activity log.">
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} placeholder="e.g. Amount entered wrongly" className={inputClass} />
        </OperationField>
        {isSuperAdmin && (
          <label className="flex items-center gap-3 text-sm text-slate-600">
            <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} />
            Allow closed day-end override (Super Admin)
          </label>
        )}

        {preview && <PreviewTable before={preview.before} after={preview.after} />}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void runPreview()}
            disabled={saving || reasonMissing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Eye className="h-4 w-4" /> Preview
          </button>
          <div className="flex-1">
            <OperationActions saving={saving} submitLabel="Save correction" onCancel={onClose} disabled={reasonMissing} />
          </div>
        </div>
      </form>
    </OperationModal>
  );
}

function PreviewTable({ before, after }: { before: HpReceiptSnapshot; after: HpReceiptSnapshot }) {
  const rows: Array<[string, (snapshot: HpReceiptSnapshot) => string]> = [
    ['Date', (s) => shortDate(s.payment_date)],
    ['Method', (s) => methodLabel(s.payment_method)],
    ['Amount', (s) => money(s.amount)],
    ['Principal', (s) => money(s.principal)],
    ['Penalty', (s) => money(s.penalty)],
    ['Discount', (s) => money(s.discount)],
    ['Lines', (s) => s.lines],
  ];
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="px-4 py-2.5">Field</th><th className="px-4 py-2.5">Current receipt</th><th className="px-4 py-2.5">Corrected receipt</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(([label, value]) => {
            const oldValue = value(before);
            const newValue = value(after);
            return (
              <tr key={label} className="align-top">
                <td className="px-4 py-2 font-medium text-slate-700">{label}</td>
                <td className="px-4 py-2 text-slate-500">{oldValue}</td>
                <td className={`px-4 py-2 ${oldValue !== newValue ? 'font-semibold text-emerald-700' : 'text-slate-700'}`}>{newValue}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
