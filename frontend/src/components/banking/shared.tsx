'use client';

import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, type LucideIcon } from 'lucide-react';
import { SearchSelect } from '@/components/search-select';
import type { BankDirection } from '@/lib/banking';
import type { FinanceBank } from '@/lib/finance';
import { financeMoney } from '@/lib/finance';

export const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

export const ghostButton =
  'inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-600 shadow-sm transition hover:border-indigo-200 hover:text-indigo-700 disabled:opacity-50';

export const primaryButton =
  'inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300';

const DIRECTION_STYLE: Record<BankDirection, { label: string; icon: LucideIcon; classes: string }> = {
  in: { label: 'Money in', icon: ArrowDownToLine, classes: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  out: { label: 'Money out', icon: ArrowUpFromLine, classes: 'bg-amber-50 text-amber-700 ring-amber-200' },
  transfer: { label: 'Transfer', icon: ArrowLeftRight, classes: 'bg-sky-50 text-sky-700 ring-sky-200' },
};

export function DirectionBadge({ direction }: { direction: BankDirection }) {
  const style = DIRECTION_STYLE[direction];
  const Icon = style.icon;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${style.classes}`}>
      <Icon className="h-3.5 w-3.5" />
      {style.label}
    </span>
  );
}

/** Amount cell: blank for zero so in/out columns read like a bank statement. */
export function MoneyCell({ value, tone }: { value: number; tone?: 'in' | 'out' }) {
  if (!value) return <span className="text-slate-300">—</span>;
  const color = tone === 'in' ? 'text-emerald-700' : tone === 'out' ? 'text-amber-700' : 'text-slate-900';
  return <span className={`font-semibold tabular-nums ${color}`}>{financeMoney(value)}</span>;
}

export function BalanceCell({ value }: { value: number }) {
  return (
    <span className={`font-semibold tabular-nums ${value < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
      {financeMoney(value)}
    </span>
  );
}

export function BankAccountSelect({
  value,
  onChange,
  banks,
  placeholder = 'Select bank account',
  exclude,
  allowAll = false,
}: {
  value: string;
  onChange: (value: string) => void;
  banks: FinanceBank[];
  placeholder?: string;
  exclude?: string;
  allowAll?: boolean;
}) {
  return (
    <SearchSelect
      value={value}
      onChange={onChange}
      options={banks
        .filter((bank) => String(bank.id) !== exclude)
        .map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))}
      emptyOption={allowAll ? 'All bank accounts' : undefined}
      placeholder={placeholder}
      searchPlaceholder="Search bank accounts..."
      className={inputClass}
    />
  );
}

export function TabButton({
  active,
  label,
  icon: Icon,
  onClick,
}: {
  active: boolean;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
        active ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
      }`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
        <Icon className="h-6 w-6" />
      </span>
      <p className="font-semibold text-slate-700">{title}</p>
      {children && <div className="max-w-md text-sm text-slate-500">{children}</div>}
    </div>
  );
}
