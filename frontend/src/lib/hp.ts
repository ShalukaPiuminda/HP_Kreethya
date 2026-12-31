import type { StockItem, Store } from './inventory';
import type { ChequeBank } from './payment-options';
import type { SerialWarranty } from './warranty';
import { dateInputValue } from './purchases';

export interface HpCustomer {
  id: number;
  Code: string;
  name: string;
  NIC: string | null;
  phone?: string | null;
  address?: string | null;
  latitude?: string | null;
  longitude?: string | null;
  location_note?: string | null;
  route?: { id: number; name: string; area?: { id: number; name: string } | null } | null;
  advance_balance: string | number;
}

export interface HpGuarantor {
  id: number;
  Code: string;
  name: string;
  NIC: string;
  phone?: string | null;
}

export interface HpDocumentChargeRange {
  id?: number;
  schema_id?: number;
  from_amount: number | string;
  to_amount: number | string;
  charge_type: 'percentage' | 'fixed';
  charge_value: number | string;
}

export interface HpSchema {
  id: number;
  SchemaType: string;
  DownpaymentPrecentage: string | number;
  InstallmentRate: string | number;
  NoOfInstallment: number;
  DocumentChargeType?: 'percentage' | 'fixed' | 'range';
  DocumentCharagePrecentage: string | number;
  DocumentChargeAmount?: string | number;
  document_charge_ranges?: HpDocumentChargeRange[];
  PanaltyCharage: string | number;
  GracePeriodDays: number;
  /** ON: document charge is financed. OFF: collected upfront with the down payment. */
  IncludeDocumentCharge?: boolean | number;
  DownpaymentRequired?: boolean | number;
  /** ON: the 1st installment is collected when the HP sale is posted. */
  CollectFirstInstallment?: boolean | number;
  /** ON: the document charge joins the balance before interest is calculated (only a Custom agreement can change it). */
  InterestOnDocumentCharge?: boolean | number;
  /** The built-in Custom scheme: its values are defaults the HP form can change per agreement. */
  is_custom?: boolean | number;
}

/** Scheme flags arrive as booleans (or 0/1); a missing flag keeps the default. */
export function schemeFlag(value: boolean | number | undefined, fallback: boolean) {
  return value === undefined || value === null ? fallback : Boolean(Number(value));
}

/** Name shown for a scheme: the built-in Custom scheme is always "Custom". */
export function schemeLabel(schema: Pick<HpSchema, 'SchemaType' | 'is_custom'>) {
  return schema.is_custom ? 'Custom' : schema.SchemaType;
}

/** Scheme dropdown options: the built-in Custom scheme first and highlighted. */
export function schemeOptions(
  schemas: HpSchema[],
  { editable = true, describe = (schema: HpSchema) => `${schema.NoOfInstallment} months` }: { editable?: boolean; describe?: (schema: HpSchema) => string | undefined } = {}
) {
  return [...schemas]
    .sort((a, b) => Number(Boolean(b.is_custom)) - Number(Boolean(a.is_custom)))
    .map((schema) => ({
      value: schema.SchemaType,
      label: schemeLabel(schema),
      description: schema.is_custom
        ? (editable ? 'Enter your own terms for this agreement' : 'Uses the Custom scheme defaults')
        : describe(schema),
      highlight: Boolean(schema.is_custom),
      tag: schema.is_custom ? (editable ? 'Editable' : 'Built-in') : undefined,
    }));
}

/** The agreement's own terms when the Custom scheme is used (sent as `scheme`). */
export interface HpSchemeTerms {
  NoOfInstallment: string;
  InstallmentRate: string;
  DownpaymentRequired: boolean;
  DownpaymentPrecentage: string;
  DocumentChargeType: 'percentage' | 'fixed';
  DocumentCharagePrecentage: string;
  DocumentChargeAmount: string;
  IncludeDocumentCharge: boolean;
  CollectFirstInstallment: boolean;
  PanaltyCharage: string;
  GracePeriodDays: string;
}

