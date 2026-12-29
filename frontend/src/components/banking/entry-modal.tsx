'use client';

import { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Landmark, type LucideIcon } from 'lucide-react';
import { OperationActions, OperationField, OperationModal, OperationNotice } from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { api, getApiErrorMessage } from '@/lib/api';
import type { BankEntry, BankEntryType } from '@/lib/banking';
import { type FinanceOptions, financeMoney, financeToday } from '@/lib/finance';
import { useAuth } from '@/lib/auth-context';
import { BankAccountSelect, inputClass } from './shared';

const BANK = '1002';
const CASH = '1001';
const BANK_CHARGES = '5003';

const KINDS: Array<{ type: BankEntryType; label: string; help: string; icon: LucideIcon; tone: string }> = [
  { type: 'deposit', label: 'Money in', help: 'Deposit / receipt into the bank', icon: ArrowDownToLine, tone: 'emerald' },
  { type: 'withdrawal', label: 'Money out', help: 'Withdrawal / payment from the bank', icon: ArrowUpFromLine, tone: 'amber' },
  { type: 'transfer', label: 'Transfer', help: 'Between two of our bank accounts', icon: ArrowLeftRight, tone: 'sky' },
];

const PRESETS: Array<{ label: string; type: BankEntryType; offset: string; description: string }> = [
  { label: 'Cash deposited to bank', type: 'deposit', offset: CASH, description: 'Cash deposited to bank' },
  { label: 'Cash withdrawn from bank', type: 'withdrawal', offset: CASH, description: 'Cash withdrawn from bank' },
  { label: 'Bank charges / fees', type: 'withdrawal', offset: BANK_CHARGES, description: 'Bank charges' },
  { label: 'Interest received', type: 'deposit', offset: '', description: 'Interest received' },
];

const KIND_ACTIVE: Record<string, string> = {
  emerald: 'border-emerald-400 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-100',
  amber: 'border-amber-400 bg-amber-50 text-amber-800 ring-2 ring-amber-100',
  sky: 'border-sky-400 bg-sky-50 text-sky-800 ring-2 ring-sky-100',
};

