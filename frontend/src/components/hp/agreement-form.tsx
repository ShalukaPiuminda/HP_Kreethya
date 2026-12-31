'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Barcode,
  Boxes,
  Calculator,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  CreditCard,
  FileText,
  Hash,
  Landmark,
  Layers,
  MapPin,
  Package,
  PencilLine,
  Plus,
  ScrollText,
  Tag,
  ShoppingCart,
  StickyNote,
  Trash2,
  Truck,
  UserCheck,
  UserCog,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import { OperationActions, OperationField, OperationModal, OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { customerDetail, customerKeywords } from '@/lib/customer-search';
import { parseSerialNumbers, type StockItem } from '@/lib/inventory';
import { findItemByScan } from '@/lib/barcode';
import { ScanInput } from '@/components/scan-input';
import {
  type HpAgreement,
  type HpCalculation,
  type HpOptions,
  type HpSchemeTerms,
  money,
  schemeFlag,
  schemeOptions,
  schemeTermsError,
  schemeTermsFrom,
  schemeTermsPayload,
  today,
} from '@/lib/hp';
import { CustomSchemeTerms } from '@/components/hp/custom-scheme-terms';
import { useAuth } from '@/lib/auth-context';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { RecordEditPanel } from '@/components/record-edit-panel';
import { type RecordEditCheck } from '@/lib/record-edit';
import { NicInput } from '@/components/nic-input';
import { MobileInput } from '@/components/mobile-input';
import { CustomerAreaRouteFields } from '@/components/customer-area-route-fields';
import { SearchSelect } from '@/components/search-select';
import { StockQtyInput } from '@/components/stock-qty-input';
import { WarrantyLineBadge } from '@/components/warranty-line-badge';
import { nicConfirmMessage, nicError, normalizeNic } from '@/lib/nic';
import {
  Badge,
  DiscountInput,
  DiscountRangeHint,
  Field,
  fieldClass,
  IconSlot,
  iconInputClass,
  LineField,
  LineHeader,
  LineNumber,
  MoneyInput,
  pageLineGridClass,
  pageLineLabelClass,
  QuickAddButton,
  StickyFormFooter,
  SummaryCard,
  SummaryHighlight,
  SummaryRow,
  FormPanel,
  FormGroup,
  FormPanelTitle,
} from '@/components/invoice-form-ui';
import { confirmFromText, useConfirm } from '@/components/confirm-dialog';
import { PriceTypeToggle } from '@/components/price-type-toggle';
import {
  hasSeizedStock,
  lineSeizedUnit,
  lineSeizureNos,
  seizedOption,
  seizedUnitLabel,
  storeSeizedUnits,
} from '@/lib/hp-seizures';
import { SeizedUnitDetails } from '@/components/hp/seized-unit-details';
import { SeizedLineBadge } from '@/components/hp/seized-line-badge';
import { batchPrice, discountRange, maximumUnitPrice, standardPrice, tierIssue, type PriceType } from '@/lib/wholesale';
import { FormPage, useLeaveGuard, FormPageBody, formPageFormClass } from '@/components/form-page';
import {
  dueDayFromDate,
  paymentMethodIcon,
  termsFromAgreement,
  useInterestOnDocumentCharge,
} from '@/components/hp/hp-form-shared';

type LineForm = {
  item_code: string;
  qty: string;
  price_type: PriceType;
  unit_price: string;
  discount: string;
  discount_type: 'amount' | 'percent';
  batch_no: string;
  serial_numbers: string;
  /** Repossessed unit sold on this line (plain items pick it; batch / serial units are found automatically). */
  seizure_detail_id: string;
};

/**
 * Price a line sells at when no price is typed: a seized unit's resale price, else the item price.
 * (Batch items always use the batch price, which for a seized batch is its resale price.)
 */
function defaultLinePrice(item: StockItem, line: LineForm, storeId: number): number {
  const unit = item.is_batch
    ? undefined
    : lineSeizedUnit(item, storeId, line.batch_no, parseSerialNumbers(line.serial_numbers), line.seizure_detail_id);
  return unit ? unit.resale_price : standardPrice(item, line.price_type);
}

type DownPaymentMode = 'full' | 'partial' | 'none';

const DOWN_PAYMENT_MODES: { value: DownPaymentMode; label: string }[] = [
  { value: 'full', label: 'Paid in full' },
  { value: 'partial', label: 'Part paid' },
  { value: 'none', label: 'Not paid' },
];

type AgreementFormValues = {
  invoice_date: string;
  reference_no: string;
  /** Printed on the agreement and the invoice. */
  agreement_note: string;
  customer_code: string;
  guarantor_1_code: string;
  guarantor_2_code: string;
  /** Exception-assigns this one agreement to a specific HP-Recovering collector, independent of route/area coverage. Blank = resolved normally via route. */
  collector_id: string;
  schema_type: string;
  store_id: string;
  down_payment: string;
  down_payment_mode: DownPaymentMode;
  down_payment_received: string;
  advance_amount: string;
  first_installment_amount: string;
  down_payment_method: string;
  bank_detail_id: string;
  transport: string;
  discount: string;
  discount_type: 'amount' | 'percent';
  instalment_due_date: string;
  cheque_bank_id: string;
  cheque_bank_branch_id: string;
  cheque_no: string;
  cheque_account: string;
  cheque_due_date: string;
};

type PersonQuickAddTarget = 'customer' | 'guarantor';

type PersonQuickAddForm = {
  name: string;
  NIC: string;
  phone: string;
  address: string;
  /** Customers only. */
  area_id: string;
  route_id: string;
};

const emptyForm = (): AgreementFormValues => ({
  invoice_date: today(),
  reference_no: '',
  agreement_note: '',
  customer_code: '',
  guarantor_1_code: '',
  guarantor_2_code: '',
  collector_id: '',
  schema_type: '',
  store_id: '',
  down_payment: '0',
  down_payment_mode: 'full',
  down_payment_received: '',
  advance_amount: '0',
  first_installment_amount: '',
  down_payment_method: 'cash',
  bank_detail_id: '',
  transport: '0',
  discount: '0',
  discount_type: 'amount',
  instalment_due_date: dueDayFromDate(today()),
  cheque_bank_id: '',
  cheque_bank_branch_id: '',
  cheque_no: '',
  cheque_account: '',
  cheque_due_date: today(),
});

const emptyLine = (): LineForm => ({
  item_code: '',
  qty: '1',
  price_type: 'retail',
  unit_price: '',
  discount: '0',
  discount_type: 'amount',
  batch_no: '',
  serial_numbers: '',
  seizure_detail_id: '',
});

export type AgreementEdit = { agreement: HpAgreement; check: RecordEditCheck };

/** The agreement as the form shows it, for editing. */
function formFromAgreement(agreement: HpAgreement): AgreementFormValues {
  const downPayment = Number(agreement.down_payment || 0);
  const outstanding = Number(agreement.down_payment_outstanding || 0);
  // The current sale-time receipt ({invoice}-DP or {invoice}-E{n}-DP), for method and bank account.
  const saleReceipt = [...(agreement.down_payments ?? [])]
    .reverse()
    .find((receipt) => receipt.status === 'posted' && /-DP$/.test(receipt.receipt_no));
  return {
    ...emptyForm(),
    ...(saleReceipt ? {
      down_payment_method: saleReceipt.payment_method,
      bank_detail_id: saleReceipt.bank_detail_id ? String(saleReceipt.bank_detail_id) : '',
    } : {}),
    invoice_date: agreement.invoice_date.slice(0, 10),
    reference_no: agreement.reference_no ?? '',
    agreement_note: agreement.agreement_note ?? '',
    customer_code: agreement.customer_code,
    guarantor_1_code: agreement.guarantor_1_code ?? '',
    guarantor_2_code: agreement.guarantor_2_code ?? '',
    collector_id: agreement.collector_id ? String(agreement.collector_id) : '',
    schema_type: agreement.schema_type,
    store_id: String(agreement.store_id),
    down_payment: String(downPayment),
    down_payment_mode: outstanding <= 0 ? 'full' : outstanding >= downPayment ? 'none' : 'partial',
    down_payment_received: outstanding > 0 && outstanding < downPayment ? String(Math.round((downPayment - outstanding) * 100) / 100) : '',
    advance_amount: String(Number(agreement.advance_applied || 0)),
    first_installment_amount: Number(agreement.first_installment_collected || 0) > 0 ? String(Number(agreement.first_installment_collected)) : '',
    transport: String(Number(agreement.transport || 0)),
    discount: String(Number(agreement.discount_value || 0)),
    discount_type: agreement.discount_type ?? 'amount',
    instalment_due_date: String(agreement.instalment_due_date ?? dueDayFromDate(agreement.invoice_date)),
  };
}

function linesFromAgreement(agreement: HpAgreement): LineForm[] {
  return agreement.details.map((detail) => ({
    ...emptyLine(),
    item_code: detail.item_code,
    qty: String(detail.qty),
    price_type: detail.price_type ?? 'retail',
    unit_price: String(Number(detail.unit_price || 0)),
    discount: String(Number(detail.discount_value || 0)),
    discount_type: detail.discount_type ?? 'amount',
    batch_no: detail.batch_no ?? '',
    serial_numbers: (detail.serial_numbers ?? []).join('\n'),
    seizure_detail_id: detail.seizure_detail_id && !detail.batch_no && !(detail.serial_numbers ?? []).length ? String(detail.seizure_detail_id) : '',
  }));
}

const emptyPersonQuickAdd = (): PersonQuickAddForm => ({
  name: '',
  NIC: '',
  phone: '',
  address: '',
  area_id: '',
  route_id: '',
});

type ScanOutcome = { type: 'success' | 'error'; message: string };

/**
 * Applies one scanned item to the draft agreement lines (never posts, never moves stock):
 * adds 1 to a line of the same item/batch whose price and discount were not changed by hand,
 * otherwise starts a line on the first batch that still has stock left in the issue store.
 */
function applyHpScan(lines: LineForm[], item: StockItem, storeId: number): { lines: LineForm[]; outcome: ScanOutcome } {
  const label = `${item.item_code} - ${item.item_description}`;
  const serialHint = item.is_serialized ? ' Select the serial number for the new unit.' : '';

  if (!storeId) {
    return { lines, outcome: { type: 'error', message: 'Select the issue store before scanning items.' } };
  }

  const storeStock = item.stores.find((stock) => stock.store_id === storeId)?.qty_in_hand ?? 0;
  if (storeStock <= 0) {
    return { lines, outcome: { type: 'error', message: `${label} is out of stock in this store.` } };
  }

  const batches = item.batches.filter((batch) => batch.store_id === storeId && batch.qty_in_hand > 0);
  const remaining = (batchNo: string) => {
    const onHand = item.is_batch
      ? batches.find((batch) => batch.batch_no === batchNo)?.qty_in_hand ?? 0
      : storeStock;
    const used = lines
      .filter((line) => line.item_code === item.item_code && (!item.is_batch || line.batch_no === batchNo))
      .reduce((sum, line) => sum + Number(line.qty || 0), 0);

    return onHand - used;
  };

  const mergeIndex = lines.findIndex((line) =>
    line.item_code === item.item_code
    && line.price_type === 'retail'
    && line.unit_price === ''
    && Number(line.discount || 0) <= 0
    && (!item.is_batch || line.batch_no !== '')
    && remaining(line.batch_no) > 0
  );

  if (mergeIndex >= 0) {
    const qty = Number(lines[mergeIndex].qty || 0) + 1;
    return {
      lines: lines.map((line, index) => (index === mergeIndex ? { ...line, qty: String(qty) } : line)),
      outcome: { type: 'success', message: `${label}: quantity is now ${qty}.${serialHint}` },
    };
  }

  const batchNo = item.is_batch
    ? batches.find((batch) => remaining(batch.batch_no) > 0)?.batch_no
    : remaining('') > 0 ? '' : undefined;

  if (batchNo === undefined) {
    return { lines, outcome: { type: 'error', message: `No more stock of ${label} left in this store for this agreement.` } };
  }

  const blankIndex = lines.findIndex((line) => !line.item_code);
  const base = blankIndex >= 0 ? lines[blankIndex] : emptyLine();
  const newLine: LineForm = { ...base, item_code: item.item_code, batch_no: batchNo, price_type: 'retail', unit_price: '', serial_numbers: '', qty: '1' };

  return {
    lines: blankIndex >= 0
      ? lines.map((line, index) => (index === blankIndex ? newLine : line))
      : [...lines, newLine],
    outcome: {
      type: 'success',
      message: `${label} added${item.is_batch ? ` from batch ${batchNo}` : ''}.${serialHint}`,
    },
  };
}

function serialSelections(value: string, qty: string): string[] {
  const count = Math.max(0, Number(qty || 0));
  const selected = parseSerialNumbers(value);

  return Array.from({ length: count }, (_, index) => selected[index] || '');
}

function updateSerialSelection(value: string, qty: string, index: number, serialNo: string): string {
  const selected = serialSelections(value, qty);
  selected[index] = serialNo;

  return selected.filter(Boolean).join('\n');
}

function discountAmount(baseAmount: number, value: string, type: 'amount' | 'percent'): number {
  const discountValue = Number(value || 0);

  if (discountValue <= 0) return 0;
  if (type === 'percent') {
    return Math.min(baseAmount, (baseAmount * discountValue) / 100);
  }

  return Math.min(baseAmount, discountValue);
}

/** Ties the date in the page header to the form below it. */
const FORM_ID = 'hp-agreement-form';

/** New agreement, or an existing one in edit mode, as a full page. */
export function AgreementForm({ options, editing, backHref, onSaved }: { options: HpOptions; editing?: AgreementEdit; backHref: string; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const { featureEnabled } = useAuth();
  // Developer switches: optional guarantors, split down payment, discount hints (wholesale).
  const optionalGuarantors = featureEnabled('optional_guarantors');
  const splitDownPayment = featureEnabled('split_down_payment');
  const discountHints = featureEnabled('wholesale_pricing');
  const allowAboveMax = featureEnabled('sell_above_max_price');
  const [form, setForm] = useState(() => (editing ? formFromAgreement(editing.agreement) : emptyForm()));
  const [lines, setLines] = useState<LineForm[]>(() => (editing ? linesFromAgreement(editing.agreement) : [emptyLine()]));
  const [editReason, setEditReason] = useState('');
  const [editOverride, setEditOverride] = useState(false);
  // Reloaded after a quick add; until then they follow `options`, which is refreshed while the form is open.
  const [reloadedCustomers, setCustomers] = useState<HpOptions['customers'] | null>(null);
  const [reloadedGuarantors, setGuarantors] = useState<HpOptions['guarantors'] | null>(null);
  const customers = reloadedCustomers ?? options.customers;
  const guarantors = reloadedGuarantors ?? options.guarantors;
  const [collectors, setCollectors] = useState<{ id: number; name: string }[]>([]);
  const [quickAddTarget, setQuickAddTarget] = useState<PersonQuickAddTarget | null>(null);
  const [quickAddForm, setQuickAddForm] = useState<PersonQuickAddForm>(emptyPersonQuickAdd);
  const [quickAddSaving, setQuickAddSaving] = useState(false);
  const [calculation, setCalculation] = useState<HpCalculation | null>(null);
  const [calculationError, setCalculationError] = useState<string | null>(null);
  // Custom scheme only: this agreement's own terms, loaded from the scheme's defaults.
  const [schemeTerms, setSchemeTerms] = useState<HpSchemeTerms | null>(() => {
    const schema = editing && options.schemas.find((candidate) => candidate.SchemaType === editing.agreement.schema_type);
    return editing && schema?.is_custom ? termsFromAgreement(editing.agreement, schemeTermsFrom(schema)) : null;
  });
  // Until the user edits it, the 1st installment field follows the monthly installment.
  const [firstInstallmentTouched, setFirstInstallmentTouched] = useState(() => Number(editing?.agreement.first_installment_collected || 0) > 0);
  // Until the user edits it, the agreed down payment follows the scheme's recommended amount.
  const [downPaymentTouched, setDownPaymentTouched] = useState(Boolean(editing));
  // The upfront document charge amount the user confirmed as received. If the
  // amount changes afterwards (scheme, items or down payment), it must be confirmed again.
  const [docChargeConfirmedAmount, setDocChargeConfirmedAmount] = useState<number | null>(null);
  // Same for the 1st installment collected at sale.
  const [firstInstallmentConfirmedAmount, setFirstInstallmentConfirmedAmount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<ScanOutcome | null>(null);
  // Only what the user can type counts as a change, not the amounts worked out from it.
  const snapshot = JSON.stringify([form, lines, schemeTerms, editReason]);
  const [initialSnapshot] = useState(snapshot);
  const leave = useLeaveGuard(snapshot !== initialSnapshot, backHref, saving);
  // Latest committed lines/store for the scan handler, so fast scans build on each other in order.
  const linesRef = useRef(lines);
  const storeRef = useRef(form.store_id);

  useLayoutEffect(() => {
    linesRef.current = lines;
    storeRef.current = form.store_id;
  });

  useEffect(() => {
    let cancelled = false;
    api.getAll<{ id: number; name: string }>('/v1/collectors').then((response) => {
      if (!cancelled) setCollectors(response.data || []);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // New agreements only: pre-select whichever collector most recently had an
  // exception-assigned agreement with this customer, same as the Installments
  // page's picker. Editing an existing agreement keeps its own saved value.
  useEffect(() => {
    if (editing || !form.customer_code) return;
    let cancelled = false;
    api.get<{ collector_id: number | null }>(`/v1/hp/customers/${form.customer_code}/last-collector`).then((response) => {
      if (!cancelled && response.data?.collector_id) {
        setForm((current) => (current.collector_id ? current : { ...current, collector_id: String(response.data!.collector_id) }));
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [editing, form.customer_code]);

  // Keep a newly added or scanned line in view when the item rows scroll.
  const lineListRef = useRef<HTMLDivElement>(null);
  const lineCountRef = useRef(lines.length);
  useEffect(() => {
    if (lines.length > lineCountRef.current) lineListRef.current?.scrollTo({ top: lineListRef.current.scrollHeight });
    lineCountRef.current = lines.length;
  }, [lines.length]);

  function handleScan(code: string) {
    const item = findItemByScan(options.items, code);
    if (!item) {
      setScanNotice({
        type: 'error',
        message: `Unknown barcode "${code}". No item in this branch uses it. If it was just added, reload the page.`,
      });
      return;
    }

    const result = applyHpScan(linesRef.current, item, Number(storeRef.current));
    if (result.lines !== linesRef.current) {
      linesRef.current = result.lines;
      setLines(result.lines);
    }
    setScanNotice(result.outcome);
  }

  const selectedStore = Number(form.store_id);
  const selectedCustomer = customers.find((customer) => customer.Code === form.customer_code);
  const selectedSchema = options.schemas.find((schema) => schema.SchemaType === form.schema_type);
  const interestOnDoc = useInterestOnDocumentCharge(selectedSchema, editing ? Boolean(editing.agreement.interest_on_document_charge) : undefined);
  // The live calculation carries the scheme's current settings from the server;
  // the scheme list is the fallback before a calculation is available.
  const customTerms = selectedSchema?.is_custom ? schemeTerms : null;
  const customTermsError = customTerms ? schemeTermsError(customTerms) : null;
  // Sent with the calculation and the agreement; the server ignores it for other schemes.
  const schemePayload = useMemo(
    () => (customTerms && !customTermsError ? schemeTermsPayload(customTerms) : null),
    [customTerms, customTermsError]
  );
  const schemePayloadKey = schemePayload ? JSON.stringify(schemePayload) : '';
  const dpRequired = calculation?.down_payment_required ?? customTerms?.DownpaymentRequired ?? schemeFlag(selectedSchema?.DownpaymentRequired, true);
  const docInCapital = calculation?.document_charge_in_capital ?? customTerms?.IncludeDocumentCharge ?? schemeFlag(selectedSchema?.IncludeDocumentCharge, true);
  const collectFirst = calculation?.collect_first_installment ?? customTerms?.CollectFirstInstallment ?? schemeFlag(selectedSchema?.CollectFirstInstallment, false);
  const { grossItemsAmount, lineDiscountTotal } = useMemo(() => lines.reduce((totals, line) => {
    const item = options.items.find((candidate) => candidate.item_code === line.item_code);
    const batch = item?.batches.find((candidate) => candidate.batch_no === line.batch_no && candidate.store_id === selectedStore);
    const price = !item ? 0 : item.is_batch ? batchPrice(batch, line.price_type) : Number(line.unit_price || defaultLinePrice(item, line, selectedStore));
    const gross = price * Number(line.qty || 0);
    return {
      grossItemsAmount: totals.grossItemsAmount + gross,
      lineDiscountTotal: totals.lineDiscountTotal + discountAmount(gross, line.discount, line.discount_type),
    };
  }, { grossItemsAmount: 0, lineDiscountTotal: 0 }), [lines, options.items, selectedStore]);
  const netAmount = grossItemsAmount - lineDiscountTotal;
  const headerDiscountAmount = discountAmount(netAmount, form.discount, form.discount_type);
  const itemNetAmount = Math.max(0, netAmount - headerDiscountAmount);
  // Scheme down payment % of the net item value (same formula as the server).
  const downPaymentPercent = Number(customTerms?.DownpaymentPrecentage ?? selectedSchema?.DownpaymentPrecentage ?? 0);
  const recommendedDownPayment = dpRequired ? Math.round(itemNetAmount * downPaymentPercent) / 100 : 0;
  // Until the user edits it, the agreed down payment follows the recommended amount.
  const downPaymentInput = downPaymentTouched ? form.down_payment : String(recommendedDownPayment);
  const downPayment = dpRequired ? Number(downPaymentInput || 0) : 0;
  // How much of the agreed down payment the customer pays today.
  const downPaymentReceived = !dpRequired
    ? 0
    : form.down_payment_mode === 'full'
      ? downPayment
      : form.down_payment_mode === 'none'
        ? 0
        : Math.min(downPayment, Math.max(0, Number(form.down_payment_received || 0)));
  const downPaymentBalance = Math.max(0, Math.round((downPayment - downPaymentReceived) * 100) / 100);
  const advanceAmount = dpRequired ? Number(form.advance_amount || 0) : 0;
  // On an edit, the advance the agreement used is released first, so it is available again.
  const advanceAvailable = Number(selectedCustomer?.advance_balance || 0)
    + (editing && editing.agreement.customer_code === form.customer_code ? Number(editing.agreement.advance_applied || 0) : 0);
  const upfrontDocumentCharge = calculation && !docInCapital ? Number(calculation.upfront_document_charge || 0) : 0;
  const docChargeConfirmed = upfrontDocumentCharge <= 0
    || (docChargeConfirmedAmount !== null && Math.abs(docChargeConfirmedAmount - upfrontDocumentCharge) < 0.005);
  const firstInstallmentInput = firstInstallmentTouched
    ? form.first_installment_amount
    : calculation && collectFirst ? String(calculation.installment_monthly) : '';
  const firstInstallment = collectFirst ? Number(firstInstallmentInput || 0) : 0;
  const firstInstallmentConfirmed = firstInstallment > 0
    && firstInstallmentConfirmedAmount !== null
    && Math.abs(firstInstallmentConfirmedAmount - firstInstallment) < 0.005;
  const tenderAmount = Math.max(
    0,
    downPaymentReceived + upfrontDocumentCharge - advanceAmount
  ) + firstInstallment;
  const showPaymentMethod = dpRequired || tenderAmount > 0;

  useEffect(() => {
    if (!form.schema_type || itemNetAmount <= 0 || downPayment > itemNetAmount || customTermsError) {
      const clearTimer = window.setTimeout(() => { setCalculation(null); setCalculationError(null); }, 0);
      return () => window.clearTimeout(clearTimer);
    }
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.post<HpCalculation>('/v1/hp/calculate', {
          schema_type: form.schema_type,
          net_amount: itemNetAmount,
          down_payment: downPayment,
          transport: Number(form.transport || 0),
          scheme: schemePayloadKey ? JSON.parse(schemePayloadKey) : null,
          interest_on_document_charge: interestOnDoc.payload,
        });
        setCalculation(response.data || null);
        setCalculationError(null);
      } catch (error) {
        // Show why the scheme could not be calculated (e.g. no document charge range for this amount).
        setCalculation(null);
        setCalculationError(getApiErrorMessage(error, 'Could not calculate the installment plan.'));
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [downPayment, form.schema_type, form.transport, itemNetAmount, schemePayloadKey, customTermsError, interestOnDoc.payload]);

  function updateLine(index: number, patch: Partial<LineForm>) {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  }

  const confirm = useConfirm();
  async function savePersonQuickAdd(event: React.FormEvent) {
    event.preventDefault();
    if (!quickAddTarget) return;

    setError(null);

    const nic = normalizeNic(quickAddForm.NIC);
    const invalidNic = nicError(nic);
    if (invalidNic) {
      setError(invalidNic);
      return;
    }
    if (!(await confirm(confirmFromText(nicConfirmMessage(nic), { confirmLabel: 'Yes, save', cancelLabel: 'Check again', tone: 'warning' })))) return;

    setQuickAddSaving(true);

    try {
      const endpoint = quickAddTarget === 'customer' ? '/v1/customers' : '/v1/guarantors';
      const response = await api.post(endpoint, {
        name: quickAddForm.name.trim(),
        NIC: nic,
        phone: quickAddForm.phone.trim() || null,
        address: quickAddForm.address.trim() || null,
        ...(quickAddTarget === 'customer' && {
          area_id: quickAddForm.area_id ? Number(quickAddForm.area_id) : null,
          route_id: quickAddForm.route_id ? Number(quickAddForm.route_id) : null,
        }),
      });
      const created = response.data as { Code?: string } | undefined;

      if (quickAddTarget === 'customer') {
        const list = await api.getAll<(typeof customers)[number]>('/v1/customers');
        setCustomers(list.data || []);
        if (created?.Code) {
          setForm((current) => ({ ...current, customer_code: created.Code || '' }));
        }
      } else {
        const list = await api.getAll<(typeof guarantors)[number]>('/v1/guarantors');
        setGuarantors(list.data || []);
        if (created?.Code) {
          setForm((current) => ({ ...current, guarantor_1_code: created.Code || '' }));
        }
      }

      setQuickAddTarget(null);
      setQuickAddForm(emptyPersonQuickAdd());
    } catch (quickAddError) {
      setError(getApiErrorMessage(quickAddError, `Unable to create ${quickAddTarget}.`));
    } finally {
      setQuickAddSaving(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (editing && !(await confirm(confirmFromText(
      `Save the changes to ${editing.agreement.agreement_no}? The current agreement is reversed (stock, schedule, down payment and books) and posted again with the new details.`,
      { confirmLabel: 'Yes, save changes', cancelLabel: 'Check again', tone: 'warning' }
    )))) return;

    setSaving(true);
    setError(null);
    try {
      const payload = {
        invoice_date: form.invoice_date,
        reference_no: form.reference_no || null,
        customer_code: form.customer_code,
        guarantor_1_code: form.guarantor_1_code || null,
        guarantor_2_code: form.guarantor_2_code || null,
        collector_id: form.collector_id ? Number(form.collector_id) : null,
        schema_type: form.schema_type,
        scheme: schemePayload,
        agreement_note: form.agreement_note.trim() || null,
        interest_on_document_charge: interestOnDoc.payload,
        store_id: Number(form.store_id),
        down_payment: downPayment,
        down_payment_received: downPaymentReceived,
        advance_amount: advanceAmount,
        first_installment_amount: collectFirst ? firstInstallment : null,
        document_charge_confirmed: upfrontDocumentCharge > 0 ? docChargeConfirmed : null,
        down_payment_method: form.down_payment_method,
        bank_detail_id: form.bank_detail_id ? Number(form.bank_detail_id) : null,
        transport: Number(form.transport || 0),
        discount: Number(form.discount || 0),
        discount_type: form.discount_type,
        instalment_due_date: Number(form.instalment_due_date),
        items: lines.map((line) => ({
          item_code: line.item_code,
          qty: Number(line.qty),
          unit_price: line.unit_price ? Number(line.unit_price) : null,
          price_type: line.price_type,
          discount: Number(line.discount || 0),
          discount_type: line.discount_type,
          batch_no: line.batch_no || null,
          serial_numbers: parseSerialNumbers(line.serial_numbers),
          seizure_detail_id: line.seizure_detail_id ? Number(line.seizure_detail_id) : null,
        })),
        cheque: form.down_payment_method === 'cheque' && tenderAmount > 0 ? {
          bank_id: Number(form.cheque_bank_id),
          bank_branch_id: Number(form.cheque_bank_branch_id),
          cheque_no: form.cheque_no,
          account_no: form.cheque_account,
          due_date: form.cheque_due_date,
        } : null,
      };
      const response = editing
        ? await api.put<HpAgreement>(`/v1/hp/${editing.agreement.id}`, {
            ...payload,
            reason: editReason.trim(),
            override_closed_day: editing.check.can_override_closed_day && editOverride,
          })
        : await api.post<HpAgreement>('/v1/hp', payload);
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  const needsBankAccount = showPaymentMethod && ['card', 'bank_transfer'].includes(form.down_payment_method);
  const totalUnits = lines.reduce((sum, line) => sum + Number(line.qty || 0), 0);
  const blockReason = !form.customer_code
    ? 'Select a customer to continue.'
    // Guarantors are optional only with the optional guarantors feature.
    : !optionalGuarantors && !form.guarantor_1_code
      ? 'Select the primary guarantor.'
    : !form.store_id
        ? 'Select the store the stock is issued from.'
        : !form.schema_type
          ? 'Select a hire purchase scheme.'
          : customTermsError
            ? customTermsError
          : lines.some((line) => !line.item_code || Number(line.qty || 0) <= 0)
            ? 'Choose an item and quantity on every line.'
            : dpRequired && downPayment <= 0
              ? 'Enter the down payment. This scheme requires one.'
              : downPayment > itemNetAmount
                ? 'Down payment exceeds the net item value.'
              : dpRequired && form.down_payment_mode === 'partial' && (Number(form.down_payment_received || 0) <= 0 || Number(form.down_payment_received) >= downPayment)
                ? 'Enter the part of the down payment received now (less than the agreed amount).'
                : !calculation
                  ? calculationError || 'Calculating the installment plan...'
                  : !docChargeConfirmed
                    ? 'Confirm the document charge has been received from the customer.'
                  : collectFirst && firstInstallment <= 0
                    ? 'Enter the 1st installment payment collected now.'
                    : collectFirst && firstInstallment > Number(calculation.installment_monthly) + 0.009
                      ? '1st installment payment cannot exceed the monthly installment.'
                    : collectFirst && !firstInstallmentConfirmed
                      ? 'Confirm the 1st installment has been received from the customer.'
                      : needsBankAccount && !form.bank_detail_id
                        ? 'Choose the bank account for card / bank transfer.'
                        : editing && editReason.trim().length < 3
                          ? 'Enter the reason for this edit.'
                          : editing?.check.day_closed && !editOverride
                            ? 'Tick the closed day-end override to save.'
                            : null;

  const actions = (
    <StickyFormFooter
      page
      blockReason={blockReason}
      readyText={`${editing ? 'Ready to save' : 'Ready to post'}${calculation ? ` · ${calculation.no_of_installments} × ${money(calculation.installment_monthly)}` : ''}`}
      saving={saving}
      savingLabel={editing ? 'Saving...' : 'Posting...'}
      submitLabel={editing ? 'Save Changes' : 'Post Agreement'}
      submitIcon={editing ? PencilLine : CheckCircle2}
      onCancel={leave}
    />
  );

  const summary = (
    <SummaryCard page
      icon={Calculator}
      title="Agreement Summary"
      meta={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · ${totalUnits} ${totalUnits === 1 ? 'unit' : 'units'}`}
    >
      <div className="space-y-1.5 px-4 py-3">
        {lineDiscountTotal > 0 && (
          <>
            <SummaryRow label="Items total" value={money(grossItemsAmount)} />
            <SummaryRow label="Line discounts" value={`− ${money(lineDiscountTotal)}`} tone="rose" />
          </>
        )}
        <SummaryRow label="Items after line discounts" value={money(netAmount)} />
        <SummaryRow label="Header discount" value={headerDiscountAmount > 0 ? `− ${money(headerDiscountAmount)}` : money(0)} tone={headerDiscountAmount > 0 ? 'rose' : undefined} />
        <SummaryHighlight label="Net Items" value={money(itemNetAmount)} />
        <SummaryRow label="Down payment" value={dpRequired ? `− ${money(downPayment)}` : 'Not required'} tone={dpRequired && downPayment > 0 ? 'rose' : undefined} />
        {dpRequired && downPayment > 0 && (
          <SummaryRow label="Balance after down payment" value={money(Math.max(0, Math.round((itemNetAmount - downPayment) * 100) / 100))} />
        )}
        {downPaymentBalance > 0 && (
          <>
            <SummaryRow label="Down payment received now" value={money(downPaymentReceived)} />
            <SummaryRow label="Down payment balance (due later)" value={money(downPaymentBalance)} tone="rose" />
          </>
        )}
        {upfrontDocumentCharge > 0 && (
          <SummaryRow label="Document charge (now)" value={money(upfrontDocumentCharge)} />
        )}
        {collectFirst && (
          <SummaryRow label="1st installment (now)" value={money(firstInstallment)} />
        )}
        {advanceAmount > 0 && (
          <SummaryRow label="Advance used" value={`− ${money(advanceAmount)}`} tone="emerald" />
        )}
      </div>
      {calculation ? (
        <>
          <div className="space-y-1.5 border-t border-slate-200 px-4 py-3">
            {calculation.interest_on_document_charge && (
              <>
                <SummaryRow label="Document charge" value={money(calculation.document_charge)} />
                <SummaryRow label="Balance + document charge" value={money(calculation.interest_base)} />
              </>
            )}
            <SummaryRow label="Interest" value={money(calculation.interest_amount)} />
            <SummaryRow
              label={calculation.interest_on_document_charge ? 'Balance + document charge + interest' : 'Balance after down payment + interest'}
              value={money(Math.round((Number(calculation.interest_base || 0) + Number(calculation.interest_amount || 0)) * 100) / 100)}
            />
            {!calculation.interest_on_document_charge && <SummaryRow label={docInCapital ? 'Document charge' : 'Document charge (paid now)'} value={docInCapital ? money(calculation.document_charge) : money(0)} />}
            <SummaryRow label="Transport" value={money(calculation.transport)} />
            {Number(calculation.rounding_adjustment || 0) > 0 && (
              <SummaryRow label="Installment round-up" value={`+ ${money(calculation.rounding_adjustment)}`} tone="rose" />
            )}
            <SummaryRow label="Contract total" value={money(calculation.contract_amount)} />
          </div>
          <div className="sticky bottom-0 flex items-center justify-between border-t border-indigo-200 bg-indigo-50 px-4 py-3">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-800">
              <CalendarClock className="h-4 w-4" />
              Monthly × {calculation.no_of_installments}
            </span>
            <span className="text-lg font-bold tabular-nums text-indigo-950">{money(calculation.installment_monthly)}</span>
          </div>
        </>
      ) : calculationError ? (
        <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          <Calculator className="mt-px h-4 w-4 shrink-0 text-rose-500" />
          {calculationError}
        </div>
      ) : (
        <div className="m-3 mt-0 flex items-start gap-2 rounded-xl bg-indigo-50 px-3 py-3 text-xs text-slate-600">
          <Calculator className="mt-px h-4 w-4 shrink-0 text-indigo-500" />
          Select a scheme and items to see the installment plan.
        </div>
      )}
      {downPayment > itemNetAmount && itemNetAmount > 0 && (
        <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
          Down payment exceeds the net item value.
        </div>
      )}
    </SummaryCard>
  );

  return (
    <>
    <FormPage
      title={editing ? `Edit Agreement ${editing.agreement.agreement_no}` : 'New Hire Purchase Agreement'}
      description={editing
        ? 'Saving reverses the current agreement and posts it again under the same numbers.'
        : 'Stock is dispatched immediately when this contract is posted.'}
      icon={editing ? PencilLine : ScrollText}
      onBack={leave}
      actions={
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          Date
          <IconSlot icon={CalendarDays} className="w-44">
            <input type="date" value={form.invoice_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value, instalment_due_date: dueDayFromDate(event.target.value) })} form={FORM_ID} aria-label="Agreement date" className={`${iconInputClass} font-semibold`} required />
          </IconSlot>
        </label>
      }
    >
      <form id={FORM_ID} onSubmit={submit} className={formPageFormClass}>
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        {editing && (
          <RecordEditPanel
            compact
            check={editing.check}
            reason={editReason}
            onReasonChange={setEditReason}
            override={editOverride}
            onOverrideChange={setEditOverride}
            effect="Stock, warranties, the repayment schedule, the down payment and any advance used are reversed and re-posted. A pending down payment cheque is cancelled: enter its details again if it still applies."
          />
        )}

        <FormPageBody summary={summary} actions={actions}>
        <FormPanel label="Agreement and customer">
          <FormGroup title="Customer" icon={UserRound}>
            <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
            <Field label="Customer" required hint={selectedCustomer ? `Advance ${money(selectedCustomer.advance_balance)}` : undefined} className="col-span-2 @2xl/main:col-span-5">
              <div className="flex gap-1">
                <IconSlot icon={UserRound} className="flex-1">
                  <SearchSelect value={form.customer_code} onChange={(value) => setForm({ ...form, customer_code: value, advance_amount: '0' })} options={customers.map((customer) => ({ value: customer.Code, label: customer.name, description: customerDetail(customer), keywords: customerKeywords(customer) }))} placeholder="Select customer" searchPlaceholder="Search by name or NIC..." className={iconInputClass} required />
                </IconSlot>
                <QuickAddButton icon={UserPlus} onClick={() => { setQuickAddTarget('customer'); setQuickAddForm(emptyPersonQuickAdd()); }} title="Add a new customer" />
              </div>
            </Field>
            <Field label="Primary Guarantor" hint={optionalGuarantors ? 'Optional' : undefined} required={!optionalGuarantors} className="col-span-2 @2xl/main:col-span-4">
              <div className="flex gap-1">
                <IconSlot icon={UserCheck} className="flex-1">
                  <SearchSelect value={form.guarantor_1_code} onChange={(value) => setForm({ ...form, guarantor_1_code: value, guarantor_2_code: !value || form.guarantor_2_code === value ? '' : form.guarantor_2_code })} options={guarantors.map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder={optionalGuarantors ? 'No guarantor' : 'Select primary guarantor'} emptyOption={optionalGuarantors ? 'No guarantor' : undefined} searchPlaceholder="Search by name or NIC..." className={iconInputClass} required={!optionalGuarantors} />
                </IconSlot>
                <QuickAddButton icon={UserPlus} onClick={() => { setQuickAddTarget('guarantor'); setQuickAddForm(emptyPersonQuickAdd()); }} title="Add a new guarantor" />
              </div>
            </Field>
            <Field label="Second Guarantor" className="col-span-2 @2xl/main:col-span-3">
              <IconSlot icon={Users}>
                <SearchSelect value={form.guarantor_2_code} disabled={!form.guarantor_1_code} onChange={(value) => setForm({ ...form, guarantor_2_code: value })} options={guarantors.filter((g) => g.Code !== form.guarantor_1_code).map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} title="Select second guarantor" emptyOption="Not required" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            </div>
            {selectedCustomer?.address && (
              <p className="form-page-extra mt-1 flex min-w-0 items-center gap-1 text-xs leading-4 text-slate-500"><MapPin className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedCustomer.address}</span></p>
            )}
          </FormGroup>
          <FormGroup title="Agreement" icon={ScrollText}>
            <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
            <Field label="Scheme" required className="col-span-2 @md/main:col-span-1 @2xl/main:col-span-4">
              <IconSlot icon={Layers}>
                <SearchSelect value={form.schema_type} onChange={(value) => {
                  const next = options.schemas.find((schema) => schema.SchemaType === value);
                  const nextDpRequired = schemeFlag(next?.DownpaymentRequired, true);
                  // Custom scheme: start from its saved defaults, editable below.
                  setSchemeTerms(next?.is_custom ? schemeTermsFrom(next) : null);
                  interestOnDoc.reset();
                  setCalculation(null);
                  setFirstInstallmentTouched(false);
                  // Load the new scheme's recommended down payment.
                  setDownPaymentTouched(false);
                  setForm({
                    ...form,
                    schema_type: value,
                    first_installment_amount: '',
                    down_payment: nextDpRequired ? form.down_payment : '0',
                    down_payment_mode: nextDpRequired ? form.down_payment_mode : 'full',
                    down_payment_received: nextDpRequired ? form.down_payment_received : '',
                    advance_amount: nextDpRequired ? form.advance_amount : '0',
                  });
                }} options={schemeOptions(options.schemas)} placeholder="Select scheme" searchPlaceholder="Search schemes..." className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Due Day" required className="col-span-2 @md/main:col-span-1 @2xl/main:col-span-2">
              <input type="number" min="1" max="31" title="Follows the agreement date until you change it" value={form.instalment_due_date} onChange={(event) => setForm({ ...form, instalment_due_date: event.target.value })} aria-label="Installment due day" className="h-[var(--field-h)] w-full min-w-0 rounded-xl border border-indigo-200 bg-indigo-50 px-2 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none text-center text-lg font-bold tabular-nums text-indigo-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" required />
            </Field>
            <Field label="Issue Store" required className="col-span-2 @md/main:col-span-1 @2xl/main:col-span-3">
              <IconSlot icon={Warehouse}>
                <SearchSelect value={form.store_id} onChange={(value) => setForm({ ...form, store_id: value })} options={options.stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Collector" hint="Optional" className="col-span-2 @md/main:col-span-1 @2xl/main:col-span-3">
              <IconSlot icon={UserCog}>
                <SearchSelect value={form.collector_id} onChange={(value) => setForm({ ...form, collector_id: value })} options={collectors.map((collector) => ({ value: String(collector.id), label: collector.name }))} placeholder="Resolved via route" emptyOption="Resolved via route" searchPlaceholder="Search collectors..." className={iconInputClass} />
              </IconSlot>
            </Field>
            </div>
            {selectedSchema && !customTerms && (
              <p className="mt-1 text-xs leading-4 text-slate-500">
                  <span className="font-semibold text-indigo-700">{selectedSchema.NoOfInstallment} installments</span>
                  {' · '}Rate {Number(selectedSchema.InstallmentRate)}%{featureEnabled('hp_monthly_interest') ? ' / month' : ''}
                  {' · '}{dpRequired ? `Down payment ${Number(selectedSchema.DownpaymentPrecentage)}%` : 'No down payment'}
                  {' · '}Document charge{' '}
                {selectedSchema.DocumentChargeType === 'fixed'
                  ? `LKR ${Number(selectedSchema.DocumentChargeAmount || 0).toLocaleString()}`
                  : selectedSchema.DocumentChargeType === 'range'
                  ? 'Tiered range'
                  : `${Number(selectedSchema.DocumentCharagePrecentage)}%`}
                  {docInCapital ? '' : ' upfront'}
                  {collectFirst && ' · 1st installment at sale'}
                  {' · '}Grace {selectedSchema.GracePeriodDays} days
              </p>
            )}
          </FormGroup>
        </FormPanel>

        {/* With several items only the rows scroll, so the payment fields stay in view. */}
        <FormPanel label="Items" className={`flex flex-col overflow-hidden ${lines.length > 1 ? 'lg:min-h-[14rem] lg:shrink' : 'shrink-0'}`}>
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 px-[var(--panel-p)] py-2">
            <FormPanelTitle icon={ShoppingCart}>Items</FormPanelTitle>
            <ScanInput
              onScan={handleScan}
              disabled={!form.store_id}
              placeholder={form.store_id ? 'Scan barcode + Enter' : 'Select a store to scan'}
              className="min-w-40 flex-1 @2xl/main:max-w-72"
            />
            <div
              role="status"
              aria-live="polite"
              title={scanNotice?.message}
              className={`min-w-0 truncate text-xs font-semibold @max-2xl/main:order-last @max-2xl/main:basis-full @2xl/main:flex-1 ${scanNotice ? '' : '@max-2xl/main:hidden'} ${scanNotice?.type === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}
            >
              {scanNotice?.message}
            </div>
            <button type="button" onClick={() => setLines([...lines, emptyLine()])} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700">
              <Plus className="h-4 w-4" /> Add Item
            </button>
          </div>

          <LineHeader columns={['Item', 'Batch', 'Qty', 'Unit Price', 'Discount', 'Line Net']} gridClassName={`shrink-0 px-[var(--panel-p)] py-1.5 @3xl/main:grid ${pageLineGridClass}`} />

          <div ref={lineListRef} className="min-h-0 divide-y divide-slate-100 overflow-y-auto">
            {lines.map((line, index) => {
              const item = options.items.find((candidate) => candidate.item_code === line.item_code);
              const batches = item?.batches.filter((batch) => batch.store_id === selectedStore && batch.qty_in_hand > 0) || [];
              const batch = batches.find((candidate) => candidate.batch_no === line.batch_no);
              const selectedSerials = serialSelections(line.serial_numbers, line.qty);
              const availableSerials = item?.available_serials.filter((serial) => serial.store_id === selectedStore) || [];
              const onHand = item?.is_batch
                ? batch?.qty_in_hand ?? 0
                : item?.stores.find((stock) => stock.store_id === selectedStore)?.qty_in_hand ?? 0;
              // Other lines for the same item (and batch) draw from the same stock.
              const usedElsewhere = lines
                .filter((other, otherIndex) => otherIndex !== index && other.item_code === line.item_code && (!item?.is_batch || other.batch_no === line.batch_no))
                .reduce((sum, other) => sum + Number(other.qty || 0), 0);
              // Plain items with repossessed units in this store: the line may pick one.
              const plainSeizedUnits = item && !item.is_batch && !item.is_serialized ? storeSeizedUnits(item, selectedStore) : [];
              const pickedSeized = line.seizure_detail_id
                ? plainSeizedUnits.find((unit) => String(unit.seizure_detail_id) === line.seizure_detail_id)
                : undefined;
              const seizedUnit = lineSeizedUnit(item, selectedStore, line.batch_no, selectedSerials.filter(Boolean), line.seizure_detail_id);
              const available = Math.max(0, Math.min(onHand - usedElsewhere, pickedSeized?.qty_available ?? Infinity));
              const stockKnown = Boolean(item && (!item.is_batch || line.batch_no));
              const price = !item ? 0 : item.is_batch ? batchPrice(batch, line.price_type) : Number(line.unit_price || defaultLinePrice(item, line, selectedStore));
              const lineGross = price * Number(line.qty || 0);
              const lineNet = Math.max(0, lineGross - discountAmount(lineGross, line.discount, line.discount_type));
              // Discount allowed before the price drops below the item's minimum (shown as a tooltip).
              const lineDiscountRange = discountHints && item && price > 0
                ? discountRange(item, line.price_type, price, Number(line.qty || 0), Number(line.discount || 0), line.discount_type, batch)
                : null;

              return (
                <div key={index} className="px-[var(--panel-p)] py-2 transition hover:bg-slate-50/50">
                  <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 @3xl/main:hidden">
                    <LineNumber value={index + 1} />
                    Item line
                  </div>

                  <div className={`grid grid-cols-2 gap-2 @xl/main:grid-cols-12 @3xl/main:items-start ${pageLineGridClass}`}>
                    <span className="hidden h-[var(--field-h,2.75rem)] items-center justify-center @3xl/main:flex">
                      <LineNumber value={index + 1} />
                    </span>
                    <LineField label="Item" required className="col-span-2 @xl/main:col-span-6 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <IconSlot icon={Package}>
                        <SearchSelect value={line.item_code} onChange={(value) => updateLine(index, { item_code: value, batch_no: '', price_type: 'retail', unit_price: '', serial_numbers: '', seizure_detail_id: '' })} options={options.items.filter((candidate) => candidate.stores.some((stock) => stock.store_id === selectedStore && stock.qty_in_hand > 0)).map((candidate) => ({ value: candidate.item_code, label: `${candidate.item_code} · ${candidate.item_description}`, description: `${candidate.stores.find((stock) => stock.store_id === selectedStore)?.qty_in_hand ?? 0} in stock`, keywords: candidate.barcode, ...(hasSeizedStock(candidate, selectedStore) ? { highlight: true, tag: 'Seized stock' } : {}) }))} placeholder={form.store_id ? 'Select item' : 'Select a store first'} searchPlaceholder="Search by code, description or barcode..." className={iconInputClass} required />
                      </IconSlot>
                    </LineField>
                    <LineField label="Batch" required={Boolean(item?.is_batch)} className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      {item?.is_batch ? (
                        <IconSlot icon={Layers}>
                          <SearchSelect value={line.batch_no} onChange={(value) => updateLine(index, { batch_no: value, serial_numbers: '' })} options={batches.map((candidate) => ({ value: candidate.batch_no, label: candidate.batch_no, description: `${money(candidate.sales_price)} · ${candidate.qty_in_hand} left`, ...seizedOption(candidate.seizure_no) }))} placeholder="Select batch" searchPlaceholder="Search batches..." className={iconInputClass} required />
                        </IconSlot>
                      ) : (
                        <div className="flex h-[var(--field-h,2.75rem)] items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-2 text-sm text-slate-400">
                          <Layers className="h-4 w-4" />
                          Not batched
                        </div>
                      )}
                    </LineField>
                    <LineField label="Qty" required className="@xl/main:col-span-2 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <StockQtyInput value={line.qty} onChange={(value) => updateLine(index, { qty: value })} available={stockKnown ? available : null} className={`${fieldClass} px-2 text-center tabular-nums`} required />
                    </LineField>
                    <LineField label="Unit Price" className="@xl/main:col-span-3 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      {item?.is_batch ? (
                        <div className="flex h-[var(--field-h,2.75rem)] items-center justify-end rounded-xl border border-slate-200 bg-slate-100 px-2 text-sm tabular-nums text-slate-600" title="Batch price from the selected store">
                          {line.batch_no ? money(price) : '—'}
                        </div>
                      ) : (
                        <input type="number" min="0" step="0.01" value={line.unit_price} placeholder={item ? defaultLinePrice(item, line, selectedStore).toFixed(2) : '0.00'} onChange={(event) => updateLine(index, { unit_price: event.target.value })} className={`${fieldClass} text-right tabular-nums`} />
                      )}
                      {allowAboveMax && item && (() => {
                        const maxPrice = maximumUnitPrice(item, line.price_type, batch);
                        if (maxPrice === null) return null;
                        const above = price > maxPrice + 0.005;
                        return (
                          <span className={`mt-1 block text-right text-[11px] font-medium ${above ? 'text-amber-600' : 'text-slate-400'}`} title="Configured maximum price (selling above it is allowed)">
                            {above ? 'Above max ' : 'Max '}{money(maxPrice)}
                          </span>
                        );
                      })()}
                    </LineField>
                    <LineField label="Discount" className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <DiscountInput
                        type={line.discount_type}
                        value={line.discount}
                        onTypeChange={(value) => updateLine(index, { discount_type: value })}
                        onValueChange={(value) => updateLine(index, { discount: value })}
                        hint={lineDiscountRange ? <DiscountRangeHint range={lineDiscountRange} format={money} /> : undefined}
                        warn={Boolean(lineDiscountRange?.exceeded)}
                      />
                    </LineField>
                    <LineField label="Line Net" className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <div className="flex h-[var(--field-h,2.75rem)] items-center justify-end rounded-xl bg-indigo-50 px-2 text-sm font-bold tabular-nums text-indigo-900">
                        {money(lineNet)}
                      </div>
                    </LineField>
                    <div className="flex items-end @3xl/main:items-start">
                      <button
                        type="button"
                        onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))}
                        disabled={lines.length === 1}
                        title="Remove line"
                        aria-label={`Remove line ${index + 1}`}
                        className="flex h-[var(--field-h,2.75rem)] w-full items-center justify-center rounded-xl border border-rose-100 text-rose-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {item && (
                    <div className="mt-1 flex flex-wrap items-center gap-1 @3xl/main:pl-6 [&>span]:py-0.5">
                      <Badge icon={Tag}>
                        {item.is_batch ? 'Batch price from store' : `Standard price ${money(standardPrice(item, line.price_type))}`}
                      </Badge>
                      <PriceTypeToggle
                        item={item}
                        value={line.price_type}
                        onChange={(value) => updateLine(index, { price_type: value, unit_price: '' })}
                        issue={tierIssue(item, line.price_type, Number(line.qty || 0), price, batch, allowAboveMax)}
                        batch={batch}
                      />
                      {stockKnown && (
                        <Badge icon={Boxes} tone={available > 0 ? 'emerald' : 'rose'}>
                          {available > 0 ? `${available} available` : 'Out of stock'}
                        </Badge>
                      )}
                      {item.is_serialized && <Badge icon={Barcode} tone="indigo">Serialized item</Badge>}
                      <SeizedLineBadge seizureNos={pickedSeized ? [pickedSeized.seizure_no] : lineSeizureNos(item, line.batch_no, selectedSerials)} />
                      <WarrantyLineBadge item={item} saleDate={form.invoice_date} />
                    </div>
                  )}

                  {plainSeizedUnits.length > 0 && (
                    <div className="mt-2 max-w-md @3xl/main:ml-6">
                      <LineField label="Seized unit" labelClassName="">
                        <SearchSelect
                          value={line.seizure_detail_id}
                          // A typed price would hide the seized price: clear it so the unit's price applies.
                          onChange={(value) => updateLine(index, { seizure_detail_id: value, unit_price: '' })}
                          emptyOption="Normal stock"
                          options={plainSeizedUnits.map((unit) => ({
                            value: String(unit.seizure_detail_id),
                            label: seizedUnitLabel(unit),
                            description: `${money(unit.resale_price)} · ${unit.qty_available} left`,
                            ...seizedOption(unit.seizure_no),
                          }))}
                          placeholder="Normal stock"
                          searchPlaceholder="Search seizing orders..."
                          className={fieldClass}
                        />
                      </LineField>
                    </div>
                  )}

                  {seizedUnit && (
                    <div className="mt-2 @3xl/main:ml-6">
                      <SeizedUnitDetails info={seizedUnit.info} resalePrice={seizedUnit.resale_price} compact />
                    </div>
                  )}

                  {item?.is_serialized && (
                    <div className="mt-1.5 rounded-xl border border-dashed border-indigo-200 bg-indigo-50/40 px-2.5 py-1.5 @3xl/main:ml-6">
                      <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-slate-700">
                        <Barcode className="h-4 w-4 text-indigo-500" />
                        Serial Numbers
                        <span className="font-normal text-slate-500">({selectedSerials.filter(Boolean).length} of {line.qty || 0} selected)</span>
                      </div>
                      <div className="grid gap-2 @md/main:grid-cols-2 @2xl/main:grid-cols-3 @4xl/main:grid-cols-5">
                        {selectedSerials.map((selectedSerial, serialIndex) => (
                          <SearchSelect
                            key={serialIndex}
                            value={selectedSerial}
                            onChange={(value) =>
                              updateLine(index, {
                                serial_numbers: updateSerialSelection(line.serial_numbers, line.qty, serialIndex, value),
                              })
                            }
                            options={availableSerials
                              .filter((serial) => serial.serial_no === selectedSerial || !selectedSerials.includes(serial.serial_no))
                              .map((serial) => ({ value: serial.serial_no, label: serial.serial_no, ...seizedOption(serial.seizure_no) }))}
                            placeholder={`Serial #${serialIndex + 1}`}
                            searchPlaceholder="Search serial numbers..."
                            className={fieldClass}
                            required
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

        </FormPanel>

          {customTerms && (
            // The summary beside the form shows the effect of each change.
            <CustomSchemeTerms
              compact
              className="shadow-sm"
              terms={customTerms}
              error={customTermsError}
              interestOnDocumentCharge={interestOnDoc}
              onChange={(next) => {
                setSchemeTerms(next);
                setFirstInstallmentTouched(false);
                if (Number(next.DownpaymentPrecentage) !== Number(schemeTerms?.DownpaymentPrecentage)) setDownPaymentTouched(false);
                if (!next.DownpaymentRequired) setForm((current) => ({ ...current, down_payment: '0', down_payment_mode: 'full', down_payment_received: '', advance_amount: '0' }));
              }}
            />
          )}
          <FormPanel label="Charges">
            <FormGroup title="Charges" icon={Tag}>
              <div className="flex flex-wrap gap-[var(--row-gap)]">
              <Field label="Header Discount" className="grow basis-[8.5rem]">
                <DiscountInput
                  type={form.discount_type}
                  value={form.discount}
                  onTypeChange={(value) => setForm({ ...form, discount_type: value })}
                  onValueChange={(value) => setForm({ ...form, discount: value })}
                />
              </Field>
              <Field label="Transport" className="grow basis-[8.5rem]">
                <MoneyInput icon={Truck} value={form.transport} onChange={(value) => setForm({ ...form, transport: value })} />
              </Field>
            <Field label="Reference" className="grow basis-[8.5rem]">
              <IconSlot icon={Hash}>
                <input value={form.reference_no} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} placeholder="Optional" className={iconInputClass} />
              </IconSlot>
            </Field>
              </div>
            </FormGroup>
          </FormPanel>
          <FormPanel label={dpRequired ? 'Down payment' : 'Payment at sale'}>
            {dpRequired && (
              <FormGroup title="Down Payment" icon={Banknote}>
                <div className="flex flex-wrap gap-[var(--row-gap)]">
                    <Field label="Down Payment" required hint={downPaymentTouched ? 'Edited' : downPaymentPercent > 0 ? `${downPaymentPercent}%` : 'Auto'} className="grow basis-[9rem]">
                      <MoneyInput icon={Banknote} value={downPaymentInput} onChange={(value) => { setDownPaymentTouched(true); setForm({ ...form, down_payment: value }); }} required />
                      {downPaymentTouched && Math.abs(downPayment - recommendedDownPayment) >= 0.005 && recommendedDownPayment > 0 && (
                        <button
                          type="button"
                          onClick={() => setDownPaymentTouched(false)}
                          className="mt-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                        >
                          Use recommended {money(recommendedDownPayment)}
                        </button>
                      )}
                    </Field>
                    {splitDownPayment && (
                    <Field label="Customer Paid Today" required className="grow basis-[15.5rem]">
                      <div role="radiogroup" className="grid h-[var(--field-h,2.75rem)] grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-white p-0.5">
                        {DOWN_PAYMENT_MODES.map((mode) => (
                          <button
                            key={mode.value}
                            type="button"
                            role="radio"
                            aria-checked={form.down_payment_mode === mode.value}
                            onClick={() => setForm({ ...form, down_payment_mode: mode.value })}
                            className={`rounded-lg px-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-100 ${form.down_payment_mode === mode.value
                              ? mode.value === 'full' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-rose-600 text-white shadow-sm'
                              : 'text-slate-600 hover:bg-slate-100'}`}
                          >
                            {mode.label}
                          </button>
                        ))}
                      </div>
                    </Field>
                    )}
                    {form.down_payment_mode === 'partial' ? (
                      <Field label="Received Now" required hint={downPaymentBalance > 0 ? `Balance ${money(downPaymentBalance)}` : undefined} className="grow basis-[13rem]">
                        <MoneyInput icon={Wallet} value={form.down_payment_received} max={downPayment} onChange={(value) => setForm({ ...form, down_payment_received: value })} required />
                      </Field>
                    ) : (
                      <Field label="Received Now" hint={downPaymentBalance > 0 ? `Balance ${money(downPaymentBalance)}` : undefined} className={downPaymentBalance > 0 ? 'grow basis-[13rem]' : 'grow basis-[10.5rem]'}>
                        <IconSlot icon={Wallet}>
                          <input type="text" readOnly value={money(downPaymentReceived)} className={`${iconInputClass} cursor-default bg-slate-100 tabular-nums`} />
                        </IconSlot>
                      </Field>
                    )}
                </div>
              </FormGroup>
            )}
            {((!docInCapital && calculation) || collectFirst) && (
              <FormGroup title="Also Paid Today" icon={FileText}>
                <div className="flex flex-wrap gap-[var(--row-gap)]">
              {!docInCapital && calculation && (
                <Field label="Document Charge" required hint={docChargeConfirmed ? 'Received' : 'Confirm when paid'} className="grow basis-[14rem]">
                  <div className="flex items-stretch gap-2">
                    <div className="min-w-0 flex-1">
                      <IconSlot icon={FileText}>
                        <input type="text" readOnly value={money(upfrontDocumentCharge)} className={`${iconInputClass} cursor-default bg-slate-50 tabular-nums`} />
                      </IconSlot>
                    </div>
                    <button
                      type="button"
                      aria-pressed={docChargeConfirmed}
                      onClick={() => setDocChargeConfirmedAmount(docChargeConfirmed ? null : upfrontDocumentCharge)}
                      title={docChargeConfirmed ? 'Click to undo the confirmation' : 'Confirm the customer has paid the document charge'}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-100 ${docChargeConfirmed ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'}`}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {docChargeConfirmed ? 'Paid' : 'Confirm'}
                    </button>
                  </div>
                </Field>
              )}
              {collectFirst && (
                <Field label="1st Installment" required className="grow basis-[14rem]" hint={firstInstallmentConfirmed ? 'Received' : calculation ? `Installment ${money(calculation.installment_monthly)}` : undefined}>
                  <div className="flex items-stretch gap-2">
                    <div className="min-w-0 flex-1">
                      <MoneyInput
                        icon={CalendarClock}
                        value={firstInstallmentInput}
                        max={calculation ? Number(calculation.installment_monthly) : undefined}
                        onChange={(value) => {
                          setFirstInstallmentTouched(true);
                          setForm({ ...form, first_installment_amount: value });
                        }}
                        required
                      />
                    </div>
                    <button
                      type="button"
                      aria-pressed={firstInstallmentConfirmed}
                      disabled={firstInstallment <= 0}
                      onClick={() => setFirstInstallmentConfirmedAmount(firstInstallmentConfirmed ? null : firstInstallment)}
                      title={firstInstallmentConfirmed ? 'Click to undo the confirmation' : 'Confirm the customer has paid the 1st installment'}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 ${firstInstallmentConfirmed ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'}`}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {firstInstallmentConfirmed ? 'Paid' : 'Confirm'}
                    </button>
                  </div>
                </Field>
              )}
                </div>
              </FormGroup>
            )}
            {(dpRequired || showPaymentMethod) ? (
              <FormGroup title="Paid By" icon={CreditCard}>
                <div className="flex flex-wrap gap-[var(--row-gap)]">
              {showPaymentMethod && (
              <Field label="Payment Method" required className="grow basis-[8.5rem]">
                <IconSlot icon={paymentMethodIcon(form.down_payment_method)}>
                  <select value={form.down_payment_method} onChange={(event) => setForm({ ...form, down_payment_method: event.target.value, bank_detail_id: ['card', 'bank_transfer'].includes(event.target.value) ? form.bank_detail_id || options.bank_accounts[0]?.id?.toString() || '' : form.bank_detail_id })} className={iconInputClass}>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </IconSlot>
              </Field>
              )}
              {needsBankAccount && (
                <Field label="Bank Account" required className="grow basis-[12rem]">
                  <IconSlot icon={Landmark}>
                    <SearchSelect value={form.bank_detail_id} onChange={(value) => setForm({ ...form, bank_detail_id: value })} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className={iconInputClass} required />
                  </IconSlot>
                </Field>
              )}
              {dpRequired && (
                <Field label="Apply Advance" className="grow basis-[11rem]" hint={selectedCustomer ? `Avail. ${money(advanceAvailable)}` : undefined}>
                  <MoneyInput icon={Wallet} value={form.advance_amount} max={Math.min(downPaymentReceived + upfrontDocumentCharge, advanceAvailable)} onChange={(value) => setForm({ ...form, advance_amount: value })} />
                </Field>
              )}
                </div>
            {showPaymentMethod && form.down_payment_method === 'cheque' && tenderAmount > 0 && (
              <div className="mt-2">
                <ChequeEntryFields
                  compact
                  banks={options.cheque_banks}
                  value={{ bank_id: form.cheque_bank_id, bank_branch_id: form.cheque_bank_branch_id, cheque_no: form.cheque_no, account_no: form.cheque_account, date: form.cheque_due_date }}
                  onChange={(cheque) => setForm({ ...form, cheque_bank_id: cheque.bank_id, cheque_bank_branch_id: cheque.bank_branch_id, cheque_no: cheque.cheque_no, cheque_account: cheque.account_no, cheque_due_date: cheque.date })}
                />
              </div>
            )}
              </FormGroup>
            ) : tenderAmount <= 0 && (
              <p className="text-xs text-slate-500">This scheme takes no payment at sale. The full amount is split into monthly installments.</p>
            )}
          </FormPanel>
          <FormPanel label="Note">
            <FormGroup title="Note" icon={StickyNote}>
              <input value={form.agreement_note} onChange={(event) => setForm({ ...form, agreement_note: event.target.value })} maxLength={500} placeholder="Optional. Prints on the agreement." title={form.agreement_note || undefined} aria-label="Note" className={fieldClass} />
            </FormGroup>
          </FormPanel>
        </FormPageBody>
      </form>
    </FormPage>

    {quickAddTarget && (
      <OperationModal
        title={`Add ${quickAddTarget}`}
        description="Create the missing prerequisite profile and continue the agreement."
        icon={UserPlus}
        onClose={() => {
          if (!quickAddSaving) setQuickAddTarget(null);
        }}
        width="max-w-2xl"
      >
        <form onSubmit={savePersonQuickAdd} className="grid gap-4 p-6 sm:grid-cols-2">
          {error && (
            <div className="sm:col-span-2">
              <OperationNotice type="error">{error}</OperationNotice>
            </div>
          )}
          <OperationField label="Name" required>
            <input value={quickAddForm.name} onChange={(event) => setQuickAddForm((current) => ({ ...current, name: event.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" placeholder="Full name" required />
          </OperationField>
          <OperationField label="NIC" required>
            <NicInput value={quickAddForm.NIC} onChange={(NIC) => setQuickAddForm((current) => ({ ...current, NIC }))} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 outline-none focus:ring-2" required />
          </OperationField>
          <OperationField label="Mobile number">
            <MobileInput value={quickAddForm.phone} onChange={(phone) => setQuickAddForm((current) => ({ ...current, phone }))} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 outline-none focus:ring-2" />
          </OperationField>
          <OperationField label="Address" className="sm:col-span-2">
            <textarea value={quickAddForm.address} onChange={(event) => setQuickAddForm((current) => ({ ...current, address: event.target.value }))} rows={3} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" placeholder="Postal address" />
          </OperationField>
          {quickAddTarget === 'customer' && (
            <CustomerAreaRouteFields
              areaId={quickAddForm.area_id}
              routeId={quickAddForm.route_id}
              onChange={(values) => setQuickAddForm((current) => ({ ...current, ...values }))}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            />
          )}
          <div className="sm:col-span-2">
            <OperationActions saving={quickAddSaving} submitLabel={`Create ${quickAddTarget}`} onCancel={() => setQuickAddTarget(null)} disabled={!quickAddForm.name.trim() || quickAddForm.NIC.trim().length < 9} />
          </div>
        </form>
      </OperationModal>
    )}
    </>
  );
}