/** Load a scheme's saved values as the starting terms (ranges start as 0%). */
export function schemeTermsFrom(schema: HpSchema): HpSchemeTerms {
  const isRange = schema.DocumentChargeType === 'range';
  return {
    NoOfInstallment: String(schema.NoOfInstallment ?? 1),
    InstallmentRate: String(Number(schema.InstallmentRate ?? 0)),
    DownpaymentRequired: schemeFlag(schema.DownpaymentRequired, true),
    DownpaymentPrecentage: String(Number(schema.DownpaymentPrecentage ?? 0)),
    DocumentChargeType: schema.DocumentChargeType === 'fixed' ? 'fixed' : 'percentage',
    DocumentCharagePrecentage: isRange ? '0' : String(Number(schema.DocumentCharagePrecentage ?? 0)),
    DocumentChargeAmount: String(Number(schema.DocumentChargeAmount ?? 0)),
    IncludeDocumentCharge: schemeFlag(schema.IncludeDocumentCharge, true),
    CollectFirstInstallment: schemeFlag(schema.CollectFirstInstallment, false),
    PanaltyCharage: String(Number(schema.PanaltyCharage ?? 0)),
    GracePeriodDays: String(schema.GracePeriodDays ?? 5),
  };
}

/** Terms as the API expects them (numbers, not input strings). */
export function schemeTermsPayload(terms: HpSchemeTerms) {
  return {
    NoOfInstallment: Math.max(1, Math.floor(Number(terms.NoOfInstallment || 1))),
    InstallmentRate: Number(terms.InstallmentRate || 0),
    DownpaymentRequired: terms.DownpaymentRequired,
    DownpaymentPrecentage: Number(terms.DownpaymentPrecentage || 0),
    DocumentChargeType: terms.DocumentChargeType,
    DocumentCharagePrecentage: Number(terms.DocumentCharagePrecentage || 0),
    DocumentChargeAmount: Number(terms.DocumentChargeAmount || 0),
    IncludeDocumentCharge: terms.IncludeDocumentCharge,
    CollectFirstInstallment: terms.CollectFirstInstallment,
    PanaltyCharage: Number(terms.PanaltyCharage || 0),
    GracePeriodDays: Math.max(0, Math.floor(Number(terms.GracePeriodDays || 0))),
  };
}

/** A problem with the entered terms, or null when they can be sent. */
export function schemeTermsError(terms: HpSchemeTerms): string | null {
  const installments = Number(terms.NoOfInstallment);
  if (!Number.isInteger(installments) || installments < 1 || installments > 120) return 'Number of installments must be a whole number from 1 to 120.';
  for (const [label, value] of [
    ['Interest rate', terms.InstallmentRate],
    ['Down payment %', terms.DownpaymentPrecentage],
    ['Document charge %', terms.DocumentCharagePrecentage],
    ['Penalty %', terms.PanaltyCharage],
  ] as const) {
    const number = Number(value || 0);
    if (!Number.isFinite(number) || number < 0 || number > 100) return `${label} must be between 0 and 100.`;
  }
  if (Number(terms.DocumentChargeAmount || 0) < 0) return 'Document charge cannot be negative.';
  const grace = Number(terms.GracePeriodDays || 0);
  if (!Number.isInteger(grace) || grace < 0) return 'Grace period must be 0 or more whole days.';
  return null;
}

export interface HpBankAccount {
  id: number;
  bank_name: string;
  account_no: string;
}

export interface HpOptions {
  customers: HpCustomer[];
  guarantors: HpGuarantor[];
  schemas: HpSchema[];
  stores: Store[];
  items: StockItem[];
  bank_accounts: HpBankAccount[];
  cheque_banks: ChequeBank[];
}

export interface HpPayment {
  id: number;
  payment_no: string;
  collection_no?: string | null;
  payment_date: string;
  principal_amount: string | number;
  penalty_amount: string | number;
  discount_amount: string | number;
  total_amount: string | number;
  payment_method: string;
  bank_detail_id?: number | null;
  note?: string | null;
  /** posted | returned (bounced cheque, or an admin-reversed field collection) | cancelled (receipt correction) */
  status?: string | null;
  source?: 'collection' | 'agreement' | null;
  return_reason?: string | null;
  cancel_reason?: string | null;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  replaced_by_receipt?: string | null;
  replaces_receipt?: string | null;
  UID?: string | null;
  /** Set only when this payment was posted by a field collector's visit (null = taken at the office). */
  submission?: {
    id: number;
    reference_number: string;
    visit?: {
      customer_latitude: string | number | null;
      customer_longitude: string | number | null;
      actual_latitude: string | number | null;
      actual_longitude: string | number | null;
      distance_from_customer: string | number | null;
      arrived_at: string | null;
    } | null;
  } | null;
}

