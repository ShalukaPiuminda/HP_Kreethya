'use client';

import { AlertTriangle, Banknote, CalendarClock, FileText, Percent, SlidersHorizontal, Timer } from 'lucide-react';
import { Field, IconSlot, iconInputClass } from '@/components/invoice-form-ui';
import type { HpSchemeTerms } from '@/lib/hp';
import { useAuth } from '@/lib/auth-context';

/**
 * Editable terms for the built-in Custom scheme. Starts with the scheme's saved
 * defaults; changes apply to this agreement only.
 */
export function CustomSchemeTerms({
  terms,
  onChange,
  error,
  interestOnDocumentCharge,
  className = '',
  compact = false,
}: {
  terms: HpSchemeTerms;
  onChange: (terms: HpSchemeTerms) => void;
  error?: string | null;
  /** While on, the document charge is always in the installments. */
  interestOnDocumentCharge: InterestOnDocumentChargeChoice;
  className?: string;
  /** No heading and all terms on one row when there is room (form pages). */
  compact?: boolean;
}) {
  const monthly = useAuth().featureEnabled('hp_monthly_interest');
  const documentChargeLocked = interestOnDocumentCharge.on;
  const set = <K extends keyof HpSchemeTerms>(key: K, value: HpSchemeTerms[K]) => onChange({ ...terms, [key]: value });
  const numberInput = (key: keyof HpSchemeTerms, props: { min?: string; max?: string; step?: string } = {}) => (
    <input
      type="number"
      inputMode="decimal"
      min={props.min ?? '0'}
      max={props.max}
      step={props.step ?? '0.01'}
      value={String(terms[key])}
      onChange={(event) => set(key, event.target.value as never)}
      className={`${iconInputClass} tabular-nums`}
    />
  );

  return (
    <div className={`border border-indigo-200 bg-indigo-50/40 ${compact ? 'shrink-0 rounded-xl p-2.5' : 'rounded-2xl p-4'} ${className}`}>
      {!compact && <div className="mb-3 flex items-start gap-2">
        <SlidersHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Custom terms for this agreement</p>
          <p className="text-xs text-slate-500">Loaded from the Custom scheme defaults. Changes apply to this agreement only; the summary updates as you type.</p>
        </div>
      </div>}

      <div className={`grid ${compact ? 'grid-cols-2 gap-2 @xl/main:grid-cols-4 @3xl/main:grid-cols-7' : 'gap-4 sm:grid-cols-2 xl:grid-cols-4'}`}>
        <Field label="Installments" required>
          <IconSlot icon={CalendarClock}>{numberInput('NoOfInstallment', { min: '1', max: '120', step: '1' })}</IconSlot>
        </Field>
        <Field label={monthly ? 'Monthly interest rate %' : 'Interest rate %'} required>
          <IconSlot icon={Percent}>{numberInput('InstallmentRate', { max: '100' })}</IconSlot>
        </Field>
        <Field label="Penalty %">
          <IconSlot icon={AlertTriangle}>{numberInput('PanaltyCharage', { max: '100' })}</IconSlot>
        </Field>
        <Field label="Grace period (days)">
          <IconSlot icon={Timer}>{numberInput('GracePeriodDays', { step: '1' })}</IconSlot>
        </Field>

        <Field label="Down payment %">
          <IconSlot icon={Banknote}>
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={terms.DownpaymentPrecentage}
              disabled={!terms.DownpaymentRequired}
              onChange={(event) => set('DownpaymentPrecentage', event.target.value)}
              className={`${iconInputClass} tabular-nums`}
            />
          </IconSlot>
        </Field>
        <Field label="Document charge type">
          <div className="grid h-[var(--field-h,2.75rem)] grid-cols-2 rounded-xl border border-slate-300 bg-white p-1 text-xs font-semibold">
            {(['percentage', 'fixed'] as const).map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={terms.DocumentChargeType === type}
                onClick={() => set('DocumentChargeType', type)}
                className={`rounded-lg transition ${terms.DocumentChargeType === type ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                {compact ? (type === 'percentage' ? '%' : 'LKR') : type === 'percentage' ? 'Percentage' : 'Fixed amount'}
              </button>
            ))}
          </div>
        </Field>
        <Field label={terms.DocumentChargeType === 'fixed' ? 'Document charge (LKR)' : 'Document charge %'}>
          <IconSlot icon={FileText}>
            {terms.DocumentChargeType === 'fixed'
              ? numberInput('DocumentChargeAmount')
              : numberInput('DocumentCharagePrecentage', { max: '100' })}
          </IconSlot>
        </Field>
      </div>

      <div className={`grid gap-2 ${compact ? `mt-2 @xl/main:grid-cols-2 ${interestOnDocumentCharge.enabled ? '@3xl/main:grid-cols-4' : '@3xl/main:grid-cols-3'}` : `mt-4 ${interestOnDocumentCharge.enabled ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}`}>
        <TermSwitch compact={compact} label="Down payment required" checked={terms.DownpaymentRequired} onChange={(value) => set('DownpaymentRequired', value)} />
        <TermSwitch compact={compact} label="Document charge in installments" hint={documentChargeLocked ? 'Always on with interest on document charge' : 'Off: collected upfront'} disabled={documentChargeLocked} checked={documentChargeLocked || terms.IncludeDocumentCharge} onChange={(value) => set('IncludeDocumentCharge', value)} />
        <InterestOnDocumentChargeSwitch choice={interestOnDocumentCharge} compact={compact} />
        <TermSwitch compact={compact} label="Collect 1st installment at sale" checked={terms.CollectFirstInstallment} onChange={(value) => set('CollectFirstInstallment', value)} />
      </div>

      {error && <p className="mt-3 text-xs font-semibold text-rose-600">{error}</p>}
    </div>
  );
}

export type InterestOnDocumentChargeChoice = { enabled: boolean; on: boolean; set: (on: boolean) => void };

/** Hidden while the developer feature is off. */
function InterestOnDocumentChargeSwitch({ choice, compact }: { choice: InterestOnDocumentChargeChoice; compact: boolean }) {
  if (!choice.enabled) return null;
  return (
    <TermSwitch
      compact={compact}
      label="Interest on document charge"
      hint={choice.on ? 'Interest on balance after down payment + document charge' : 'Interest on balance after down payment only'}
      checked={choice.on}
      onChange={choice.set}
    />
  );
}

function TermSwitch({ label, hint, checked, disabled = false, compact = false, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; compact?: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      title={compact ? hint : undefined}
      className={`flex items-center justify-between rounded-xl border border-slate-200 bg-white text-left disabled:cursor-not-allowed disabled:opacity-60 ${compact ? 'gap-2 px-2 py-1.5' : 'gap-3 px-3 py-2.5'}`}
    >
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-slate-800">{label}</span>
        {hint && !compact && <span className="block text-[11px] text-slate-500">{hint}</span>}
      </span>
      <span className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${checked ? 'bg-indigo-600' : 'bg-slate-300'}`}>
        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );
}
