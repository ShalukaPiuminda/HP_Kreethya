'use client';

import { Building2, CalendarDays, CreditCard, Landmark } from 'lucide-react';
import { OperationField } from '@/components/operation-ui';
import type { ChequeBank, ChequeEntryValue } from '@/lib/payment-options';
import { SearchSelect } from '@/components/search-select';

interface ChequeEntryFieldsProps {
  banks: ChequeBank[];
  value: ChequeEntryValue;
  onChange: (value: ChequeEntryValue) => void;
  dateLabel?: string;
  /**
   * Supplier cheques are written from our own bank account: hide the account number
   * and fill it from the selected bank instead.
   */
  ownAccount?: boolean;
  /** Tighter, all fields on one row when there is room (form pages). */
  compact?: boolean;
}

const baseInputClass = 'w-full rounded-xl border border-amber-200 bg-white px-3 outline-none transition focus:border-amber-400 focus:ring-4 focus:ring-amber-100';

export function ChequeEntryFields({
  banks,
  value,
  onChange,
  dateLabel = 'Due Date',
  ownAccount = false,
  compact = false,
}: ChequeEntryFieldsProps) {
  const branches = banks.find((bank) => String(bank.id) === value.bank_id)?.branches ?? [];

  const inputClass = `${baseInputClass} ${compact ? 'h-[var(--field-h,2.75rem)] text-sm' : 'py-2.5'}`;
  const iconClass = `pointer-events-none absolute left-3 z-10 h-4 w-4 text-amber-600 ${compact ? 'top-1/2 -translate-y-1/2' : 'top-3'}`;
  const layout = compact
    ? `gap-2 rounded-xl p-2 @md/main:grid-cols-2 ${ownAccount ? '@3xl/main:grid-cols-4' : '@3xl/main:grid-cols-5'}`
    : `gap-4 rounded-2xl p-4 md:grid-cols-2 ${ownAccount ? 'xl:grid-cols-4' : 'xl:grid-cols-5'}`;

  return (
    <div className={`grid border border-amber-200 bg-amber-50/70 ${layout}`}>
      <OperationField label="Cheque Bank" required>
        <div className="relative">
          <Landmark className={iconClass} />
          <SearchSelect
            value={value.bank_id}
            onChange={(bankId) => onChange({
              ...value,
              bank_id: bankId,
              bank_branch_id: '',
              account_no: ownAccount
                ? banks.find((bank) => String(bank.id) === bankId)?.account_no ?? ''
                : value.account_no,
            })}
            options={banks.map((bank) => ({
              value: String(bank.id),
              label: bank.bank_name,
              description: ownAccount ? bank.account_no : undefined,
            }))}
            placeholder="Select bank"
            searchPlaceholder="Search banks..."
            className={`${inputClass} pl-9`}
            required
          />
        </div>
      </OperationField>
      <OperationField label="Bank Branch" required>
        <div className="relative">
          <Building2 className={iconClass} />
          <SearchSelect
            value={value.bank_branch_id}
            onChange={(branchId) => onChange({ ...value, bank_branch_id: branchId })}
            options={branches.map((branch) => ({ value: String(branch.id), label: branch.branch_name, description: branch.branch_code }))}
            placeholder="Select branch"
            searchPlaceholder="Search by branch name or code..."
            className={`${inputClass} pl-9`}
            disabled={!value.bank_id}
            required
          />
        </div>
      </OperationField>
      <OperationField label="Cheque Number" required>
        <div className="relative">
          <CreditCard className={iconClass} />
          <input
            value={value.cheque_no}
            onChange={(event) => onChange({ ...value, cheque_no: event.target.value })}
            className={`${inputClass} pl-9`}
            required
          />
        </div>
      </OperationField>
      {!ownAccount && (
        <OperationField label="Cheque Account Number" required>
          <input
            value={value.account_no}
            onChange={(event) => onChange({ ...value, account_no: event.target.value })}
            className={inputClass}
            required
          />
        </OperationField>
      )}
      <OperationField label={dateLabel} required>
        <div className="relative">
          <CalendarDays className={iconClass} />
          <input
            type="date"
            value={value.date}
            onChange={(event) => onChange({ ...value, date: event.target.value })}
            className={`${inputClass} pl-9`}
            required
          />
        </div>
      </OperationField>
    </div>
  );
}