/** Whether an installment receipt can be edited / cancelled right now. */
export interface HpReceiptCorrectionCheck {
  receipt_no: string;
  can_edit: boolean;
  can_cancel: boolean;
  blockers: string[];
  day_closed: boolean;
  can_override_closed_day: boolean;
}

/** Compact description of a receipt (used by edit preview and the activity log). */
export interface HpReceiptSnapshot {
  payment_date: string;
  payment_method: string;
  amount: number;
  principal: number;
  penalty: number;
  discount: number;
  note?: string | null;
  lines: string;
}

/** Hire Purchase page with the agreement's "Collect down payment balance" form already open. */
export const collectDownPaymentPath = (agreementId: number) =>
  `/dashboard/hire-purchase?collect_down_payment=${agreementId}`;

/** Receipt number a payment row belongs to (collection number, legacy rows use the payment number). */
export const paymentReceiptNo = (payment: Pick<HpPayment, 'collection_no' | 'payment_no'>) =>
  payment.collection_no || payment.payment_no;

export interface HpInstallment {
  id: number;
  invoice_no: string;
  agreement_no: string;
  instalment_no: number;
  instalment_date: string;
  instalment_amount: string | number;
  base_amount: string | number;
  amount_pay: string | number;
  balance_amount: string | number;
  penalty_amount: string | number;
  discount?: string | number;
  status: string;
  is_waived: boolean;
  payments: HpPayment[];
  days_overdue?: number;
  estimated_penalty?: number;
  sum?: Pick<HpAgreement, 'id' | 'invoice_no' | 'agreement_no' | 'customer_name' | 'status'> & {
    customer_nic?: string | null;
    customer_phone?: string | null;
    schema_type?: string;
  } /* Only sent when a single installment is opened for collection. */
    & Partial<Pick<HpAgreement, 'down_payment_outstanding' | 'instalment_amount' | 'due_amount' | 'is_opening'>>;
}

export interface HpInstallmentSplit {
  capital: number;
  interest: number;
}

/**
 * Capital / interest part of each scheduled installment, by installment id. Interest is flat, so
 * every installment carries it in the agreement's own ratio (total interest / HP amount), the same
 * rule as the backend's agreementFinancials(). Rounding is cumulative so the interest adds up to
 * the agreement total. Null when the interest is unknown (opening agreements without scheme terms).
 */
export function installmentSplits(
  agreement: Pick<HpAgreement, 'instalment_amount' | 'due_amount' | 'is_opening'> & {
    instalments: Pick<HpInstallment, 'id' | 'instalment_no' | 'base_amount'>[];
  },
): Map<number, HpInstallmentSplit> | null {
  const interestTotal = Number(agreement.instalment_amount || 0);
  const hpAmount = Number(agreement.due_amount || 0);
  if (hpAmount <= 0 || (agreement.is_opening && interestTotal <= 0)) return null;

  const ratio = Math.min(1, Math.max(0, interestTotal / hpAmount));
  const splits = new Map<number, HpInstallmentSplit>();
  let scheduled = 0;
  let allocatedCents = 0;
  for (const row of [...agreement.instalments].sort((a, b) => a.instalment_no - b.instalment_no)) {
    const amount = Number(row.base_amount || 0);
    scheduled += amount;
    const cumulativeCents = Math.round(scheduled * ratio * 100);
    const interestCents = cumulativeCents - allocatedCents;
    allocatedCents = cumulativeCents;
    splits.set(row.id, {
      capital: (Math.round(amount * 100) - interestCents) / 100,
      interest: interestCents / 100,
    });
  }
  return splits;
}

/** Schedule row sent with an installment opened for collection; penalty is as of the payment date. */
export type HpCollectionRow = Pick<HpInstallment, 'id' | 'instalment_no' | 'instalment_date' | 'base_amount' | 'amount_pay' | 'balance_amount' | 'status' | 'estimated_penalty'>;

export interface HpInstallmentCollection {
  instalment: HpInstallment;
  previous_penalty?: number;
  schedule: HpCollectionRow[];
}

/**
 * Preview of how a collection is applied, following the backend's applyInstallmentPayment():
 * previous penalty first, then per installment its penalty, its balance and the discount.
 * What an installment receives is split into interest and capital in that installment's own ratio.
 */