export function BankEntryModal({
  options,
  entry,
  defaultBankId,
  onClose,
  onSaved,
}: {
  options: FinanceOptions;
  /** When given, the modal corrects this entry instead of creating a new one. */
  entry?: BankEntry | null;
  defaultBankId?: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { isSuperAdmin } = useAuth();
  const editing = Boolean(entry);
  const [type, setType] = useState<BankEntryType>(entry?.entry_type ?? 'deposit');
  const [date, setDate] = useState(entry?.date?.slice(0, 10) ?? financeToday());
  const [bankId, setBankId] = useState(entry ? String(entry.bank_detail_id) : defaultBankId ?? '');
  const [toBankId, setToBankId] = useState(entry?.to_bank_detail_id ? String(entry.to_bank_detail_id) : '');
  const [offset, setOffset] = useState(entry?.offset_account_code ?? CASH);
  const [amount, setAmount] = useState(entry ? String(Number(entry.amount)) : '');
  const [charges, setCharges] = useState(entry ? String(Number(entry.bank_charges)) : '0');
  const [description, setDescription] = useState(entry?.description ?? '');
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accounts = useMemo(
    () => options.accounts
      .filter((account) => account.is_active && account.code !== BANK)
      .map((account) => ({ value: account.code, label: `${account.code} · ${account.description}`, description: account.type?.name })),
    [options.accounts],
  );
  const accountName = (code: string) => options.accounts.find((account) => account.code === code)?.description ?? code;
  const bankName = (id: string) => options.bank_accounts.find((bank) => String(bank.id) === id)?.bank_name ?? 'Bank';

  const value = Number(amount || 0);
  const fee = Number(charges || 0);

  // Journal preview so the user can see exactly what will be posted.
  const preview = useMemo(() => {
    if (!value) return [];
    if (type === 'deposit') {
      return [
        { account: `Bank · ${bankName(bankId)}`, debit: value - fee, credit: 0 },
        ...(fee > 0 ? [{ account: 'Bank charges', debit: fee, credit: 0 }] : []),
        { account: offset ? accountName(offset) : 'Received from …', debit: 0, credit: value },
      ];
    }
    if (type === 'withdrawal') {
      return [
        { account: offset ? accountName(offset) : 'Paid for …', debit: value, credit: 0 },
        ...(fee > 0 ? [{ account: 'Bank charges', debit: fee, credit: 0 }] : []),
        { account: `Bank · ${bankName(bankId)}`, debit: 0, credit: value + fee },
      ];
    }
    return [
      { account: `Bank · ${toBankId ? bankName(toBankId) : 'to account'}`, debit: value, credit: 0 },
      ...(fee > 0 ? [{ account: 'Bank charges', debit: fee, credit: 0 }] : []),
      { account: `Bank · ${bankId ? bankName(bankId) : 'from account'}`, debit: 0, credit: value + fee },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, value, fee, offset, bankId, toBankId]);

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    setType(preset.type);
    setOffset(preset.offset);
    if (!description) setDescription(preset.description);
  };

  const invalid = !bankId || !value || value <= 0
    || (type === 'transfer' ? !toBankId || toBankId === bankId : !offset)
    || (type === 'deposit' && fee >= value)
    || (editing && reason.trim().length < 3);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const payload: Record<string, unknown> = {
      date,
      entry_type: type,
      bank_detail_id: Number(bankId),
      to_bank_detail_id: type === 'transfer' ? Number(toBankId) : null,
      offset_account_code: type === 'transfer' ? null : offset,
      amount: value,
      bank_charges: fee,
      description: description || null,
      override_day_end: override,
    };
    try {
      if (entry) {
        await api.put(`/v1/bank-entries/${entry.id}`, { ...payload, reason });
        onSaved(`Bank entry ${entry.invoice_no} corrected.`);
      } else {
        await api.post('/v1/bank-entries', payload);
        onSaved('Bank entry posted.');
      }
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal
      title={editing ? `Correct bank entry ${entry?.invoice_no}` : 'New bank entry'}
      description={editing
        ? 'The original posting is reversed and the corrected figures are posted. The change is kept in the entry history.'
        : 'Record money going into or out of a bank account, or a transfer between your bank accounts.'}
      icon={Landmark}
      onClose={onClose}
      width="max-w-2xl"
    >
      <form onSubmit={submit} className="space-y-5 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <div className="grid gap-3 sm:grid-cols-3">
          {KINDS.map((kind) => {
            const Icon = kind.icon;
            const active = type === kind.type;
            return (
              <button
                key={kind.type}
                type="button"
                onClick={() => setType(kind.type)}
                className={`rounded-2xl border p-3 text-left transition ${active ? KIND_ACTIVE[kind.tone] : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}
              >
                <span className="flex items-center gap-2 text-sm font-bold"><Icon className="h-4 w-4" />{kind.label}</span>
                <span className="mt-1 block text-xs opacity-80">{kind.help}</span>
              </button>
            );
          })}
        </div>

        {!editing && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">Quick fill:</span>
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset)}
                className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <OperationField label="Date" required>
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} required />
          </OperationField>
          <OperationField label={type === 'transfer' ? 'From bank account' : 'Bank account'} required>
            <BankAccountSelect value={bankId} onChange={setBankId} banks={options.bank_accounts} />
          </OperationField>

          {type === 'transfer' ? (
            <OperationField label="To bank account" required className="sm:col-span-2">
              <BankAccountSelect value={toBankId} onChange={setToBankId} banks={options.bank_accounts} exclude={bankId} placeholder="Select destination account" />
            </OperationField>
          ) : (
            <OperationField
              label={type === 'deposit' ? 'Received from (ledger account)' : 'Paid for (ledger account)'}
              required
              className="sm:col-span-2"
              help={type === 'deposit'
                ? 'Where the money came from, e.g. 1001 Cash when you bank cash, or an income account for interest.'
                : 'What the money was used for, e.g. 1001 Cash when you withdraw cash, or an expense account.'}
            >
              <SearchSelect
                value={offset}
                onChange={setOffset}
                options={accounts}
                placeholder="Select account"
                searchPlaceholder="Search by code or name..."
                className={inputClass}
              />
            </OperationField>
          )}

          <OperationField label="Amount (Rs)" required>
            <input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className={inputClass} required />
          </OperationField>
          <OperationField label="Bank charges (Rs)" help="Fee the bank deducted for this transaction, if any.">
            <input type="number" min="0" step="0.01" value={charges} onChange={(event) => setCharges(event.target.value)} className={inputClass} />
          </OperationField>

          <OperationField label="Description / reference" className="sm:col-span-2">
            <textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} className={inputClass} placeholder="e.g. Deposit slip no. 12345" />
          </OperationField>

          {editing && (
            <OperationField label="Reason for correction" required className="sm:col-span-2">
              <textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} placeholder="Why is this entry being changed?" />
            </OperationField>
          )}
        </div>

        {type === 'deposit' && fee >= value && value > 0 && (
          <OperationNotice type="warning">Bank charges must be less than the deposit amount.</OperationNotice>
        )}

        {preview.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Ledger posting</div>
            <table className="mt-2 w-full text-sm">
              <thead className="text-xs text-slate-400">
                <tr><th className="py-1 text-left font-medium">Account</th><th className="py-1 text-right font-medium">Debit</th><th className="py-1 text-right font-medium">Credit</th></tr>
              </thead>
              <tbody>
                {preview.map((line, index) => (
                  <tr key={index} className="border-t border-slate-200/70">
                    <td className="py-1.5 text-slate-700">{line.account}</td>
                    <td className="py-1.5 text-right tabular-nums">{line.debit ? financeMoney(line.debit) : ''}</td>
                    <td className="py-1.5 text-right tabular-nums">{line.credit ? financeMoney(line.credit) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {isSuperAdmin && (
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} />
            Allow posting into a day that is already closed (Super Admin override)
          </label>
        )}

        <OperationActions
          saving={saving}
          submitLabel={editing ? 'Save correction' : 'Post entry'}
          onCancel={onClose}
          disabled={invalid}
        />
      </form>
    </OperationModal>
  );
}
