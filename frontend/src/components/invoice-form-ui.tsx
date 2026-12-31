'use client';

import { CheckCircle2, Info, LoaderCircle, Percent, Plus, ShoppingCart, Tag, type LucideIcon } from 'lucide-react';
import { HintTooltip } from '@/components/hint-tooltip';

/**
 * Building blocks shared by the invoice-style entry forms (sales invoices, purchases, hire purchase agreements).
 * Sizes are for popups; a form page (see form-page.tsx) sets the --field-* variables to make them compact.
 */

export const fieldClass =
  'h-[var(--field-h,2.75rem)] w-full rounded-xl border border-slate-300 bg-white px-[var(--field-px,0.875rem)] text-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';
export const iconInputClass = `${fieldClass} pl-[var(--field-icon-pl,2.5rem)]`;
/** Column template shared by the item header row and each item line on wide screens: # · item · batch · qty · price · discount · net · remove. */
export const lineGridClass =
  'xl:grid-cols-[2.25rem_minmax(0,2.4fr)_minmax(0,1.2fr)_6.5rem_minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)_2.75rem] xl:gap-3';

export type DiscountType = 'amount' | 'percent';

export function FormSection({
  icon: Icon,
  title,
  subtitle,
  action,
  bodyClassName = 'p-5',
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-100 px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm ring-1 ring-inset ring-slate-200">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900">{title}</h3>
            {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
        </div>
        {action}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** Card grouping the fields of a form page. */
export function FormPanel({ label, className = 'shrink-0 p-[var(--panel-p)]', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {children}
    </section>
  );
}

/** Small title of a FormPanel, on its own line or at the left of a toolbar. */
export function FormPanelTitle({ icon: Icon, className = '', children }: { icon: LucideIcon; className?: string; children: React.ReactNode }) {
  return (
    <h2 className={`flex shrink-0 items-center gap-2 text-sm font-bold text-slate-900 ${className}`}>
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
        <Icon className="h-4 w-4" />
      </span>
      {children}
    </h2>
  );
}

/**
 * One group of related fields in a FormPanel: its title at the left of a vertical line, the fields at the right.
 * Groups that follow each other are separated by a horizontal line.
 */
export function FormGroup({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-2 border-slate-200 [&:not(:first-child)]:mt-[var(--row-gap)] [&:not(:first-child)]:border-t [&:not(:first-child)]:pt-[var(--row-gap)] @2xl/main:flex-row @2xl/main:gap-3">
      <h2 className="flex shrink-0 items-center gap-2 border-slate-200 text-[13px] font-bold leading-4 text-slate-900 @2xl/main:w-32 @2xl/main:border-r @2xl/main:pr-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
          <Icon className="h-4 w-4" />
        </span>
        {title}
      </h2>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Field({
  label,
  required = false,
  hint,
  className = '',
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-[var(--field-gap,0.375rem)] flex items-baseline justify-between gap-2 text-xs font-semibold text-slate-700">
        <span className="truncate">
          {label}
          {required && <span className="text-rose-500"> *</span>}
        </span>
        {hint && <span className="shrink-0 font-medium text-emerald-600">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

/** Field label shown above each control on small screens; the column header row replaces it on wide screens. */
export function LineField({
  label,
  required = false,
  className = '',
  labelClassName = 'xl:sr-only',
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  /** When the label is hidden because a column header row is shown instead. */
  labelClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className={`mb-[var(--field-gap,0.375rem)] block truncate text-xs font-semibold text-slate-600 ${labelClassName}`}>
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </span>
      {children}
    </label>
  );
}

/** Column header row for item lines, shown on wide screens only. */
export function LineHeader({ columns, gridClassName = `px-4 py-2.5 xl:grid ${lineGridClass}` }: { columns: string[]; gridClassName?: string }) {
  return (
    <div className={`hidden border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${gridClassName}`}>
      <span className="text-center">#</span>
      {columns.map((column, index) => (
        <span key={column} className={index === columns.length - 1 ? 'text-right' : undefined}>{column}</span>
      ))}
      <span className="sr-only">Remove</span>
    </div>
  );
}

/**
 * Item line on a form page. The template follows the width of the form column, not the screen: one row
 * (# · item · batch · qty · price · discount · net · remove) when it fits, else stacked with labels.
 */
export const pageLineGridClass =
  '@3xl/main:grid-cols-[1.25rem_minmax(0,2fr)_minmax(0,1.2fr)_3.5rem_minmax(6.5rem,0.8fr)_minmax(8rem,0.9fr)_minmax(7.5rem,0.8fr)_2.25rem] @3xl/main:gap-1.5';
export const pageLineLabelClass = '@3xl/main:sr-only';

/** Top of the Items panel on a form page: title, scan box, what the last scan did, and Add Item. */
export function ItemsToolbar({ scan, scanNotice, onAdd }: {
  scan: React.ReactNode;
  scanNotice: { type: 'success' | 'error'; message: string } | null;
  /** Left out when lines cannot be added by hand. */
  onAdd?: () => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 px-[var(--panel-p)] py-2">
      <FormPanelTitle icon={ShoppingCart}>Items</FormPanelTitle>
      {scan}
      <div
        role="status"
        aria-live="polite"
        title={scanNotice?.message}
        className={`min-w-0 truncate text-xs font-semibold @max-2xl/main:order-last @max-2xl/main:basis-full @2xl/main:flex-1 ${scanNotice ? '' : '@max-2xl/main:hidden'} ${scanNotice?.type === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}
      >
        {scanNotice?.message}
      </div>
      {onAdd && (
        <button type="button" onClick={onAdd} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700">
          <Plus className="h-4 w-4" /> Add Item
        </button>
      )}
    </div>
  );
}

/** Small icon button beside a picker, to add what is missing from it. */
export function QuickAddButton({ icon: Icon, onClick, title }: { icon: LucideIcon; onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex h-[var(--field-h,2.75rem)] shrink-0 items-center rounded-xl border border-indigo-200 bg-indigo-50 px-2 text-indigo-700 transition hover:bg-indigo-100"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

export function LineNumber({ value }: { value: number }) {
  return (
    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-50 text-xs font-bold text-indigo-700">{value}</span>
  );
}

/** Places a leading icon inside the wrapped input or select trigger (which needs `pl-10`). */
export function IconSlot({ icon: Icon, className = '', children }: { icon: LucideIcon; className?: string; children: React.ReactNode }) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Icon className="pointer-events-none absolute left-[var(--field-px,0.875rem)] top-[calc(var(--field-h,2.75rem)/2)] z-10 h-4 w-4 -translate-y-1/2 text-slate-400" />
      {children}
    </div>
  );
}

export function MoneyInput({
  icon,
  value,
  max,
  required = false,
  onChange,
}: {
  icon: LucideIcon;
  value: string;
  max?: number;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <IconSlot icon={icon}>
      <input
        type="number"
        min="0"
        max={max}
        step="0.01"
        value={value}
        required={required}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange(event.target.value)}
        className={`${iconInputClass} text-right tabular-nums`}
      />
    </IconSlot>
  );
}

export function DiscountInput({
  type,
  value,
  onTypeChange,
  onValueChange,
  hint,
  warn = false,
}: {
  type: DiscountType;
  value: string;
  onTypeChange: (value: DiscountType) => void;
  onValueChange: (value: string) => void;
  /** Tooltip shown on hover / focus, e.g. the discount range allowed. */
  hint?: React.ReactNode;
  /** Red border when the entered discount is outside the allowed range. */
  warn?: boolean;
}) {
  return (
    <HintTooltip content={hint}>
    <div className={`flex h-[var(--field-h,2.75rem)] min-w-0 overflow-hidden rounded-xl border bg-white transition focus-within:ring-2 ${warn ? 'border-rose-400 focus-within:border-rose-400 focus-within:ring-rose-100' : 'border-slate-300 focus-within:border-indigo-400 focus-within:ring-indigo-100'}`}>
      <select
        value={type}
        onChange={(event) => onTypeChange(event.target.value as DiscountType)}
        aria-label="Discount type"
        className="w-[var(--field-unit-w,4.5rem)] shrink-0 border-r border-slate-200 bg-slate-50 px-[var(--field-unit-px,0.625rem)] text-xs font-semibold text-slate-600 outline-none"
      >
        <option value="amount">LKR</option>
        <option value="percent">%</option>
      </select>
      <input
        type="number"
        min="0"
        max={type === 'percent' ? 100 : undefined}
        step="0.01"
        value={value}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onValueChange(event.target.value)}
        aria-label="Discount value"
        className="min-w-0 flex-1 bg-transparent px-[var(--field-px,0.75rem)] text-right text-sm tabular-nums outline-none"
      />
      <span className="items-center pr-3 text-slate-400 [display:var(--field-adornment,flex)]">
        {type === 'percent' ? <Percent className="h-3.5 w-3.5" /> : <Tag className="h-3.5 w-3.5" />}
      </span>
    </div>
    </HintTooltip>
  );
}

/** Tooltip text for a line's allowed discount (see discountRange in lib/wholesale). */
export function DiscountRangeHint({
  range,
  format,
}: {
  range: { minPrice: number | null; maxAmount: number | null; maxPercent: number | null; currentAmount: number; exceeded: boolean };
  format: (value: number) => string;
}) {
  if (range.maxAmount === null || range.minPrice === null) {
    return (
      <div>
        <p className="font-semibold">Discount range</p>
        <p className="text-slate-300">No minimum price is set for this item, so there is no discount limit.</p>
      </div>
    );
  }

  return (
    <div>
      <p className="font-semibold">Discount range for this line</p>
      <p>
        {format(0)} – {format(range.maxAmount)}
        <span className="text-slate-300"> (0 – {range.maxPercent}%)</span>
      </p>
      <p className="text-slate-300">Minimum unit price {format(range.minPrice)}</p>
      {range.exceeded && (
        <p className="mt-1 font-semibold text-rose-300">
          The {format(range.currentAmount)} discount is over the limit.
        </p>
      )}
    </div>
  );
}

export function Badge({
  icon: Icon,
  tone = 'slate',
  children,
}: {
  icon: LucideIcon;
  tone?: 'slate' | 'emerald' | 'rose' | 'indigo';
  children: React.ReactNode;
}) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600 ring-slate-200',
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    rose: 'bg-rose-50 text-rose-700 ring-rose-200',
    indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  };

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${tones[tone]}`}>
      <Icon className="h-3.5 w-3.5" />
      {children}
    </span>
  );
}

export function SummaryCard({
  icon: Icon,
  title,
  meta,
  page = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  meta?: string;
  /** On a form page: tighter, beside the form, scrolling inside itself when taller than the page. */
  page?: boolean;
  children: React.ReactNode;
}) {
  return (
    <aside className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${page ? 'flex min-h-0 flex-col overflow-hidden [&_.gap-4]:gap-2 [&_.gap-4]:text-[13px]' : 'overflow-hidden xl:sticky xl:top-28'}`}>
      <div className={`flex items-center gap-2.5 ${page ? 'shrink-0 bg-indigo-700 px-4 py-2.5 text-white' : 'border-b border-slate-200 bg-slate-100 px-5 py-3.5'}`}>
        <Icon className={`h-4 w-4 ${page ? '' : 'text-slate-700'}`} />
        <h3 className={`text-sm font-bold ${page ? '' : 'text-slate-900'}`}>{title}</h3>
        {meta && <span className={`ml-auto text-xs ${page ? 'text-white/80' : 'text-slate-500'}`}>{meta}</span>}
      </div>
      {page ? <div className="min-h-0 overflow-y-auto">{children}</div> : children}
    </aside>
  );
}

export function SummaryRow({ label, value, tone }: { label: string; value: string; tone?: 'rose' | 'emerald' }) {
  const valueClass = tone === 'rose' ? 'text-rose-600' : tone === 'emerald' ? 'text-emerald-700' : 'text-slate-900';

  return (
    <div className="flex items-center justify-between gap-4 px-1 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className={`font-semibold tabular-nums ${valueClass}`}>{value}</span>
    </div>
  );
}

export function SummaryHighlight({ label, value }: { label: string; value: string }) {
  return (
    <div className="summary-highlight flex items-center justify-between gap-3 rounded-xl bg-indigo-600 px-4 py-3 text-white">
      <span className="text-sm font-semibold">{label}</span>
      <span className="text-xl font-bold tabular-nums">{value}</span>
    </div>
  );
}

/** Pinned footer of an entry form: shows why posting is blocked (or that it is ready) next to the actions. */
export function StickyFormFooter({
  blockReason,
  readyText,
  saving,
  savingLabel,
  submitLabel,
  submitIcon: SubmitIcon,
  onCancel,
  page = false,
}: {
  blockReason: string | null;
  readyText: string;
  saving: boolean;
  savingLabel: string;
  submitLabel: string;
  submitIcon: LucideIcon;
  onCancel: () => void;
  /** On a form page: a card of its own under the summary (FormPageBody `actions`) instead of pinned to the popup. */
  page?: boolean;
}) {
  return (
    <div className={`flex flex-col ${page ? 'shrink-0 gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 p-3 shadow-sm [&_button]:h-10 [&_button]:whitespace-nowrap [&_button]:py-0' : 'sticky bottom-0 z-40 -mx-6 -mb-6 gap-3 sm:flex-row sm:items-center sm:justify-between border-t border-slate-200 bg-white/95 px-6 py-4 backdrop-blur'}`}>
      <div className="flex min-w-0 items-center gap-2 text-xs">
        {blockReason ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
            <Info className="h-4 w-4 shrink-0" />
            {blockReason}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {readyText}
          </span>
        )}
      </div>
      <div className={`flex shrink-0 justify-end ${page ? 'gap-2 [&>button:last-child]:flex-1 [&>button:last-child]:justify-center' : 'gap-3'}`}>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className={`rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 ${page ? 'bg-white' : ''}`}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || Boolean(blockReason)}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
        >
          {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <SubmitIcon className="h-4 w-4" />}
          {saving ? savingLabel : submitLabel}
        </button>
      </div>
    </div>
  );
}