export function allocateInstallmentPayment({ rows, splits, amount, discount, waivePenalty, previousPenalty }: {
  /** Unpaid installments from the one being collected onward. */
  rows: HpCollectionRow[];
  splits: Map<number, HpInstallmentSplit> | null;
  amount: number;
  discount: number;
  waivePenalty: boolean;
  previousPenalty: number;
}) {
  const cents = (value: string | number | null | undefined) => Math.round(Number(value || 0) * 100);
  let left = Math.max(0, cents(amount));
  let discountLeft = Math.max(0, cents(discount));
  const previous = waivePenalty ? 0 : Math.min(left, cents(previousPenalty));
  left -= previous;
  const totals = { penalty: previous, principal: 0, interest: 0, capital: 0 };
  const lines = [];

  for (const row of [...rows].sort((a, b) => a.instalment_no - b.instalment_no)) {
    if (left <= 0 && discountLeft <= 0) break;
    const balance = cents(row.balance_amount);
    const penalty = waivePenalty ? 0 : Math.min(left, cents(row.estimated_penalty));
    left -= penalty;
    const principal = Math.min(left, balance);
    left -= principal;
    const discounted = Math.min(discountLeft, balance - principal);
    discountLeft -= discounted;

    // Cumulative, so part payments add up to exactly the installment's interest.
    const base = cents(row.base_amount);
    const paid = cents(row.amount_pay);
    const ratio = base > 0 ? cents(splits?.get(row.id)?.interest) / base : 0;
    const interest = Math.round((paid + principal) * ratio) - Math.round(paid * ratio);
    totals.penalty += penalty;
    totals.principal += principal;
    totals.interest += interest;
    totals.capital += principal - interest;
    lines.push({
      id: row.id,
      instalmentNo: row.instalment_no,
      penalty: penalty / 100,
      principal: principal / 100,
      interest: interest / 100,
      capital: (principal - interest) / 100,
      discount: discounted / 100,
      balanceAfter: (balance - principal - discounted) / 100,
    });
  }

  return {
    lines,
    previousPenalty: previous / 100,
    /** Money or discount the agreement has no balance left for; the backend rejects it. */
    unapplied: (left + discountLeft) / 100,
    totals: {
      penalty: totals.penalty / 100,
      principal: totals.principal / 100,
      interest: totals.interest / 100,
      capital: totals.capital / 100,
    },
  };
}

export interface HpInstallmentSummary {
  count: number;
  balance_total: number;
  overdue_count: number;
  overdue_amount: number;
  overdue_agreements: number;
}

/** One row of the collections worklist grouped by agreement. */
export interface HpCollectionAgreement {
  id: number;
  invoice_no: string;
  agreement_no: string;
  customer_name: string;
  customer_nic?: string | null;
  customer_phone?: string | null;
  schema_type: string;
  status: string;
  collector_id: number | null;
  collector_name: string | null;
  instalment_count: number;
  paid_count: number;
  outstanding_total: number;
  arrears_amount: number;
  arrears_count: number;
  next_instalment_id: number | null;
  next_instalment_no: number | null;
  next_due_date: string | null;
  next_due_amount: number;
  days_overdue: number;
  estimated_penalty: number;
  payable_now: number;
}

export interface HpCollectionSummary {
  count: number;
  outstanding_total: number;
  arrears_amount: number;
  arrears_agreements: number;
}

export interface HpStatementTotals {
  instalment_count: number;
  paid_count: number;
  schedule_amount: number;
  paid_principal: number;
  discount: number;
  penalty_paid: number;
  outstanding: number;
  arrears_amount: number;
  arrears_count: number;
  estimated_penalty: number;
  /** Opening HP: penalty still owed from the previous system (included in payable_now). */
  previous_penalty?: number;
  payable_now: number;
  next_instalment_id: number | null;
  next_due_date: string | null;
  next_due_amount: number;
}

export interface HpAgreementStatement {
  agreement: HpAgreement & { schema?: Pick<HpSchema, 'SchemaType' | 'PanaltyCharage' | 'GracePeriodDays'> | null };
  totals: HpStatementTotals;
}

export interface HpDetail {
  id: number;
  item_code: string;
  item_description: string;
  batch_no?: string | null;
  qty: number;
  returned_qty: number;
  unit_price: string | number;
  price_type?: 'retail' | 'wholesale';
  discount: string | number;
  discount_type?: 'amount' | 'percent';
  discount_value?: string | number;
  net_value: string | number;
  serial_numbers?: string[] | null;
  /** Seized (repossessed) unit this line sold. */
  seizure_detail_id?: number | null;
}

export interface HpHistory {
  id: number;
  event: string;
  from_status?: string | null;
  to_status: string;
  description?: string | null;
  event_date: string;
  UID: string;
}

