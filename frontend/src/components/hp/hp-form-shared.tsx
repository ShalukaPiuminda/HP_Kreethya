'use client';

import { useState } from 'react';
import { Banknote, CreditCard, Landmark, ScrollText, type LucideIcon } from 'lucide-react';
import { type HpAgreement, type HpSchema, type HpSchemeTerms, schemeFlag } from '@/lib/hp';
import { useAuth } from '@/lib/auth-context';

// Installments fall on the same day of the month as the agreement date
// (e.g. Oct 28 -> Nov 28, Dec 28...). The backend clamps 29-31 to short months.
export const dueDayFromDate = (date: string): string => String(Number(date.slice(8, 10)) || 1);

/** Whether interest is charged on the document charge: set by the scheme; only the Custom scheme can change it per agreement. */
export function useInterestOnDocumentCharge(schema: HpSchema | undefined, saved?: boolean) {
  const enabled = useAuth().featureEnabled('hp_interest_on_document_charge');
  const [chosen, setChosen] = useState<boolean | null>(saved ?? null);
  const on = enabled && ((schema?.is_custom ? chosen : null) ?? schemeFlag(schema?.InterestOnDocumentCharge, false));
  return {
    enabled: enabled && Boolean(schema),
    on,
    /** Sent with the calculation and the agreement; null lets the server decide. */
    payload: enabled ? on : null,
    set: setChosen,
    /** Follow the (new) scheme's default again. */
    reset: () => setChosen(null),
  };
}

/** A Custom-scheme agreement keeps its own terms; start the editor from those. */
export function termsFromAgreement(agreement: HpAgreement, base: HpSchemeTerms): HpSchemeTerms {
  return {
    ...base,
    NoOfInstallment: String(agreement.no_of_instalment ?? base.NoOfInstallment),
    InstallmentRate: String(Number(agreement.instalment_rate ?? base.InstallmentRate)),
    DownpaymentPrecentage: String(Number(agreement.down_payment_rate ?? base.DownpaymentPrecentage)),
    DocumentChargeType: agreement.document_charge_type === 'fixed' ? 'fixed' : 'percentage',
    DocumentCharagePrecentage: agreement.document_charge_type === 'fixed' ? base.DocumentCharagePrecentage : String(Number(agreement.document_charge_rate ?? 0)),
    DocumentChargeAmount: agreement.document_charge_type === 'fixed' ? String(Number(agreement.document_charge_rate ?? 0)) : base.DocumentChargeAmount,
    IncludeDocumentCharge: agreement.document_charge_in_capital ?? base.IncludeDocumentCharge,
    CollectFirstInstallment: Number(agreement.first_installment_collected || 0) > 0 || base.CollectFirstInstallment,
    PanaltyCharage: String(Number(agreement.penalty_rate ?? base.PanaltyCharage)),
    GracePeriodDays: String(agreement.grace_period_days ?? base.GracePeriodDays),
  };
}

export function paymentMethodIcon(method: string): LucideIcon {
  if (method === 'card') return CreditCard;
  if (method === 'bank_transfer') return Landmark;
  if (method === 'cheque') return ScrollText;
  return Banknote;
}