export interface HpConversion {
  id: number;
  conversion_no: string;
  conversion_date: string;
  amount: string | number;
  discount: string | number;
  conversion_note?: string | null;
}

export interface HpReturn {
  id: number;
  hpreturn_code: string;
  return_date: string;
  reason: string;
  outstanding_written_off: string | number;
  refund_amount: string | number;
}

export interface HpAgreement {
  id: number;
  /** Branch of the agreement (shown when several branches are listed). */
  BC?: string;
  /** Set when the agreement was opened from another branch: view only. */
  read_only_other_branch?: boolean;
  warranties?: SerialWarranty[];
  invoice_no: string;
  agreement_no: string;
  reference_no?: string | null;
  /** Typed on the HP form; printed on the agreement and the invoice. */
  agreement_note?: string | null;
  opening_reference_no?: string | null;
  opening_note?: string | null;
  /** Penalty owed from the previous system when the opening HP was created, and what is still unpaid. */
  opening_penalty?: string | number;
  opening_penalty_balance?: string | number;
  invoice_date: string;
  customer_code: string;
  customer_name: string;
  customer_nic: string;
  customer_phone?: string | null;
  customer_address?: string | null;
  guarantor_1_code?: string | null;
  guarantor_2_code?: string | null;
  schema_type: string;
  store_id: number;
  store?: Store | null;
  /** The agreement's own terms, kept so scheme edits do not change it. */
  document_charge_type?: 'percentage' | 'fixed' | 'range' | null;
  document_charge_rate?: string | number | null;
  document_charge_in_capital?: boolean;
  interest_on_document_charge?: boolean;
  down_payment_rate?: string | number | null;
  instalment_rate?: string | number | null;
  instalment_due_date?: number | null;
  first_installment_collected?: string | number | null;
  penalty_rate?: string | number | null;
  grace_period_days?: number | null;
  document_charge: string | number;
  down_payment: string | number;
  advance_applied: string | number;
  /** Down payment receipts: sale-time ({posting}-DP) and later collections (-DP2, ...). */
  down_payments?: {
    id: number;
    receipt_no: string;
    payment_date: string;
    amount: string | number;
    payment_method: string;
    bank_detail_id: number | null;
    status: string;
  }[];
  down_payment_outstanding: string | number;
  transport: string | number;
  instalment_amount: string | number;
  no_of_instalment: number;
  instalment: string | number;
  due_amount: string | number;
  gross_amount: string | number;
  discount: string | number;
  discount_type?: 'amount' | 'percent';
  discount_value?: string | number;
  net_amount: string | number;
  contract_amount: string | number;
  paid_amount: string | number;
  outstanding_amount: string | number;
  returned_amount: string | number;
  status: string;
  collector_id?: number | null;
  collector?: { id: number; name: string } | null;
  is_cash_converted: boolean;
  is_opening: boolean;
  edit_count?: number;
  last_edited_at?: string | null;
  last_edited_by?: string | null;
  /** Reschedule links: the agreement this one replaced, and the one that replaced it. */
  rescheduled_from_invoice_no?: string | null;
  rescheduled_to_invoice_no?: string | null;
  rescheduled_from?: HpAgreementLink | null;
  rescheduled_to?: HpAgreementLink | null;
  seizures?: HpSeizureSummary[];
  details: HpDetail[];
  instalments: HpInstallment[];
  histories: HpHistory[];
  conversions: HpConversion[];
  returns: HpReturn[];
}

export interface HpAgreementLink {
  id: number;
  invoice_no: string;
  agreement_no: string;
  status: string;
}

/** Seizing order as shown on the agreement (full type in lib/hp-seizures). */
export interface HpSeizureSummary {
  id: number;
  seizure_no: string;
  status: 'ordered' | 'collected' | 'cancelled';
  order_date: string;
  collected_date?: string | null;
}

export interface HpSummary {
  active_agreements: number;
  completed_agreements: number;
  converted_agreements: number;
  returned_agreements: number;
  seized_agreements?: number;
  rescheduled_agreements?: number;
  total_outstanding: number;
  total_collected: number;
  overdue_installments: number;
  due_today: number;
}

export interface HpCalculation {
  principal: number;
  down_payment: number;
  /** Amount interest is charged on: the principal, plus the document charge when that option is on. */
  interest_base: number;
  interest_amount: number;
  interest_on_document_charge: boolean;
  document_charge: number;
  upfront_document_charge: number;
  document_charge_in_capital: boolean;
  down_payment_required: boolean;
  collect_first_installment: boolean;
  transport: number;
  rounding_adjustment: number;
  gross_hp_amount: number;
  contract_amount: number;
  installment_monthly: number;
  no_of_installments: number;
  recommended_down_payment: number;
  penalty_rate: number;
  grace_period_days: number;
}

export type OpeningScheduleRow = {
  instalment_no: string;
  instalment_date: string;
  base_amount: string;
  amount_pay: string;
  balance_amount: string;
};

/** Agreement date + N months on the agreement day, clamped to short months (matches the backend schedule). */
export function addMonthsOnDay(date: string, months: number): string {
  const [year, month, day] = date.slice(0, 10).split('-').map(Number);
  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const daysInMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInMonth);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

const cents = (value: number) => Math.round(value * 100);
const fromCents = (value: number) => String(value / 100);

/** Installments due on or before the opening date. */
export function openingOverdueCount(agreementDate: string, openingDate: string, installmentCount: number): number {
  let count = 0;
  for (let number = 1; number <= installmentCount; number++) {
    if (addMonthsOnDay(agreementDate, number) <= openingDate) count = number;
  }
  return count;
}

/**
 * Builds an opening HP schedule from the scheme calculation:
 * installments 1..paidCount are fully paid; the other installments due by the opening date
 * keep `arrears` unpaid (the rest of their amount is paid oldest first); later installments are unpaid.
 */
export function generateOpeningSchedule(
  calc: Pick<HpCalculation, 'gross_hp_amount' | 'installment_monthly' | 'no_of_installments'>,
  inputs: { agreementDate: string; openingDate: string; paidCount: number; arrears: number }
): OpeningScheduleRow[] {
  const count = Math.max(1, calc.no_of_installments);
  const paidCount = Math.min(Math.max(0, Math.floor(inputs.paidCount)), count);
  const overdueCount = Math.max(paidCount, openingOverdueCount(inputs.agreementDate, inputs.openingDate, count));
  let remaining = cents(calc.gross_hp_amount);
  const monthly = cents(calc.installment_monthly);

  const amounts = Array.from({ length: count }, (_, index) => {
    const amount = index === count - 1 ? remaining : Math.min(monthly, remaining);
    remaining -= amount;
    return amount;
  });

  const overdueTotal = amounts.slice(paidCount, overdueCount).reduce((sum, amount) => sum + amount, 0);
  let paidPool = Math.max(0, overdueTotal - Math.min(cents(Math.max(0, inputs.arrears)), overdueTotal));

  return amounts.map((amount, index) => {
    let paid = 0;
    if (index < paidCount) {
      paid = amount;
    } else if (index < overdueCount) {
      paid = Math.min(amount, paidPool);
      paidPool -= paid;
    }
    return {
      instalment_no: String(index + 1),
      instalment_date: addMonthsOnDay(inputs.agreementDate, index + 1),
      base_amount: fromCents(amount),
      amount_pay: fromCents(paid),
      balance_amount: fromCents(amount - paid),
    };
  });
}

/** Total due (not yet paid) on installments after paidCount that fall due by the opening date. */
export function openingMaxArrears(
  calc: Pick<HpCalculation, 'gross_hp_amount' | 'installment_monthly' | 'no_of_installments'>,
  inputs: { agreementDate: string; openingDate: string; paidCount: number }
): number {
  return generateOpeningSchedule(calc, { ...inputs, arrears: Number.MAX_SAFE_INTEGER })
    .slice(0, openingOverdueCount(inputs.agreementDate, inputs.openingDate, calc.no_of_installments))
    .reduce((sum, row) => sum + Number(row.balance_amount), 0);
}

export const today = () => dateInputValue();

/** Printable receipt for one installment collection (collection number, or payment number for older rows). */
export const installmentReceiptPath = (receiptNo: string) =>
  `/dashboard/installments/receipt/${encodeURIComponent(receiptNo)}`;

export function openInstallmentReceipt(receiptNo: string) {
  window.open(installmentReceiptPath(receiptNo), '_blank');
}

export function money(value: string | number | null | undefined) {
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    minimumFractionDigits: 2,
  }).format(Number(value || 0));
}

export function shortDate(value: string | null | undefined) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium' }).format(
    new Date(`${value.slice(0, 10)}T00:00:00`)
  );
}
