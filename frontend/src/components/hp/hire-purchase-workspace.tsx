'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  Barcode,
  Boxes,
  Calculator,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Hash,
  History,
  Landmark,
  Layers,
  MapPin,
  Package,
  PencilLine,
  Percent,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Tag,
  Trash2,
  Truck,
  UserCheck,
  UserCog,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';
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
import { BranchBadge } from '@/components/branch-switcher';
import { useBranchScope } from '@/lib/branch-scope';
import { useUrlQuery } from '@/lib/url-query';
import { customerDetail, customerKeywords } from '@/lib/customer-search';
import { parseSerialNumbers, type StockItem } from '@/lib/inventory';
import { findItemByScan } from '@/lib/barcode';
import { ScanInput } from '@/components/scan-input';
import {
  type HpAgreement,
  type HpCalculation,
  type HpInstallment,
  type HpOptions,
  type HpPayment,
  type HpSchema,
  type HpSchemeTerms,
  type HpSummary,
  generateOpeningSchedule,
  installmentSplits,
  money,
  openingMaxArrears,
  openingOverdueCount,
  paymentReceiptNo,
  schemeFlag,
  schemeOptions,
  schemeTermsError,
  schemeTermsFrom,
  schemeTermsPayload,
  shortDate,
  today,
} from '@/lib/hp';
import { CustomSchemeTerms } from '@/components/hp/custom-scheme-terms';
import { useAuth } from '@/lib/auth-context';
import { smsNote } from '@/lib/sms';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { RecordEditPanel } from '@/components/record-edit-panel';
import { HP_EDIT_MODULE, type RecordEditCheck, restoreSoldStock } from '@/lib/record-edit';
import { NicInput } from '@/components/nic-input';
import { MobileInput } from '@/components/mobile-input';
import { CustomerAreaRouteFields } from '@/components/customer-area-route-fields';
import { SearchSelect } from '@/components/search-select';
import { StockQtyInput } from '@/components/stock-qty-input';
import { WarrantyLineBadge } from '@/components/warranty-line-badge';
import { lineWarranties, warrantySummary } from '@/lib/warranty';
import { nicConfirmMessage, nicError, normalizeNic } from '@/lib/nic';
import {
  Badge,
  DiscountInput,
  DiscountRangeHint,
  Field,
  fieldClass,
  FormSection,
  IconSlot,
  iconInputClass,
  LineField,
  lineGridClass,
  LineHeader,
  LineNumber,
  MoneyInput,
  StickyFormFooter,
  SummaryCard,
  SummaryHighlight,
  SummaryRow,
} from '@/components/invoice-form-ui';
import { confirmFromText, useConfirm } from '@/components/confirm-dialog';
import { PriceTypeToggle } from '@/components/price-type-toggle';
import { IssueSeizureOrderModal } from '@/components/dashboard/hp-seizure-panel';
import { HP_RESCHEDULE_MODULE, hasSeizedStock, lineSeizedUnit, lineSeizureNos, type ReschedulePreview, seizedOption, seizedUnitLabel, seizurePrintPath, storeSeizedUnits } from '@/lib/hp-seizures';
import { SeizedUnitDetails } from '@/components/hp/seized-unit-details';
import { SeizedLineBadge } from '@/components/hp/seized-line-badge';
import { batchPrice, discountRange, maximumUnitPrice, standardPrice, tierIssue, type PriceType } from '@/lib/wholesale';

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

type OpeningLineForm = {
  item_code: string;
  qty: string;
  unit_price: string;
  net_value: string;
  batch_no: string;
  serial_numbers: string;
};

type OpeningInstallmentForm = {
  instalment_no: string;
  instalment_date: string;
  base_amount: string;
  amount_pay: string;
  balance_amount: string;
};

type DownPaymentMode = 'full' | 'partial' | 'none';

const DOWN_PAYMENT_MODES: { value: DownPaymentMode; label: string }[] = [
  { value: 'full', label: 'Paid in full' },
  { value: 'partial', label: 'Part paid' },
  { value: 'none', label: 'Not paid today' },
];

type AgreementForm = {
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

type OpeningAgreementForm = {
  invoice_date: string;
  reference_no: string;
  opening_reference_no: string;
  customer_code: string;
  guarantor_1_code: string;
  guarantor_2_code: string;
  schema_type: string;
  store_id: string;
  opening_note: string;
  /** As-of date the balance is brought into the books (GL / ledger posting date). */
  opening_date: string;
  down_payment: string;
  penalty_rate: string;
  paid_count: string;
  arrears: string;
  /** Penalty still owed from the old system; collected before installments. */
  previous_penalty: string;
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

// Installments fall on the same day of the month as the agreement date
// (e.g. Oct 28 -> Nov 28, Dec 28...). The backend clamps 29-31 to short months.
const dueDayFromDate = (date: string): string => String(Number(date.slice(8, 10)) || 1);

const emptyForm = (): AgreementForm => ({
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

type AgreementEdit = { agreement: HpAgreement; check: RecordEditCheck };

/** Whether interest is charged on the document charge: set by the scheme; only the Custom scheme can change it per agreement. */
function useInterestOnDocumentCharge(schema: HpSchema | undefined, saved?: boolean) {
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

/** The agreement as the form shows it, for editing. */
function formFromAgreement(agreement: HpAgreement): AgreementForm {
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

/** A Custom-scheme agreement keeps its own terms; start the editor from those. */
function termsFromAgreement(agreement: HpAgreement, base: HpSchemeTerms): HpSchemeTerms {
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

const emptyOpeningLine = (): OpeningLineForm => ({
  item_code: '',
  qty: '1',
  unit_price: '',
  net_value: '',
  batch_no: '',
  serial_numbers: '',
});


const emptyOpeningForm = (): OpeningAgreementForm => ({
  invoice_date: today(),
  reference_no: '',
  opening_reference_no: '',
  customer_code: '',
  guarantor_1_code: '',
  guarantor_2_code: '',
  schema_type: '',
  store_id: '',
  opening_note: '',
  opening_date: today(),
  down_payment: '',
  penalty_rate: '',
  paid_count: '0',
  arrears: '',
  previous_penalty: '0',
});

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

/**
 * HP Agreements screen. With openingOnly (Opening Balances → Opening HP Agreements) it lists only
 * agreements brought in from the old system and offers only the Opening HP form.
 */
export function HirePurchaseWorkspace({ openingOnly = false }: { openingOnly?: boolean } = {}) {
  const { hasPermission, featureEnabled, isSuperAdmin, isDeveloper } = useAuth();
  // Managers may list several branches' agreements; another branch's agreement opens read only.
  const { withBranches } = useBranchScope();
  const [agreements, setAgreements] = useState<HpAgreement[]>([]);
  const [options, setOptions] = useState<HpOptions | null>(null);
  const [summary, setSummary] = useState<HpSummary | null>(null);
  const [selected, setSelected] = useState<HpAgreement | null>(null);
  const [search, setSearch] = useState('');
  useUrlQuery(setSearch);
  // Opens the agreement linked from a notification (e.g. "Collection submitted" → ?agreement=123).
  useUrlQuery((value) => {
    const id = Number(value);
    if (id) void openAgreement(id);
  }, 'agreement');
  const [status, setStatus] = useState('');
  /** '' all, 'opening' only agreements brought in from the old system, 'new' only those created here. */
  const [agreementType, setAgreementType] = useState<'' | 'opening' | 'new'>(openingOnly ? 'opening' : '');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [action, setAction] = useState<AgreementAction | null>(null);
  const router = useRouter();
  const [editing, setEditing] = useState<AgreementEdit | null>(null);
  const [editLoading, setEditLoading] = useState(false);

  // The agreement list depends on search/status; options and summary do not,
  // so typing in the search box only refetches the list.
  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (search) query.set('search', search);
      if (status) query.set('status', status);
      if (agreementType) query.set('type', agreementType);
      const listPath = query.toString() ? `/v1/hp?${query}` : '/v1/hp';
      const list = await api.getAll<HpAgreement>(withBranches(listPath));
      setAgreements(list.data || []);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error, 'Unable to load hire purchase agreements.') });
    } finally {
      setLoading(false);
    }
  }, [search, status, agreementType, withBranches]);

  const loadMeta = useCallback(async () => {
    try {
      const [optionResponse, summaryResponse] = await Promise.all([
        api.get<HpOptions>('/v1/hp/options'),
        api.get<HpSummary>('/v1/hp/summary'),
      ]);
      setOptions(optionResponse.data || null);
      setSummary(summaryResponse.data || null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error, 'Unable to load hire purchase agreements.') });
    }
  }, []);

  /** Full refresh (after saves): list, options and summary. */
  const load = useCallback(async () => {
    await Promise.all([loadList(), loadMeta()]);
  }, [loadList, loadMeta]);

  useEffect(() => {
    const timer = window.setTimeout(loadMeta, 0);
    return () => window.clearTimeout(timer);
  }, [loadMeta]);

  useEffect(() => {
    // Debounce only while typing a search; the initial/status load runs immediately.
    const timer = window.setTimeout(loadList, search ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [loadList, search]);

  // Opened from the installment form (collectDownPaymentPath): go straight to the down payment form.
  const canUpdate = hasPermission('hire-purchase', 'can_update');
  useEffect(() => {
    const timer = window.setTimeout(async () => {
      const url = new URL(window.location.href);
      const id = Number(url.searchParams.get('collect_down_payment'));
      if (!id) return;
      // Removed so a refresh does not open the form again.
      url.searchParams.delete('collect_down_payment');
      window.history.replaceState(null, '', url);
      try {
        const agreement = (await api.get<HpAgreement>(`/v1/hp/${id}`)).data;
        if (!agreement) return;
        setSelected(agreement);
        if (canUpdate && !agreement.read_only_other_branch && agreement.status === 'active' && Number(agreement.down_payment_outstanding || 0) > 0) {
          setAction('downpayment');
        }
      } catch (error) {
        setNotice({ type: 'error', text: getApiErrorMessage(error) });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canUpdate]);

  async function openEdit(agreement: HpAgreement) {
    setEditLoading(true);
    try {
      const [checkResponse, freshOptions] = await Promise.all([
        api.get<RecordEditCheck>(`/v1/hp/${agreement.id}/edit-check`),
        // Reload schemes and stock so the form starts from current data.
        api.get<HpOptions>('/v1/hp/options'),
      ]);
      const check = checkResponse.data;
      if (!check) return;
      if (!check.can_edit) {
        setSelected(null);
        setNotice({ type: 'error', text: `Agreement ${agreement.agreement_no} cannot be edited: ${check.blockers.join(' ')}` });
        return;
      }
      if (freshOptions.data) setOptions(freshOptions.data);
      setSelected(null);
      setEditing({ agreement, check });
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error, 'Unable to open the agreement for editing.') });
    } finally {
      setEditLoading(false);
    }
  }

  // The agreement's own stock goes back on save, so it stays selectable on the edit form.
  const editOptions = useMemo(() => (editing && options ? {
    ...options,
    items: restoreSoldStock(options.items, editing.agreement.store_id, editing.agreement.details.map((detail) => ({
      item_code: detail.item_code,
      batch_no: detail.batch_no ?? null,
      qty: detail.qty,
      serial_numbers: detail.serial_numbers,
    }))),
  } : null), [editing, options]);

  async function openAgreement(id: number) {
    try {
      const response = await api.get<HpAgreement>(`/v1/hp/${id}`);
      setSelected(response.data || null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow={openingOnly ? 'Opening Balances' : 'Credit Operations'}
        title={openingOnly ? 'Opening HP Agreements' : 'Hire Purchase Agreements'}
        description={openingOnly
          ? 'Running agreements brought in from the old system: paid instalments, arrears and previous penalty. The outstanding posts Dr HP Receivable / Cr 3001 Opening Balance Equity; stock is not touched.'
          : 'Create stock-backed contracts, import opening agreements, review repayment schedules, manage returns, and settle agreements through pay-at-once.'}
        icon={ScrollText}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
          {hasPermission('hire-purchase', 'can_create') ? (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setOpeningOpen(true)} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                <Plus className="h-4 w-4" /> Opening HP
              </button>
              {!openingOnly && <button onClick={async () => {
                // Reload schemes so changes made on the Schemes page apply to this form.
                try {
                  const fresh = await api.get<HpOptions>('/v1/hp/options');
                  if (fresh.data) setOptions(fresh.data);
                } catch {
                  // Keep the options already loaded.
                }
                setCreateOpen(true);
              }} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 hover:bg-indigo-700">
                <Plus className="h-4 w-4" /> New agreement
              </button>}
            </div>
          ) : null}
          </div>
        }
      />

      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Active agreements" value={String(summary?.active_agreements || 0)} tone="indigo" />
        <OperationMetric label="Outstanding" value={money(summary?.total_outstanding)} tone="amber" />
        <OperationMetric label="Collected" value={money(summary?.total_collected)} tone="emerald" />
        <OperationMetric label="Overdue installments" value={String(summary?.overdue_installments || 0)} tone={summary?.overdue_installments ? 'rose' : 'slate'} />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search agreement, customer, NIC or mobile no." className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-indigo-400" />
          <select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="completed">Completed</option>
            <option value="converted">Converted</option>
            <option value="returned">Returned</option>
            <option value="seized">Seized</option>
            <option value="rescheduled">Rescheduled</option>
          </select>
          {!openingOnly && <div className="inline-flex shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-1 text-sm" role="group" aria-label="Agreement type">
            {([['', 'All'], ['new', 'New HP'], ['opening', 'Opening HP']] as const).map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                onClick={() => setAgreementType(value)}
                aria-pressed={agreementType === value}
                className={`rounded-lg px-3 py-1.5 font-semibold transition ${agreementType === value ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-inset ring-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
              >
                {label}
              </button>
            ))}
          </div>}
        </div>
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Agreement</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Contract</th>
                <th className="px-5 py-3">Outstanding</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={6} label="Loading agreements..." />
              ) : agreements.length === 0 ? (
                <tr><td colSpan={6} className="px-5 py-14 text-center text-slate-400">No agreements match this view.</td></tr>
              ) : agreements.map((agreement) => (
                <tr key={agreement.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">{agreement.agreement_no}<BranchBadge code={agreement.BC} /></div>
                    <div className="text-xs text-slate-500">{shortDate(agreement.invoice_date)} · {agreement.schema_type}</div>
                    {agreement.is_opening && (
                      <div
                        className="mt-1 mr-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200"
                        title={agreement.opening_reference_no ? `Old agreement no. ${agreement.opening_reference_no}` : 'Brought in from the old system'}
                      >
                        <History className="h-3 w-3" />
                        Opening HP
                      </div>
                    )}
                    {(agreement.edit_count ?? 0) > 0 && (
                      <div
                        className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700"
                        title={agreement.last_edited_by ? `Last edited by ${agreement.last_edited_by}` : undefined}
                      >
                        <PencilLine className="h-3 w-3" />
                        Edited{(agreement.edit_count ?? 0) > 1 ? ` ×${agreement.edit_count}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-4"><div className="font-medium text-slate-800">{agreement.customer_name}</div><div className="text-xs text-slate-500">{[agreement.customer_nic, agreement.customer_phone].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-5 py-4 font-medium">{money(agreement.contract_amount)}</td>
                  <td className="px-5 py-4 font-semibold text-amber-700">{money(agreement.outstanding_amount)}</td>
                  <td className="px-5 py-4"><StatusPill status={agreement.status} /></td>
                  <td className="px-5 py-4 text-right">
                    <button onClick={() => openAgreement(agreement.id)} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"><Eye className="h-4 w-4" /> View</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {createOpen && options && (
        <AgreementModal
          options={options}
          onClose={() => setCreateOpen(false)}
          onCreated={(agreement, message) => {
            setCreateOpen(false);
            setSelected(agreement);
            setNotice({ type: 'success', text: `Agreement ${agreement.agreement_no} created.${smsNote(message)}` });
            load();
          }}
        />
      )}

      {editing && editOptions && (
        <AgreementModal
          options={editOptions}
          editing={editing}
          onClose={() => setEditing(null)}
          onCreated={(agreement) => {
            setEditing(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: `Agreement ${agreement.agreement_no} updated. Stock, schedule and the books were re-posted.` });
            load();
          }}
        />
      )}

      {openingOpen && options && (
        <OpeningAgreementModal
          options={options}
          onClose={() => setOpeningOpen(false)}
          onCreated={(agreement) => {
            setOpeningOpen(false);
            setSelected(agreement);
            setNotice({ type: 'success', text: `Opening HP ${agreement.agreement_no} created.` });
            load();
          }}
        />
      )}

      {selected && (
        <AgreementDetail
          agreement={selected}
          // Another branch's agreement is view only: switch branch to work on it.
          canUpdate={!selected.read_only_other_branch && hasPermission('hire-purchase', 'can_update')}
          canEdit={!selected.read_only_other_branch && featureEnabled('hp_agreement_edit') && hasPermission(HP_EDIT_MODULE, 'can_update')}
          canReschedule={!selected.read_only_other_branch && hasPermission(HP_RESCHEDULE_MODULE, 'can_create')}
          // Issuing a seizing order is restricted to the developer and Super Admin accounts.
          canSeize={!selected.read_only_other_branch && (isDeveloper || isSuperAdmin)}
          editLoading={editLoading}
          onEdit={() => openEdit(selected)}
          onClose={() => setSelected(null)}
          onAction={setAction}
          onOpenAgreement={(id) => void openAgreement(id)}
        />
      )}

      {selected && action === 'reschedule' && options && (
        <RescheduleModal
          agreement={selected}
          options={options}
          onClose={() => setAction(null)}
          onSaved={(agreement, message) => {
            setAction(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: message || `Balance rescheduled to ${agreement.agreement_no}.` });
            load();
          }}
        />
      )}

      {selected && action === 'seize' && (
        <IssueSeizureOrderModal
          target={{
            id: selected.id,
            agreement_no: selected.agreement_no,
            customer_name: selected.customer_name,
            outstanding: Number(selected.outstanding_amount || 0) + Number(selected.down_payment_outstanding || 0),
          }}
          onClose={() => setAction(null)}
          onIssued={(seizure) => {
            setAction(null);
            router.push(seizurePrintPath(seizure.seizure_no));
          }}
        />
      )}

      {selected && action === 'downpayment' && options && (
        <DownPaymentModal
          agreement={selected}
          options={options}
          onClose={() => setAction(null)}
          onSaved={(agreement, message) => {
            setAction(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: `Down payment collected.${smsNote(message)}` });
            load();
          }}
        />
      )}

      {selected && (action === 'convert' || action === 'return') && options && (
        <AgreementActionModal
          agreement={selected}
          action={action}
          options={options}
          onClose={() => setAction(null)}
          onSaved={(agreement, message) => {
            setAction(null);
            setSelected(agreement);
            setNotice({ type: 'success', text: action === 'convert' ? `Agreement paid at once.${smsNote(message)}` : 'Agreement return posted.' });
            load();
          }}
        />
      )}
    </div>
  );
}

/** Opening HP item row on wide screens: # · item · qty · unit price · value · serials · remove. */
const openingLineGrid = 'xl:grid-cols-[2.25rem_minmax(0,2.6fr)_5.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_2.75rem] xl:gap-3';
const scheduleInputClass = 'h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

type OpeningRowStatus = 'paid' | 'partial' | 'overdue' | 'upcoming';

const OPENING_STATUS: Record<OpeningRowStatus, { label: string; pill: string; bar: string; row: string }> = {
  paid: { label: 'Paid', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', bar: 'bg-emerald-500', row: '' },
  partial: { label: 'Part paid', pill: 'bg-amber-50 text-amber-700 ring-amber-200', bar: 'bg-amber-400', row: 'bg-amber-50/30' },
  overdue: { label: 'Overdue', pill: 'bg-rose-50 text-rose-700 ring-rose-200', bar: 'bg-rose-500', row: 'bg-rose-50/30' },
  upcoming: { label: 'Upcoming', pill: 'bg-slate-100 text-slate-600 ring-slate-200', bar: 'bg-slate-300', row: '' },
};

function OpeningAgreementModal({ options, onClose, onCreated }: { options: HpOptions; onClose: () => void; onCreated: (agreement: HpAgreement) => void }) {
  const [form, setForm] = useState(emptyOpeningForm);
  const [lines, setLines] = useState<OpeningLineForm[]>([emptyOpeningLine()]);
  const [installments, setInstallments] = useState<OpeningInstallmentForm[]>([]);
  /** Once the user edits a generated row, input changes no longer overwrite the schedule. */
  const [rowsEdited, setRowsEdited] = useState(false);
  const [calculation, setCalculation] = useState<HpCalculation | null>(null);
  const [calculationError, setCalculationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSchema = options.schemas.find((schema) => schema.SchemaType === form.schema_type);
  const interestOnDoc = useInterestOnDocumentCharge(selectedSchema);
  // Custom scheme: every term is entered for this agreement (starts from the scheme defaults).
  const [schemeTerms, setSchemeTerms] = useState<HpSchemeTerms | null>(null);
  const customTerms = selectedSchema?.is_custom ? schemeTerms : null;
  const customTermsError = customTerms ? schemeTermsError(customTerms) : null;
  const schemePayloadKey = customTerms && !customTermsError ? JSON.stringify(schemeTermsPayload(customTerms)) : '';
  const itemTotal = lines.reduce((total, line) => total + Number(line.net_value || 0), 0);
  const downPayment = Number(form.down_payment || 0);
  const paidCount = Math.max(0, Math.floor(Number(form.paid_count || 0)));
  const installmentCount = calculation?.no_of_installments ?? 0;
  const overdueCount = calculation ? openingOverdueCount(form.invoice_date, form.opening_date, installmentCount) : 0;
  const maxArrears = calculation
    ? openingMaxArrears(calculation, { agreementDate: form.invoice_date, openingDate: form.opening_date, paidCount })
    : 0;
  const arrears = form.arrears === '' ? maxArrears : Number(form.arrears || 0);
  const inputError = form.opening_date < form.invoice_date
    ? 'Opening date cannot be before the agreement date.'
    : calculation && paidCount > installmentCount
      ? `This scheme has only ${installmentCount} installments.`
      : calculation && (arrears < 0 || arrears > maxArrears + 0.009)
        ? `Arrears cannot exceed ${money(maxArrears)} (unpaid on installments due by the opening date).`
        : null;

  const scheduleTotal = installments.reduce((total, row) => total + Number(row.base_amount || 0), 0);
  const paidTotal = installments.reduce((total, row) => total + Number(row.amount_pay || 0), 0);
  const balanceTotal = installments.reduce((total, row) => total + Number(row.balance_amount || 0), 0);
  const upfront = (calculation?.down_payment ?? 0) + (calculation?.upfront_document_charge ?? 0);
  const contractTotal = upfront + scheduleTotal;
  const installmentRowsValid = installments.length > 0 && installments.every((row) => {
    const base = Number(row.base_amount || 0);
    const paid = Number(row.amount_pay || 0);
    const balance = Number(row.balance_amount || 0);
    return base > 0 && Math.abs(base - paid - balance) < 0.01;
  });

  // Scheme terms for the item value and down payment (same calculation as a new HP).
  useEffect(() => {
    if (!form.schema_type || itemTotal <= 0 || downPayment > itemTotal || customTermsError) {
      const clearTimer = window.setTimeout(() => { setCalculation(null); setCalculationError(null); }, 0);
      return () => window.clearTimeout(clearTimer);
    }
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.post<HpCalculation>('/v1/hp/calculate', {
          schema_type: form.schema_type,
          net_amount: itemTotal,
          down_payment: downPayment,
          scheme: schemePayloadKey ? JSON.parse(schemePayloadKey) : null,
          interest_on_document_charge: interestOnDoc.payload,
        });
        setCalculation(response.data || null);
        setCalculationError(null);
      } catch (calcError) {
        setCalculation(null);
        setCalculationError(getApiErrorMessage(calcError, 'Could not calculate the installment plan.'));
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [form.schema_type, itemTotal, downPayment, schemePayloadKey, customTermsError, interestOnDoc.payload]);

  const generated = useMemo(() => (
    calculation && !inputError
      ? generateOpeningSchedule(calculation, { agreementDate: form.invoice_date, openingDate: form.opening_date, paidCount, arrears })
      : null
  ), [calculation, inputError, form.invoice_date, form.opening_date, paidCount, arrears]);

  // Keep the schedule in step with the inputs until the user edits a row by hand.
  useEffect(() => {
    if (rowsEdited) return;
    const timer = window.setTimeout(() => setInstallments(generated ?? []), 0);
    return () => window.clearTimeout(timer);
  }, [generated, rowsEdited]);

  function selectScheme(value: string) {
    const schema = options.schemas.find((candidate) => candidate.SchemaType === value);
    const recommended = schema ? Math.round(itemTotal * Number(schema.DownpaymentPrecentage || 0)) / 100 : 0;
    setSchemeTerms(schema?.is_custom ? schemeTermsFrom(schema) : null);
    interestOnDoc.reset();
    setForm({
      ...form,
      schema_type: value,
      penalty_rate: schema ? String(Number(schema.PanaltyCharage || 0)) : '',
      down_payment: schema && schemeFlag(schema.DownpaymentRequired, true) ? String(recommended) : '0',
    });
  }

  function regenerate() {
    setRowsEdited(false);
    setInstallments(generated ?? []);
  }

  function updateLine(index: number, patch: Partial<OpeningLineForm>) {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  }

  function updateInstallment(index: number, patch: Partial<OpeningInstallmentForm>) {
    setRowsEdited(true);
    setInstallments((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  }

  function updateInstallmentAmount(index: number, field: 'base_amount' | 'amount_pay' | 'balance_amount', value: string) {
    setRowsEdited(true);
    setInstallments((current) => current.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const next = { ...row, [field]: value };
      if (field === 'base_amount' || field === 'amount_pay') {
        next.balance_amount = String(Math.max(0, Number(next.base_amount || 0) - Number(next.amount_pay || 0)));
      }
      return next;
    }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<HpAgreement>('/v1/hp/opening', {
        invoice_date: form.invoice_date,
        opening_date: form.opening_date,
        down_payment: downPayment,
        penalty_rate: customTerms
          ? Number(customTerms.PanaltyCharage || 0)
          : form.penalty_rate === '' ? null : Number(form.penalty_rate),
        scheme: schemePayloadKey ? JSON.parse(schemePayloadKey) : null,
        interest_on_document_charge: interestOnDoc.payload,
        previous_penalty: Number(form.previous_penalty || 0),
        reference_no: form.reference_no || null,
        opening_reference_no: form.opening_reference_no || null,
        opening_note: form.opening_note || null,
        customer_code: form.customer_code,
        guarantor_1_code: form.guarantor_1_code || null,
        guarantor_2_code: form.guarantor_2_code || null,
        schema_type: form.schema_type,
        store_id: Number(form.store_id),
        items: lines.map((line) => ({
          item_code: line.item_code,
          qty: Number(line.qty),
          unit_price: Number(line.unit_price || 0),
          net_value: Number(line.net_value || 0),
          batch_no: line.batch_no || null,
          serial_numbers: parseSerialNumbers(line.serial_numbers),
        })),
        installments: installments.map((row) => ({
          instalment_no: Number(row.instalment_no),
          instalment_date: row.instalment_date,
          base_amount: Number(row.base_amount || 0),
          amount_pay: Number(row.amount_pay || 0),
          balance_amount: Number(row.balance_amount || 0),
        })),
      });
      if (response.data) onCreated(response.data);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  const selectedCustomer = options.customers.find((customer) => customer.Code === form.customer_code);
  const linesValid = lines.every((line) => line.item_code && Number(line.qty || 0) > 0 && Number(line.net_value || 0) > 0);
  const scheduleArrears = installments
    .filter((row) => row.instalment_date <= form.opening_date)
    .reduce((total, row) => total + Number(row.balance_amount || 0), 0);
  const previousPenalty = Number(form.previous_penalty || 0);
  const rowStatus = (row: OpeningInstallmentForm): OpeningRowStatus => {
    const balance = Number(row.balance_amount || 0);
    if (balance <= 0.009) return 'paid';
    if (row.instalment_date <= form.opening_date) return Number(row.amount_pay || 0) > 0 ? 'partial' : 'overdue';
    return 'upcoming';
  };
  const statusCounts = installments.reduce<Record<OpeningRowStatus, number>>((counts, row) => {
    counts[rowStatus(row)] += 1;
    return counts;
  }, { paid: 0, partial: 0, overdue: 0, upcoming: 0 });

  const blockReason = !form.customer_code
    ? 'Select the customer.'
    : !form.store_id
      ? 'Select the store.'
      : !linesValid
        ? 'Add each item with its quantity and value.'
        : !form.schema_type
          ? 'Select the HP scheme.'
          : customTermsError || calculationError || inputError
            || (!calculation
              ? 'Calculating the repayment plan...'
              : !installmentRowsValid
                ? 'Each installment needs paid + balance equal to its amount.'
                : balanceTotal <= 0
                  ? 'Nothing is outstanding. An opening HP needs an unpaid balance.'
                  : null);

  return (
    <OperationModal
      title="Opening Hire Purchase"
      description="Bring an agreement from the old system. Enter what was sold and where it stands today; the plan and schedule are worked out for you. No stock is dispatched."
      icon={History}
      onClose={() => !saving && onClose()}
      width="max-w-[1440px]"
    >
      <form onSubmit={submit} className="space-y-6 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <FormSection icon={FileText} title="Customer & Agreement" subtitle="Who the agreement belongs to and when it started.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Customer" required className="md:col-span-2 xl:col-span-5">
              <IconSlot icon={UserRound}>
                <SearchSelect value={form.customer_code} onChange={(value) => setForm({ ...form, customer_code: value })} options={options.customers.map((customer) => ({ value: customer.Code, label: customer.name, description: customerDetail(customer), keywords: customerKeywords(customer) }))} placeholder="Select customer" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Store" required className="xl:col-span-3">
              <IconSlot icon={Warehouse}>
                <SearchSelect value={form.store_id} onChange={(value) => setForm({ ...form, store_id: value })} options={options.stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Agreement date" hint="Original start" required className="xl:col-span-2">
              <IconSlot icon={CalendarDays}>
                <input type="date" value={form.invoice_date} max={form.opening_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value })} className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Old agreement no." className="xl:col-span-2">
              <IconSlot icon={Hash}>
                <input value={form.opening_reference_no} onChange={(event) => setForm({ ...form, opening_reference_no: event.target.value })} placeholder="From old system" className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Primary guarantor" hint="Optional" className="md:col-span-2 xl:col-span-5">
              <IconSlot icon={UserCheck}>
                <SearchSelect value={form.guarantor_1_code} onChange={(value) => setForm({ ...form, guarantor_1_code: value, guarantor_2_code: !value || form.guarantor_2_code === value ? '' : form.guarantor_2_code })} options={options.guarantors.map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder="No guarantor" emptyOption="No guarantor" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Second guarantor" hint="Optional" className="md:col-span-2 xl:col-span-5">
              <IconSlot icon={Users}>
                <SearchSelect value={form.guarantor_2_code} onChange={(value) => setForm({ ...form, guarantor_2_code: value })} options={options.guarantors.filter((guarantor) => guarantor.Code !== form.guarantor_1_code).map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder={form.guarantor_1_code ? 'No second guarantor' : 'Select the primary first'} emptyOption="No second guarantor" searchPlaceholder="Search by name or NIC..." className={iconInputClass} disabled={!form.guarantor_1_code} />
              </IconSlot>
            </Field>
            <Field label="Reference" className="md:col-span-2 xl:col-span-2">
              <IconSlot icon={Tag}>
                <input value={form.reference_no} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} placeholder="Optional" className={iconInputClass} />
              </IconSlot>
            </Field>
          </div>

          {selectedCustomer && (
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><UserRound className="h-4 w-4 text-indigo-500" />{selectedCustomer.name}</span>
              <span className="inline-flex items-center gap-1.5"><Hash className="h-3.5 w-3.5 text-slate-400" />{selectedCustomer.NIC}</span>
              {selectedCustomer.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-slate-400" />{selectedCustomer.phone}</span>}
              {selectedCustomer.address && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{selectedCustomer.address}</span></span>}
            </div>
          )}
        </FormSection>

        <FormSection
          icon={ShoppingCart}
          title="Items"
          subtitle="What the customer took. For records and reports only; stock is not touched."
          bodyClassName="p-0"
          action={<button type="button" onClick={() => setLines([...lines, emptyOpeningLine()])} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-indigo-700 shadow-sm ring-1 ring-inset ring-slate-200 hover:bg-indigo-50"><Plus className="h-3.5 w-3.5" /> Add item</button>}
        >
          <div className={`hidden border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 xl:grid ${openingLineGrid}`}>
            <span className="text-center">#</span>
            <span>Item</span>
            <span>Qty</span>
            <span>Unit price</span>
            <span>Line value</span>
            <span>Serial numbers</span>
            <span className="sr-only">Remove</span>
          </div>
          <div className="divide-y divide-slate-100">
            {lines.map((line, index) => (
              <div key={index} className={`grid gap-3 px-4 py-3 md:grid-cols-2 ${openingLineGrid} xl:items-center`}>
                <div className="hidden xl:flex xl:justify-center"><LineNumber value={index + 1} /></div>
                <LineField label="Item" required className="md:col-span-2 xl:col-span-1">
                  <IconSlot icon={Package}>
                    <SearchSelect value={line.item_code} onChange={(value) => { const item = options.items.find((candidate) => candidate.item_code === value); const unitPrice = String(item?.standard_sales_price || ''); updateLine(index, { item_code: value, unit_price: unitPrice, net_value: String(Number(unitPrice || 0) * Number(line.qty || 1)) }); }} options={options.items.map((item) => ({ value: item.item_code, label: `${item.item_code} - ${item.item_description}` }))} placeholder="Select item" searchPlaceholder="Search by code or description..." className={iconInputClass} />
                  </IconSlot>
                </LineField>
                <LineField label="Qty" required>
                  <input type="number" min="1" value={line.qty} onFocus={(event) => event.target.select()} onChange={(event) => updateLine(index, { qty: event.target.value, net_value: String(Number(line.unit_price || 0) * Number(event.target.value || 0)) })} className={`${fieldClass} text-right tabular-nums`} />
                </LineField>
                <LineField label="Unit price" required>
                  <MoneyInput icon={Banknote} value={line.unit_price} onChange={(value) => updateLine(index, { unit_price: value, net_value: String(Number(value || 0) * Number(line.qty || 0)) })} />
                </LineField>
                <LineField label="Line value" required>
                  <MoneyInput icon={Banknote} value={line.net_value} onChange={(value) => updateLine(index, { net_value: value })} />
                </LineField>
                <LineField label="Serial numbers">
                  <input value={line.serial_numbers} onChange={(event) => updateLine(index, { serial_numbers: event.target.value })} placeholder="Optional, comma separated" className={fieldClass} />
                </LineField>
                <div className="flex justify-end xl:justify-center">
                  <button type="button" onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))} disabled={lines.length === 1} title="Remove item" className="rounded-xl p-2.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:pointer-events-none disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-sm">
            <span className="text-slate-500">{lines.length} {lines.length === 1 ? 'item' : 'items'}</span>
            <span className="font-semibold text-slate-900">HP amount <span className="ml-2 tabular-nums">{money(itemTotal)}</span></span>
          </div>
        </FormSection>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-6">
            <FormSection icon={Percent} title="HP Terms" subtitle="The scheme sets interest, document charge and the monthly installment.">
              <div className="grid gap-4 md:grid-cols-3">
                <Field label="Scheme" required>
                  <IconSlot icon={ScrollText}>
                    <SearchSelect value={form.schema_type} onChange={selectScheme} options={schemeOptions(options.schemas, { editable: false, describe: () => undefined })} placeholder="Select scheme" searchPlaceholder="Search schemes..." className={iconInputClass} />
                  </IconSlot>
                </Field>
                {!customTerms && (
                  <Field label="Penalty % per month" required>
                    <IconSlot icon={AlertTriangle}>
                      <input type="number" step="0.01" min="0" max="100" value={form.penalty_rate} onChange={(event) => setForm({ ...form, penalty_rate: event.target.value })} placeholder={selectedSchema ? String(Number(selectedSchema.PanaltyCharage || 0)) : 'Select a scheme'} className={`${iconInputClass} text-right tabular-nums`} />
                    </IconSlot>
                  </Field>
                )}
                <Field label="Down payment" hint={calculation && !calculation.down_payment_required ? 'Not required' : 'Already collected'}>
                  <IconSlot icon={Wallet}>
                    <input type="number" step="0.01" min="0" value={form.down_payment} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, down_payment: event.target.value })} disabled={calculation ? !calculation.down_payment_required : false} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                  {calculation?.down_payment_required && Math.abs(calculation.recommended_down_payment - downPayment) >= 0.01 && (
                    <button type="button" onClick={() => setForm({ ...form, down_payment: String(calculation.recommended_down_payment) })} className="mt-1.5 text-xs font-semibold text-indigo-700 hover:underline">
                      Use scheme amount {money(calculation.recommended_down_payment)}
                    </button>
                  )}
                </Field>
              </div>
              {customTerms && <CustomSchemeTerms className="mt-4" terms={customTerms} onChange={setSchemeTerms} error={customTermsError} interestOnDocumentCharge={interestOnDoc} />}
              {calculationError && <div className="mt-4"><OperationNotice type="error" popup={false}>{calculationError}</OperationNotice></div>}
            </FormSection>

            <FormSection icon={CalendarClock} title="Position on Opening Date" subtitle="Where the customer stands on the day the agreement enters this system.">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <Field label="Opening date" hint="Books date" required>
                  <IconSlot icon={CalendarDays}>
                    <input type="date" value={form.opening_date} min={form.invoice_date} onChange={(event) => setForm({ ...form, opening_date: event.target.value })} className={iconInputClass} required />
                  </IconSlot>
                </Field>
                <Field label="Installments fully paid" hint={installmentCount ? `of ${installmentCount}` : undefined}>
                  <IconSlot icon={CheckCircle2}>
                    <input type="number" min="0" max={installmentCount || undefined} value={form.paid_count} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, paid_count: event.target.value })} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
                <Field label="Arrears" hint={calculation ? `max ${money(maxArrears)}` : undefined}>
                  <IconSlot icon={AlertTriangle}>
                    <input type="number" step="0.01" min="0" value={form.arrears} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, arrears: event.target.value })} placeholder={calculation ? String(maxArrears) : 'Unpaid overdue'} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
                <Field label="Previous penalty due" hint="Optional">
                  <IconSlot icon={ShieldAlert}>
                    <input type="number" step="0.01" min="0" value={form.previous_penalty} onFocus={(event) => event.target.select()} onChange={(event) => setForm({ ...form, previous_penalty: event.target.value })} className={`${iconInputClass} text-right tabular-nums`} />
                  </IconSlot>
                </Field>
              </div>

              {calculation && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500">{overdueCount} of {installmentCount} installments were due by {shortDate(form.opening_date)}.</span>
                  <button type="button" onClick={() => setForm({ ...form, paid_count: String(overdueCount), arrears: '0' })} className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100">All due paid</button>
                  <button type="button" onClick={() => setForm({ ...form, arrears: '' })} className="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-100">Unpaid since #{Math.min(paidCount + 1, installmentCount)}</button>
                </div>
              )}

              {installments.length > 0 && (
                <div className="mt-4">
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
                    {(['paid', 'partial', 'overdue', 'upcoming'] as const).map((status) => statusCounts[status] > 0 && (
                      <div key={status} className={OPENING_STATUS[status].bar} style={{ width: `${(statusCounts[status] / installments.length) * 100}%` }} />
                    ))}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                    {(['paid', 'partial', 'overdue', 'upcoming'] as const).map((status) => (
                      <span key={status} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${OPENING_STATUS[status].bar}`} />{OPENING_STATUS[status].label} <span className="font-semibold text-slate-900">{statusCounts[status]}</span></span>
                    ))}
                  </div>
                </div>
              )}

              <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
                Arrears stays unpaid on the oldest overdue installments and keeps earning penalty from their original due dates.
                Use <span className="font-semibold">Previous penalty due</span> only for penalty the old system still holds (for example on installments paid late). It is collected first and can be waived.
              </p>
              {inputError && <div className="mt-4"><OperationNotice type="error" popup={false}>{inputError}</OperationNotice></div>}
            </FormSection>

            <FormSection
              icon={Layers}
              title="Repayment Schedule"
              subtitle={rowsEdited ? 'Edited by hand. Changes to the terms no longer update these rows.' : 'Worked out from the terms. Adjust any amount if the old records differ.'}
              bodyClassName="p-0"
              action={rowsEdited ? <button type="button" onClick={regenerate} disabled={!generated} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-indigo-700 shadow-sm ring-1 ring-inset ring-slate-200 hover:bg-indigo-50 disabled:opacity-50"><RotateCcw className="h-3.5 w-3.5" /> Regenerate</button> : undefined}
            >
              {installments.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-slate-500">
                  <Layers className="h-6 w-6 text-slate-300" />
                  Select a scheme and enter the item values to see the schedule.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="w-12 px-4 py-2.5 text-center">#</th>
                        <th className="px-3 py-2.5 text-left">Due date</th>
                        <th className="px-3 py-2.5 text-right">Amount</th>
                        <th className="px-3 py-2.5 text-right">Paid</th>
                        <th className="px-3 py-2.5 text-right">Balance</th>
                        <th className="px-4 py-2.5 text-left">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {installments.map((row, index) => {
                        const status = OPENING_STATUS[rowStatus(row)];
                        return (
                          <tr key={index} className={status.row}>
                            <td className="px-4 py-2 text-center"><LineNumber value={Number(row.instalment_no) || index + 1} /></td>
                            <td className="px-3 py-2"><input type="date" value={row.instalment_date} onChange={(event) => updateInstallment(index, { instalment_date: event.target.value })} className={scheduleInputClass} /></td>
                            <td className="px-3 py-2"><input type="number" step="0.01" min="0.01" value={row.base_amount} onChange={(event) => updateInstallmentAmount(index, 'base_amount', event.target.value)} className={`${scheduleInputClass} text-right tabular-nums`} /></td>
                            <td className="px-3 py-2"><input type="number" step="0.01" min="0" value={row.amount_pay} onChange={(event) => updateInstallmentAmount(index, 'amount_pay', event.target.value)} className={`${scheduleInputClass} text-right tabular-nums`} /></td>
                            <td className="px-3 py-2"><input type="number" step="0.01" min="0" value={row.balance_amount} onChange={(event) => updateInstallmentAmount(index, 'balance_amount', event.target.value)} className={`${scheduleInputClass} text-right tabular-nums`} /></td>
                            <td className="px-4 py-2"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${status.pill}`}>{status.label}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t border-slate-200 bg-slate-50 text-sm font-semibold text-slate-900">
                      <tr>
                        <td className="px-4 py-3" colSpan={2}>Total</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(scheduleTotal)}</td>
                        <td className="px-3 py-3 text-right tabular-nums text-emerald-700">{money(paidTotal)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{money(balanceTotal)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </FormSection>

            <Field label="Opening note">
              <textarea value={form.opening_note} onChange={(event) => setForm({ ...form, opening_note: event.target.value })} rows={2} placeholder="Where these figures came from, e.g. old ledger page or file number" className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
            </Field>
          </div>

          <SummaryCard icon={Calculator} title="Opening Summary" meta={calculation ? `${calculation.no_of_installments} × ${money(calculation.installment_monthly)}` : undefined}>
            <div className="space-y-2.5 px-5 py-4">
              <SummaryRow label="HP amount (items)" value={money(itemTotal)} />
              <SummaryRow label="Down payment" value={calculation?.down_payment_required === false ? 'Not required' : `− ${money(calculation?.down_payment ?? downPayment)}`} />
              {calculation ? (
                <>
                  <SummaryRow label="Principal" value={money(calculation.principal)} />
                  {calculation.interest_on_document_charge && (
                    <>
                      <SummaryRow label="Document charge" value={money(calculation.document_charge)} />
                      <SummaryRow label="Balance + document charge" value={money(calculation.interest_base)} />
                    </>
                  )}
                  <SummaryRow label="Interest" value={money(calculation.interest_amount + calculation.rounding_adjustment)} />
                  {!calculation.interest_on_document_charge && <SummaryRow label={calculation.document_charge_in_capital ? 'Document charge' : 'Document charge (upfront)'} value={money(calculation.document_charge)} />}
                  <div className="pt-1"><SummaryHighlight label="Contract total" value={money(contractTotal)} /></div>
                </>
              ) : (
                <p className="rounded-xl bg-slate-50 px-3 py-3 text-xs text-slate-500">The plan appears once a scheme is selected and items have values.</p>
              )}
            </div>
            <div className="space-y-2.5 border-t border-slate-200 px-5 py-4">
              <SummaryRow label="Paid before opening" value={money(upfront + paidTotal)} tone="emerald" />
              <SummaryRow label="Arrears on opening date" value={money(scheduleArrears)} tone={scheduleArrears > 0 ? 'rose' : undefined} />
              <SummaryRow label="Previous penalty due" value={money(previousPenalty)} tone={previousPenalty > 0 ? 'rose' : undefined} />
              <div className="flex items-center justify-between rounded-xl bg-slate-900 px-4 py-3 text-white">
                <span className="text-sm font-semibold">Opening outstanding</span>
                <span className="text-xl font-bold tabular-nums">{money(balanceTotal)}</span>
              </div>
              {statusCounts.upcoming > 0 && installments.length > 0 && (
                <p className="text-xs text-slate-500">Next due {shortDate(installments.find((row) => rowStatus(row) === 'upcoming')?.instalment_date)} · {statusCounts.upcoming} still to come</p>
              )}
            </div>
          </SummaryCard>
        </div>

        <StickyFormFooter
          blockReason={blockReason}
          readyText={`Ready to create · ${money(balanceTotal)} outstanding${previousPenalty > 0 ? ` + ${money(previousPenalty)} penalty` : ''}`}
          saving={saving}
          savingLabel="Creating..."
          submitLabel="Create Opening HP"
          submitIcon={CheckCircle2}
          onCancel={onClose}
        />
      </form>
    </OperationModal>
  );
}

function AgreementModal({ options, editing, onClose, onCreated }: { options: HpOptions; editing?: AgreementEdit; onClose: () => void; onCreated: (agreement: HpAgreement, message?: string) => void }) {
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
  const [customers, setCustomers] = useState(options.customers);
  const [guarantors, setGuarantors] = useState(options.guarantors);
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
      if (response.data) onCreated(response.data, response.message);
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

  return (
    <>
    <OperationModal
      title={editing ? `Edit Agreement ${editing.agreement.agreement_no}` : 'New Hire Purchase Agreement'}
      description={editing
        ? 'Change any detail of the agreement. Saving reverses the current agreement and posts it again under the same numbers.'
        : 'Stock is dispatched immediately when this contract is posted.'}
      icon={editing ? PencilLine : ScrollText}
      onClose={() => !saving && onClose()}
      width="max-w-[1440px]"
    >
      <form onSubmit={submit} className="space-y-6 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        {editing && (
          <RecordEditPanel
            check={editing.check}
            reason={editReason}
            onReasonChange={setEditReason}
            override={editOverride}
            onOverrideChange={setEditOverride}
            effect="Stock, warranties, the repayment schedule, the down payment and any advance used are reversed and re-posted. A pending down payment cheque is cancelled: enter its details again if it still applies."
          />
        )}

        <FormSection icon={FileText} title="Agreement Details" subtitle="Who is buying, from which store, and when.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Agreement Date" required className="xl:col-span-2">
              <IconSlot icon={CalendarDays}>
                <input type="date" value={form.invoice_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value, instalment_due_date: dueDayFromDate(event.target.value) })} className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Reference" className="xl:col-span-2">
              <IconSlot icon={Hash}>
                <input value={form.reference_no} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} placeholder="Optional" className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Customer" required className="md:col-span-2 xl:col-span-5">
              <div className="flex gap-2">
                <IconSlot icon={UserRound} className="flex-1">
                  <SearchSelect value={form.customer_code} onChange={(value) => setForm({ ...form, customer_code: value, advance_amount: '0' })} options={customers.map((customer) => ({ value: customer.Code, label: customer.name, description: customerDetail(customer), keywords: customerKeywords(customer) }))} placeholder="Select customer" searchPlaceholder="Search by name or NIC..." className={iconInputClass} required />
                </IconSlot>
                <NewPersonButton onClick={() => { setQuickAddTarget('customer'); setQuickAddForm(emptyPersonQuickAdd()); }} title="Add a new customer" />
              </div>
            </Field>
            <Field label="Issue Store" required className="md:col-span-2 xl:col-span-3">
              <IconSlot icon={Warehouse}>
                <SearchSelect value={form.store_id} onChange={(value) => setForm({ ...form, store_id: value })} options={options.stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className={iconInputClass} required />
              </IconSlot>
            </Field>
          </div>

          {selectedCustomer && (
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2 font-semibold text-slate-900">
                <UserRound className="h-4 w-4 text-indigo-500" />
                {selectedCustomer.name}
              </span>
              <span className="inline-flex items-center gap-1.5"><Hash className="h-3.5 w-3.5 text-slate-400" />{selectedCustomer.NIC}</span>
              {selectedCustomer.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-slate-400" />{selectedCustomer.phone}</span>}
              {selectedCustomer.address && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{selectedCustomer.address}</span></span>}
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 sm:ml-auto">
                <Wallet className="h-3.5 w-3.5" />
                Advance {money(selectedCustomer.advance_balance)}
              </span>
            </div>
          )}
        </FormSection>

        <FormSection icon={ShieldCheck} title="Guarantors & Scheme" subtitle="Who backs the contract and how it is repaid.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Primary Guarantor" hint={optionalGuarantors ? 'Optional' : undefined} required={!optionalGuarantors} className="md:col-span-2 xl:col-span-4">
              <div className="flex gap-2">
                <IconSlot icon={UserCheck} className="flex-1">
                  <SearchSelect value={form.guarantor_1_code} onChange={(value) => setForm({ ...form, guarantor_1_code: value, guarantor_2_code: !value || form.guarantor_2_code === value ? '' : form.guarantor_2_code })} options={guarantors.map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder={optionalGuarantors ? 'No guarantor' : 'Select primary guarantor'} emptyOption={optionalGuarantors ? 'No guarantor' : undefined} searchPlaceholder="Search by name or NIC..." className={iconInputClass} required={!optionalGuarantors} />
                </IconSlot>
                <NewPersonButton onClick={() => { setQuickAddTarget('guarantor'); setQuickAddForm(emptyPersonQuickAdd()); }} title="Add a new guarantor" />
              </div>
            </Field>
            <Field label="Second Guarantor" className="xl:col-span-3">
              <IconSlot icon={Users}>
                <SearchSelect value={form.guarantor_2_code} disabled={!form.guarantor_1_code} onChange={(value) => setForm({ ...form, guarantor_2_code: value })} options={guarantors.filter((g) => g.Code !== form.guarantor_1_code).map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} title="Select second guarantor" emptyOption="Not required" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Collector" hint="Optional" className="xl:col-span-2">
              <IconSlot icon={UserCog}>
                <SearchSelect value={form.collector_id} onChange={(value) => setForm({ ...form, collector_id: value })} options={collectors.map((collector) => ({ value: String(collector.id), label: collector.name }))} placeholder="Resolved via route" emptyOption="Resolved via route" searchPlaceholder="Search collectors..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="Scheme" required className="xl:col-span-3">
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
            <Field label="Installment Due Day" required hint="Same day as agreement date" className="xl:col-span-2">
              <IconSlot icon={CalendarClock}>
                <input type="number" min="1" max="31" value={form.instalment_due_date} onChange={(event) => setForm({ ...form, instalment_due_date: event.target.value })} className={`${iconInputClass} tabular-nums`} required />
              </IconSlot>
            </Field>
          </div>

          {customTerms && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/40 px-4 py-3 text-xs text-slate-600">
              <Layers className="h-4 w-4 shrink-0 text-indigo-600" />
              Custom scheme: set this agreement&apos;s terms beside the Agreement Summary below, and watch the amounts update as you type.
            </div>
          )}

          {selectedSchema && !customTerms && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge icon={CalendarClock} tone="indigo">{selectedSchema.NoOfInstallment} installments</Badge>
              <Badge icon={Percent}>Rate {Number(selectedSchema.InstallmentRate)}%{featureEnabled('hp_monthly_interest') ? ' / month' : ''}</Badge>
              <Badge icon={Banknote}>{dpRequired ? `Down payment ${Number(selectedSchema.DownpaymentPrecentage)}%` : 'No down payment'}</Badge>
              <Badge icon={FileText}>
                Document charge{' '}
                {selectedSchema.DocumentChargeType === 'fixed'
                  ? `LKR ${Number(selectedSchema.DocumentChargeAmount || 0).toLocaleString()}`
                  : selectedSchema.DocumentChargeType === 'range'
                  ? 'Tiered range'
                  : `${Number(selectedSchema.DocumentCharagePrecentage)}%`}
                {docInCapital ? '' : ' · upfront'}
              </Badge>
              {collectFirst && <Badge icon={CalendarClock} tone="indigo">1st installment at sale</Badge>}
              <Badge icon={AlertTriangle}>Grace period {selectedSchema.GracePeriodDays} days</Badge>
            </div>
          )}
        </FormSection>

        <FormSection
          icon={ShoppingCart}
          title="Contract Items"
          subtitle={form.store_id ? 'Batch prices and availability come from the selected store.' : 'Select a store to see the items in stock.'}
          action={
            <div className="flex shrink-0 items-center gap-2">
              <ScanInput
                onScan={handleScan}
                disabled={!form.store_id}
                placeholder={form.store_id ? 'Scan barcode + Enter' : 'Select a store to scan'}
                className="w-44 sm:w-64"
              />
              <button type="button" onClick={() => setLines([...lines, emptyLine()])} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700">
                <Plus className="h-4 w-4" /> Add Item
              </button>
            </div>
          }
          bodyClassName="p-0"
        >
          {scanNotice && (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center gap-2 border-b px-5 py-2.5 text-xs font-semibold ${
                scanNotice.type === 'error'
                  ? 'border-rose-100 bg-rose-50 text-rose-700'
                  : 'border-emerald-100 bg-emerald-50 text-emerald-700'
              }`}
            >
              {scanNotice.type === 'error'
                ? <AlertTriangle className="h-4 w-4 shrink-0" />
                : <CheckCircle2 className="h-4 w-4 shrink-0" />}
              {scanNotice.message}
            </div>
          )}

          <LineHeader columns={['Item', 'Batch', 'Qty', 'Unit Price', 'Discount', 'Line Net']} />

          <div className="divide-y divide-slate-100">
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
                <div key={index} className="px-4 py-4 transition hover:bg-slate-50/50">
                  <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 xl:hidden">
                    <LineNumber value={index + 1} />
                    Item line
                  </div>

                  <div className={`grid grid-cols-2 gap-3 md:grid-cols-6 xl:items-start ${lineGridClass}`}>
                    <span className="hidden h-11 items-center justify-center xl:flex">
                      <LineNumber value={index + 1} />
                    </span>
                    <LineField label="Item" required className="col-span-2 md:col-span-4 xl:col-span-1">
                      <IconSlot icon={Package}>
                        <SearchSelect value={line.item_code} onChange={(value) => updateLine(index, { item_code: value, batch_no: '', price_type: 'retail', unit_price: '', serial_numbers: '', seizure_detail_id: '' })} options={options.items.filter((candidate) => candidate.stores.some((stock) => stock.store_id === selectedStore && stock.qty_in_hand > 0)).map((candidate) => ({ value: candidate.item_code, label: `${candidate.item_code} · ${candidate.item_description}`, description: `${candidate.stores.find((stock) => stock.store_id === selectedStore)?.qty_in_hand ?? 0} in stock`, keywords: candidate.barcode, ...(hasSeizedStock(candidate, selectedStore) ? { highlight: true, tag: 'Seized stock' } : {}) }))} placeholder={form.store_id ? 'Select item' : 'Select a store first'} searchPlaceholder="Search by code, description or barcode..." className={iconInputClass} required />
                      </IconSlot>
                    </LineField>
                    <LineField label="Batch" required={Boolean(item?.is_batch)} className="col-span-2 xl:col-span-1">
                      {item?.is_batch ? (
                        <IconSlot icon={Layers}>
                          <SearchSelect value={line.batch_no} onChange={(value) => updateLine(index, { batch_no: value, serial_numbers: '' })} options={batches.map((candidate) => ({ value: candidate.batch_no, label: candidate.batch_no, description: `${money(candidate.sales_price)} · ${candidate.qty_in_hand} left`, ...seizedOption(candidate.seizure_no) }))} placeholder="Select batch" searchPlaceholder="Search batches..." className={iconInputClass} required />
                        </IconSlot>
                      ) : (
                        <div className="flex h-11 items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-400">
                          <Layers className="h-4 w-4" />
                          Not batched
                        </div>
                      )}
                    </LineField>
                    <LineField label="Qty" required className="md:col-span-2 xl:col-span-1">
                      <StockQtyInput value={line.qty} onChange={(value) => updateLine(index, { qty: value })} available={stockKnown ? available : null} className={`${fieldClass} text-center tabular-nums`} required />
                      <span className={`mt-1 block text-center text-[11px] font-medium ${stockKnown && available === 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                        {stockKnown ? `Max ${available}` : ' '}
                      </span>
                    </LineField>
                    <LineField label="Unit Price" className="md:col-span-2 xl:col-span-1">
                      {item?.is_batch ? (
                        <div className="flex h-11 items-center justify-end rounded-xl border border-slate-200 bg-slate-100 px-3.5 text-sm tabular-nums text-slate-600" title="Batch price from the selected store">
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
                    <LineField label="Discount" className="col-span-2 xl:col-span-1">
                      <DiscountInput
                        type={line.discount_type}
                        value={line.discount}
                        onTypeChange={(value) => updateLine(index, { discount_type: value })}
                        onValueChange={(value) => updateLine(index, { discount: value })}
                        hint={lineDiscountRange ? <DiscountRangeHint range={lineDiscountRange} format={money} /> : undefined}
                        warn={Boolean(lineDiscountRange?.exceeded)}
                      />
                    </LineField>
                    <LineField label="Line Net" className="md:col-span-5 xl:col-span-1">
                      <div className="flex h-11 items-center justify-end rounded-xl bg-slate-100 px-3.5 text-base font-bold tabular-nums text-slate-950">
                        {money(lineNet)}
                      </div>
                    </LineField>
                    <div className="flex items-end md:col-span-1 xl:col-span-1 xl:items-start">
                      <button
                        type="button"
                        onClick={() => setLines(lines.filter((_, lineIndex) => lineIndex !== index))}
                        disabled={lines.length === 1}
                        title="Remove line"
                        aria-label={`Remove line ${index + 1}`}
                        className="flex h-11 w-full items-center justify-center rounded-xl border border-slate-200 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {item && (
                    <div className="mt-3 flex flex-wrap gap-2 xl:pl-12">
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
                    <div className="mt-3 max-w-md xl:ml-12">
                      <LineField label="Seized unit">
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
                    <div className="mt-3 xl:ml-12">
                      <SeizedUnitDetails info={seizedUnit.info} resalePrice={seizedUnit.resale_price} compact />
                    </div>
                  )}

                  {item?.is_serialized && (
                    <div className="mt-3 rounded-xl border border-dashed border-indigo-200 bg-indigo-50/40 p-3 xl:ml-12">
                      <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
                        <Barcode className="h-4 w-4 text-indigo-500" />
                        Serial Numbers
                        <span className="font-normal text-slate-500">({selectedSerials.filter(Boolean).length} of {line.qty || 0} selected)</span>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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

          <button
            type="button"
            onClick={() => setLines([...lines, emptyLine()])}
            className="flex w-full items-center justify-center gap-2 border-t border-dashed border-slate-200 py-3 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50/60"
          >
            <Plus className="h-4 w-4" /> Add another item
          </button>
        </FormSection>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-6">
          {customTerms && (
            // Beside the Agreement Summary so the effect of each change is visible.
            <CustomSchemeTerms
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
          <FormSection
            icon={CreditCard}
            title="Payment at Sale"
            subtitle={tenderAmount > 0 || dpRequired
              ? 'Collected now. The rest is split into monthly installments.'
              : 'This scheme takes no payment at sale. The full amount is split into monthly installments.'}
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Header Discount">
                <DiscountInput
                  type={form.discount_type}
                  value={form.discount}
                  onTypeChange={(value) => setForm({ ...form, discount_type: value })}
                  onValueChange={(value) => setForm({ ...form, discount: value })}
                />
              </Field>
              <Field label="Transport">
                <MoneyInput icon={Truck} value={form.transport} onChange={(value) => setForm({ ...form, transport: value })} />
              </Field>
              {dpRequired && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:col-span-2 lg:col-span-3">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600"><Banknote className="h-5 w-5" /></span>
                      <div>
                        <div className="text-sm font-semibold text-slate-800">Down Payment</div>
                        <div className="text-xs text-slate-500">
                          {downPaymentPercent > 0 ? `${downPaymentPercent}% of net items ${money(itemNetAmount)}` : 'Enter the agreed down payment'}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Agreed amount</div>
                      <div className="text-2xl font-bold tabular-nums text-indigo-950">{money(downPayment)}</div>
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Field label="Agreed Down Payment" required hint={downPaymentTouched ? 'Edited' : 'Auto'}>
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
                    <Field label="Customer Paid Today" required className="lg:col-span-2">
                      <div role="radiogroup" className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-white p-1">
                        {DOWN_PAYMENT_MODES.map((mode) => (
                          <button
                            key={mode.value}
                            type="button"
                            role="radio"
                            aria-checked={form.down_payment_mode === mode.value}
                            onClick={() => setForm({ ...form, down_payment_mode: mode.value })}
                            className={`rounded-lg px-2 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-100 ${form.down_payment_mode === mode.value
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
                      <Field label="Amount Received Now" required>
                        <MoneyInput icon={Wallet} value={form.down_payment_received} max={downPayment} onChange={(value) => setForm({ ...form, down_payment_received: value })} required />
                      </Field>
                    ) : (
                      <Field label="Amount Received Now">
                        <IconSlot icon={Wallet}>
                          <input type="text" readOnly value={money(downPaymentReceived)} className={`${iconInputClass} cursor-default bg-slate-100 tabular-nums`} />
                        </IconSlot>
                      </Field>
                    )}
                  </div>
                  <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${downPaymentBalance > 0 ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
                    <span className="font-medium">
                      {downPaymentBalance > 0
                        ? 'Balance to collect later from the agreement'
                        : 'Down payment fully paid today'}
                    </span>
                    <span className="font-bold tabular-nums">
                      {downPaymentBalance > 0 ? money(downPaymentBalance) : money(downPayment)}
                    </span>
                  </div>
                </div>
              )}
              {!docInCapital && calculation && (
                <Field label="Document Charge" required hint={docChargeConfirmed ? 'Received' : 'Confirm when paid'}>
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
                <Field label="1st Installment Payment" required hint={firstInstallmentConfirmed ? 'Received' : calculation ? `Installment ${money(calculation.installment_monthly)}` : undefined}>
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
              {dpRequired && (
                <Field label="Apply Advance" hint={selectedCustomer ? `Avail. ${money(advanceAvailable)}` : undefined}>
                  <MoneyInput icon={Wallet} value={form.advance_amount} max={Math.min(downPaymentReceived + upfrontDocumentCharge, advanceAvailable)} onChange={(value) => setForm({ ...form, advance_amount: value })} />
                </Field>
              )}
              {showPaymentMethod && (
              <Field label="Payment Method" required>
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
                <Field label="Bank Account" required>
                  <IconSlot icon={Landmark}>
                    <SearchSelect value={form.bank_detail_id} onChange={(value) => setForm({ ...form, bank_detail_id: value })} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className={iconInputClass} required />
                  </IconSlot>
                </Field>
              )}
            </div>

            {showPaymentMethod && form.down_payment_method === 'cheque' && tenderAmount > 0 && (
              <div className="mt-5 border-t border-slate-100 pt-5">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <ScrollText className="h-4 w-4 text-indigo-500" />
                  Cheque Details
                </div>
                <ChequeEntryFields
                  banks={options.cheque_banks}
                  value={{ bank_id: form.cheque_bank_id, bank_branch_id: form.cheque_bank_branch_id, cheque_no: form.cheque_no, account_no: form.cheque_account, date: form.cheque_due_date }}
                  onChange={(cheque) => setForm({ ...form, cheque_bank_id: cheque.bank_id, cheque_bank_branch_id: cheque.bank_branch_id, cheque_no: cheque.cheque_no, cheque_account: cheque.account_no, cheque_due_date: cheque.date })}
                />
              </div>
            )}
          </FormSection>
          <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <textarea value={form.agreement_note} onChange={(event) => setForm({ ...form, agreement_note: event.target.value })} rows={1} maxLength={500} placeholder="Note (optional) - prints on the agreement and invoice" aria-label="Agreement note" className="block min-h-[2.5rem] w-full resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          </div>
          </div>

          <SummaryCard
            icon={Calculator}
            title="Agreement Summary"
            meta={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · ${totalUnits} ${totalUnits === 1 ? 'unit' : 'units'}`}
          >
            <div className="space-y-2.5 px-5 py-4">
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
                <div className="space-y-2.5 border-t border-slate-200 px-5 py-4">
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
                <div className="flex items-center justify-between border-t border-indigo-200 bg-indigo-50 px-5 py-4">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-800">
                    <CalendarClock className="h-4 w-4" />
                    Monthly × {calculation.no_of_installments}
                  </span>
                  <span className="text-lg font-bold tabular-nums text-indigo-950">{money(calculation.installment_monthly)}</span>
                </div>
              </>
            ) : calculationError ? (
              <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-5 py-4 text-xs font-medium text-rose-700">
                <Calculator className="mt-px h-4 w-4 shrink-0 text-rose-500" />
                {calculationError}
              </div>
            ) : (
              <div className="flex items-start gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs text-slate-500">
                <Calculator className="mt-px h-4 w-4 shrink-0 text-slate-400" />
                Select a scheme and items to see the installment plan.
              </div>
            )}
            {downPayment > itemNetAmount && itemNetAmount > 0 && (
              <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-5 py-3 text-xs font-medium text-rose-700">
                <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
                Down payment exceeds the net item value.
              </div>
            )}
          </SummaryCard>
        </div>

        <StickyFormFooter
          blockReason={blockReason}
          readyText={`${editing ? 'Ready to save' : 'Ready to post'}${calculation ? ` · ${calculation.no_of_installments} × ${money(calculation.installment_monthly)}` : ''}`}
          saving={saving}
          savingLabel={editing ? 'Saving...' : 'Posting...'}
          submitLabel={editing ? 'Save Changes' : 'Post Agreement'}
          submitIcon={editing ? PencilLine : CheckCircle2}
          onCancel={onClose}
        />
      </form>
    </OperationModal>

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

type AgreementAction = 'convert' | 'return' | 'downpayment' | 'reschedule' | 'seize';

function AgreementDetail({ agreement, canUpdate, canEdit, canReschedule, canSeize, editLoading, onEdit, onClose, onAction, onOpenAgreement }: { agreement: HpAgreement; canUpdate: boolean; canEdit: boolean; canReschedule: boolean; canSeize: boolean; editLoading: boolean; onEdit: () => void; onClose: () => void; onAction: (action: AgreementAction) => void; onOpenAgreement: (id: number) => void }) {
  const downPaymentDue = Number(agreement.down_payment_outstanding || 0);
  const downPaymentAgreed = Number(agreement.down_payment || 0);
  const openSeizure = agreement.seizures?.find((seizure) => seizure.status === 'ordered');
  const isActive = agreement.status === 'active';
  const splits = installmentSplits(agreement);
  const [paymentsFor, setPaymentsFor] = useState<HpInstallment | null>(null);
  return (
    <>
    <OperationModal title={agreement.agreement_no} description={`${agreement.customer_name} · ${agreement.customer_nic}`} onClose={onClose} width="max-w-6xl">
      <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><StatusPill status={agreement.status} />{agreement.is_opening && <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">Opening HP</span>}<div className="flex flex-wrap gap-2"><Link href={`/dashboard/hire-purchase/${agreement.id}/print/agreement`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Printer className="h-4 w-4" /> Agreement</Link><Link href={`/dashboard/hire-purchase/${agreement.id}/print/downpayment`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Printer className="h-4 w-4" /> Down payment</Link><Link href={`/dashboard/hire-purchase/${agreement.id}/print/invoice`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Printer className="h-4 w-4" /> Invoice</Link><Link href={`/dashboard/hire-purchase/${agreement.id}/delivery-order`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"><Truck className="h-4 w-4" /> Delivery Order</Link>{canEdit && agreement.status === 'active' && !agreement.is_opening && <button onClick={onEdit} disabled={editLoading} className="inline-flex items-center gap-2 rounded-xl border border-amber-200 px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"><PencilLine className={`h-4 w-4 ${editLoading ? 'animate-pulse' : ''}`} /> Edit agreement</button>}{canUpdate && agreement.status === 'active' && <><button onClick={() => onAction('convert')} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"><ArrowRightLeft className="h-4 w-4" /> Pay at once</button><button onClick={() => onAction('return')} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700"><RotateCcw className="h-4 w-4" /> Return agreement</button></>}</div></div>
        {isActive && !openSeizure && (canReschedule || canSeize) && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canReschedule && (
              <button onClick={() => onAction('reschedule')} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"><CalendarClock className="h-4 w-4" /> Reschedule balance</button>
            )}
            {canSeize && (
              <button onClick={() => onAction('seize')} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"><ShieldAlert className="h-4 w-4" /> Issue seizing order</button>
            )}
          </div>
        )}
        {openSeizure && (
          <OperationNotice type="warning">
            Seizing order <Link href={seizurePrintPath(openSeizure.seizure_no)} className="font-semibold underline">{openSeizure.seizure_no}</Link> was issued on {shortDate(openSeizure.order_date)}. Collect the goods or cancel the order on the <Link href="/dashboard/hp-seizures" className="font-semibold underline">Seized Items</Link> page.
          </OperationNotice>
        )}
        {(agreement.rescheduled_from || agreement.rescheduled_to) && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3 text-sm text-slate-700">
            {agreement.rescheduled_from && (
              <span>Rescheduled from <button onClick={() => onOpenAgreement(agreement.rescheduled_from!.id)} className="font-semibold text-indigo-700 underline">{agreement.rescheduled_from.agreement_no}</button></span>
            )}
            {agreement.rescheduled_to && (
              <span>Balance moved to <button onClick={() => onOpenAgreement(agreement.rescheduled_to!.id)} className="font-semibold text-indigo-700 underline">{agreement.rescheduled_to.agreement_no}</button></span>
            )}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><OperationMetric label="Contract" value={money(agreement.contract_amount)} /><OperationMetric label="Advance used" value={money(agreement.advance_applied)} tone="emerald" /><OperationMetric label="Down-payment due" value={money(agreement.down_payment_outstanding)} tone={Number(agreement.down_payment_outstanding) ? 'rose' : 'slate'} /><OperationMetric label="Installment outstanding" value={money(agreement.outstanding_amount)} tone="amber" /><OperationMetric label="Monthly target" value={money(agreement.instalment)} tone="indigo" /></div>
        {downPaymentDue > 0 && (
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-rose-200 bg-rose-50/70 px-5 py-4">
            <div>
              <h3 className="flex items-center gap-2 font-bold text-rose-900"><AlertTriangle className="h-4 w-4" /> Down payment balance</h3>
              <div className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
                <span>Agreed <span className="font-semibold tabular-nums text-slate-900">{money(downPaymentAgreed)}</span></span>
                <span>Received <span className="font-semibold tabular-nums text-emerald-700">{money(Math.max(0, downPaymentAgreed - downPaymentDue))}</span></span>
                <span>Remaining <span className="font-bold tabular-nums text-rose-700">{money(downPaymentDue)}</span></span>
              </div>
            </div>
            {canUpdate && agreement.status === 'active' && (
              <button onClick={() => onAction('downpayment')} className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"><Banknote className="h-4 w-4" /> Collect down payment</button>
            )}
          </section>
        )}
        <section><h3 className="mb-3 font-bold text-slate-900">Items</h3><div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Item</th><th className="px-4 py-3">Batch</th><th className="px-4 py-3">Qty</th><th className="px-4 py-3">Value</th></tr></thead><tbody className="divide-y divide-slate-100">{agreement.details.map((detail) => <tr key={detail.id}><td className="px-4 py-3"><div className="font-medium">{detail.item_code}</div><div className="text-xs text-slate-500">{detail.item_description}</div>{(() => { const text = warrantySummary(lineWarranties(agreement.warranties, detail.item_code, detail.serial_numbers, detail.batch_no)); return text ? <div className={`mt-0.5 text-xs font-semibold ${text === 'Warranty cancelled' ? 'text-rose-600' : 'text-emerald-700'}`}>{text}</div> : null; })()}</td><td className="px-4 py-3">{detail.batch_no || '—'}</td><td className="px-4 py-3">{detail.qty}</td><td className="px-4 py-3">{money(detail.net_value)}</td></tr>)}</tbody></table></div></section>
        <section><h3 className="mb-3 font-bold text-slate-900">Repayment schedule</h3><div className="content-scrollbar max-h-80 overflow-auto rounded-xl border border-slate-200"><table className="w-full text-sm"><thead className="sticky top-0 bg-slate-50 text-center text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">No.</th><th className="px-4 py-3">Due</th><th className="px-4 py-3">Target</th><th className="px-4 py-3">Capital</th><th className="px-4 py-3">Interest</th><th className="px-4 py-3">Balance</th><th className="px-4 py-3">Status</th></tr></thead><tbody className="divide-y divide-slate-100 text-center">{agreement.instalments.map((installment) => <tr key={installment.id}><td className="px-4 py-3">#{installment.instalment_no}</td><td className="px-4 py-3">{shortDate(installment.instalment_date)}</td><td className="px-4 py-3">{money(installment.base_amount)}</td><td className="px-4 py-3">{splits ? money(splits.get(installment.id)?.capital) : '—'}</td><td className="px-4 py-3">{splits ? money(splits.get(installment.id)?.interest) : '—'}</td><td className="px-4 py-3 font-semibold">{money(installment.balance_amount)}</td><td className="px-4 py-3"><div className="flex items-center justify-center gap-2"><StatusPill status={installment.status} /><span className="inline-flex h-6 w-6 shrink-0 items-center justify-center">{installment.payments.length > 0 && <button type="button" onClick={() => setPaymentsFor(installment)} title="View payments" className="inline-flex h-6 w-6 items-center justify-center rounded-full border-0 bg-indigo-50 text-indigo-600 outline-none transition hover:bg-indigo-100"><Eye className="h-3.5 w-3.5" /></button>}</span></div></td></tr>)}</tbody></table></div></section>
        {agreement.agreement_note && <section><h3 className="mb-3 font-bold text-slate-900">Note</h3><p className="whitespace-pre-wrap break-words rounded-xl border border-slate-200 px-4 py-3 text-sm text-slate-700">{agreement.agreement_note}</p></section>}
        <section><h3 className="mb-3 font-bold text-slate-900">Agreement timeline</h3><div className="space-y-3">{agreement.histories.map((history) => <div key={history.id} className="flex gap-3 rounded-xl border border-slate-200 p-4"><span className="mt-1 h-2.5 w-2.5 rounded-full bg-indigo-500" /><div><div className="text-sm font-semibold capitalize text-slate-900">{history.event.replaceAll('_', ' ')}</div><div className="text-xs text-slate-500">{shortDate(history.event_date)} · {history.UID}</div>{history.description && <p className="mt-1 text-sm text-slate-600">{history.description}</p>}</div></div>)}</div></section>
      </div>
    </OperationModal>
    {paymentsFor && <InstallmentPaymentsModal installment={paymentsFor} onClose={() => setPaymentsFor(null)} />}
    </>
  );
}

/** Where a payment came from: a GPS-verified field visit (with a Directions link), or a desk/office collection with no location. */
function paymentLocation(payment: HpPayment) {
  const visit = payment.submission?.visit;
  if (!visit) return null;
  const lat = visit.actual_latitude ?? visit.customer_latitude;
  const lng = visit.actual_longitude ?? visit.customer_longitude;
  if (lat == null || lng == null) return null;
  return { lat, lng, distance: visit.distance_from_customer };
}

function InstallmentPaymentsModal({ installment, onClose }: { installment: HpInstallment; onClose: () => void }) {
  return (
    <OperationModal title={`Installment #${installment.instalment_no} payments`} description={`Due ${shortDate(installment.instalment_date)}`} onClose={onClose} width="max-w-2xl">
      <div className="space-y-3 p-6">
        {installment.payments.length === 0 ? (
          <p className="text-sm text-slate-500">No payments recorded yet.</p>
        ) : (
          installment.payments.map((payment) => {
            const location = paymentLocation(payment);
            const reversed = payment.status === 'returned';
            return (
              <div key={payment.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${reversed ? 'border-rose-200 bg-rose-50/40' : 'border-slate-200'}`}>
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`font-semibold ${reversed ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{money(payment.total_amount)}</span>
                    {reversed && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700">Reversed</span>}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">{shortDate(payment.payment_date)} · {paymentReceiptNo(payment)} · <span className="capitalize">{payment.payment_method}</span></div>
                  {reversed && payment.return_reason && <div className="mt-1 text-xs text-rose-700">Reason: {payment.return_reason}</div>}
                </div>
                {location ? (
                  <a href={`https://www.google.com/maps/dir/?api=1&destination=${location.lat},${location.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 underline">
                    <MapPin className="h-3.5 w-3.5" /> Directions
                    {location.distance != null && <span className="font-normal text-slate-400">({Number(location.distance).toFixed(0)}m from customer)</span>}
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">{payment.submission ? 'Location not recorded' : 'Collected at the office'}</span>
                )}
              </div>
            );
          })
        )}
      </div>
    </OperationModal>
  );
}

function AgreementActionModal({ agreement, action, options, onClose, onSaved }: { agreement: HpAgreement; action: 'convert' | 'return'; options: HpOptions; onClose: () => void; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const showPaidInterest = useAuth().featureEnabled('paid_interest_on_pay_at_once');
  const [date, setDate] = useState(today());
  const [discount, setDiscount] = useState('0');
  const installmentOutstanding = Number(agreement.outstanding_amount || 0);
  const downPaymentDue = Number(agreement.down_payment_outstanding || 0);
  // Any unpaid down payment is settled together with the installments.
  const outstanding = Math.round((installmentOutstanding + downPaymentDue) * 100) / 100;
  const [amount, setAmount] = useState(String(outstanding));
  const financedTotal = Number(agreement.due_amount || 0);
  // Interest is spread evenly across the installments, so the unpaid share of the
  // total interest matches the unpaid share of the financed amount.
  const remainingInterest = financedTotal > 0
    ? Math.min(installmentOutstanding, Math.round(installmentOutstanding * (Number(agreement.instalment_amount || 0) / financedTotal) * 100) / 100)
    : 0;
  const balanceWithoutInterest = Math.round((outstanding - remainingInterest) * 100) / 100;
  // Total interest on the agreement; what is not remaining has been paid with the installments so far.
  const totalInterest = Number(agreement.instalment_amount || 0);
  const paidInterest = Math.max(0, Math.round((totalInterest - remainingInterest) * 100) / 100);
  const applyDiscount = (nextDiscount: string) => {
    setDiscount(nextDiscount);
    setAmount(String(Math.max(0, Math.round((outstanding - Number(nextDiscount || 0)) * 100) / 100)));
  };
  const [method, setMethod] = useState('cash');
  const [bankId, setBankId] = useState('');
  const [storeId, setStoreId] = useState(String(agreement.store_id));
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState('0');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cheque, setCheque] = useState({
    bank_id: '',
    bank_branch_id: '',
    cheque_no: '',
    account_no: '',
    date: today(),
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = action === 'convert'
        ? await api.post<HpAgreement>(`/v1/hp/${agreement.id}/pay-at-once`, {
            conversion_date: date,
            amount: Number(amount),
            discount: Number(discount || 0),
            payment_method: method,
            bank_detail_id: bankId ? Number(bankId) : null,
            cheque: method === 'cheque'
              ? {
                  bank_id: Number(cheque.bank_id),
                  bank_branch_id: Number(cheque.bank_branch_id),
                  cheque_no: cheque.cheque_no,
                  account_no: cheque.account_no,
                  due_date: cheque.date,
                }
              : null,
          })
        : await api.post<HpAgreement>(`/v1/hp/${agreement.id}/return`, {
            return_date: date,
            store_id: Number(storeId),
            reason,
            refund_amount: Number(refund || 0),
            refund_method: method,
            bank_detail_id: bankId ? Number(bankId) : null,
          });
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title={action === 'convert' ? 'Pay agreement at once' : 'Return hire purchase agreement'} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <OperationField label={action === 'convert' ? 'Payment date' : 'Return date'} required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        {action === 'convert' ? <>
          <OperationField label="Outstanding balance"><input disabled value={money(outstanding)} className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-2.5" /></OperationField>
          {downPaymentDue > 0 && (
            <p className="-mt-2 text-xs text-rose-600">Includes down payment balance of {money(downPaymentDue)}.</p>
          )}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-4 py-3">
            {showPaidInterest && !agreement.is_opening && (
              <div className="mb-2 space-y-1 border-b border-indigo-100 pb-2 text-xs text-slate-600">
                <div className="flex items-center justify-between gap-3">
                  <span>Total interest</span>
                  <span className="tabular-nums">{money(totalInterest)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-emerald-700">Interest paid</span>
                  <span className="font-semibold tabular-nums text-emerald-700">{money(paidInterest)}</span>
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-medium text-slate-700">Remaining interest</span>
              <span className="font-bold tabular-nums text-indigo-900">{money(remainingInterest)}</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-slate-500">
              <span>Balance without interest</span>
              <span className="tabular-nums">{money(balanceWithoutInterest)}</span>
            </div>
            {agreement.is_opening ? (
              <p className="mt-2 text-xs text-slate-500">Opening agreements have no recorded interest.</p>
            ) : remainingInterest > 0 && (
              <button
                type="button"
                onClick={() => applyDiscount(String(remainingInterest))}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <Percent className="h-3.5 w-3.5" />
                Give remaining interest as discount
              </button>
            )}
          </div>
          <OperationField label="Settlement discount"><input type="number" step="0.01" min="0" value={discount} onChange={(event) => applyDiscount(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
          <OperationField label="Settlement amount" required><input type="number" step="0.01" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        </> : <>
          <OperationField label="Return store" required><SearchSelect value={storeId} onChange={setStoreId} options={options.stores.map((store) => ({ value: String(store.id), label: store.name }))} placeholder="Select store" searchPlaceholder="Search stores..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>
          <OperationField label="Return reason" required><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
          <OperationField label="Customer refund"><input type="number" step="0.01" min="0" value={refund} onChange={(event) => setRefund(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        </>}
        <OperationField label="Payment method" required><select value={method} onChange={(event) => setMethod(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5"><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option>{action === 'convert' && <option value="cheque">Cheque</option>}</select></OperationField>
        {['card', 'bank_transfer'].includes(method) && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>}
        {action === 'convert' && method === 'cheque' && <ChequeEntryFields banks={options.cheque_banks} value={cheque} onChange={setCheque} />}
        <OperationActions saving={saving} submitLabel={action === 'convert' ? 'Pay at once' : 'Post return'} onCancel={onClose} disabled={action === 'return' && !reason} />
      </form>
    </OperationModal>
  );
}

/** Each item's share of the balance being rescheduled (same split as the server; the last line takes the remainder). */
function rescheduleLineValues(details: HpAgreement['details'], balance: number): number[] {
  const total = details.reduce((sum, detail) => sum + Number(detail.net_value || 0), 0);
  let allocated = 0;
  return details.map((detail, index) => {
    const value = index === details.length - 1
      ? Math.round((balance - allocated) * 100) / 100
      : Math.round((total > 0 ? balance * Number(detail.net_value || 0) / total : balance / details.length) * 100) / 100;
    allocated = Math.round((allocated + value) * 100) / 100;
    return value;
  });
}

/**
 * Reschedule: the HP form opened with the agreement's values. The remaining balance is financed
 * again under the chosen scheme on a new linked agreement (smaller installments); this agreement
 * closes as "rescheduled". Customer and goods stay the same, so only the terms are editable.
 */
function RescheduleModal({ agreement, options, onClose, onSaved }: { agreement: HpAgreement; options: HpOptions; onClose: () => void; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const { featureEnabled } = useAuth();
  const optionalGuarantors = featureEnabled('optional_guarantors');
  const [date, setDate] = useState(today());
  const [schemaType, setSchemaType] = useState(agreement.schema_type);
  const [dueDay, setDueDay] = useState(String(agreement.instalment_due_date || dueDayFromDate(today())));
  const [guarantor1, setGuarantor1] = useState(agreement.guarantor_1_code || '');
  const [guarantor2, setGuarantor2] = useState(agreement.guarantor_2_code || '');
  const [reason, setReason] = useState('');
  const selectedSchema = options.schemas.find((schema) => schema.SchemaType === schemaType);
  const isCustom = Boolean(selectedSchema?.is_custom);
  // Starts from the agreement being rescheduled; another scheme brings its own default.
  const interestOnDoc = useInterestOnDocumentCharge(selectedSchema, agreement.interest_on_document_charge);
  const [terms, setTerms] = useState<HpSchemeTerms | null>(() => {
    if (!selectedSchema?.is_custom) return null;
    return termsFromAgreement(agreement, schemeTermsFrom(selectedSchema));
  });
  const termsError = isCustom && terms ? schemeTermsError(terms) : null;
  const [preview, setPreview] = useState<ReschedulePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schemePayload = isCustom && terms && !termsError ? schemeTermsPayload(terms) : null;
  const schemeKey = JSON.stringify(schemePayload);

  const installmentOutstanding = Number(agreement.outstanding_amount || 0);
  const downPaymentDue = Number(agreement.down_payment_outstanding || 0);
  const balance = preview?.balance ?? Math.round((installmentOutstanding + downPaymentDue) * 100) / 100;
  const details = agreement.details.filter((detail) => detail.qty - detail.returned_qty > 0);
  const lineValues = rescheduleLineValues(details, balance);
  const guarantorName = (code: string) => options.guarantors.find((guarantor) => guarantor.Code === code)?.name;
  const calc = preview?.calculation;
  const currentInstallment = Number(agreement.instalment || 0);
  const paidInstallments = agreement.instalments.filter((installment) => installment.status === 'paid').length;

  useEffect(() => {
    if (!schemaType || termsError) return;
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.post<ReschedulePreview>(`/v1/hp/${agreement.id}/reschedule/preview`, {
          schema_type: schemaType,
          scheme: JSON.parse(schemeKey),
          interest_on_document_charge: interestOnDoc.payload,
        });
        setPreview(response.data || null);
        setPreviewError(null);
      } catch (loadError) {
        setPreview(null);
        setPreviewError(getApiErrorMessage(loadError, 'Could not calculate the new installment plan.'));
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [agreement.id, schemaType, schemeKey, termsError, interestOnDoc.payload]);

  function chooseScheme(value: string) {
    setSchemaType(value);
    setPreview(null);
    const schema = options.schemas.find((item) => item.SchemaType === value);
    setTerms(schema?.is_custom ? schemeTermsFrom(schema) : null);
    interestOnDoc.reset();
  }

  const blockReason = !date
    ? 'Enter the reschedule date.'
    : !schemaType
      ? 'Select the new scheme.'
      : !optionalGuarantors && !guarantor1
        ? 'Select the primary guarantor.'
        : !dueDay || Number(dueDay) < 1 || Number(dueDay) > 31
          ? 'Enter an installment due day from 1 to 31.'
          : termsError
            ?? (previewError || (!calc ? 'Calculating the new installment plan...' : null))
            ?? (reason.trim().length < 3 ? 'Enter the reason for the reschedule.' : null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (blockReason) return;
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<HpAgreement>(`/v1/hp/${agreement.id}/reschedule`, {
        invoice_date: date,
        schema_type: schemaType,
        scheme: schemePayload,
        interest_on_document_charge: interestOnDoc.payload,
        instalment_due_date: Number(dueDay),
        guarantor_1_code: guarantor1 || null,
        guarantor_2_code: guarantor1 && guarantor2 ? guarantor2 : null,
        reason: reason.trim(),
      });
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal
      title={`Reschedule ${agreement.agreement_no}`}
      description="The remaining balance becomes a new agreement with new installments. This agreement closes as rescheduled; the goods stay with the customer and no stock moves."
      icon={CalendarClock}
      onClose={() => !saving && onClose()}
      width="max-w-[1440px]"
    >
      <form onSubmit={submit} className="space-y-6 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}

        <FormSection icon={FileText} title="Agreement Details" subtitle="Same customer and store as the current agreement.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Reschedule Date" required className="xl:col-span-2">
              <IconSlot icon={CalendarDays}>
                <input type="date" value={date} onChange={(event) => { setDate(event.target.value); setDueDay(dueDayFromDate(event.target.value)); }} className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Replaces Agreement" className="xl:col-span-3">
              <IconSlot icon={Hash}>
                <input value={agreement.agreement_no} disabled className={`${iconInputClass} bg-slate-100`} />
              </IconSlot>
            </Field>
            <Field label="Customer" className="md:col-span-2 xl:col-span-4">
              <IconSlot icon={UserRound}>
                <input value={`${agreement.customer_name} · ${agreement.customer_code}`} disabled className={`${iconInputClass} bg-slate-100`} />
              </IconSlot>
            </Field>
            <Field label="Store" className="md:col-span-2 xl:col-span-3">
              <IconSlot icon={Warehouse}>
                <input value={options.stores.find((store) => store.id === agreement.store_id)?.name ?? '—'} disabled className={`${iconInputClass} bg-slate-100`} />
              </IconSlot>
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><UserRound className="h-4 w-4 text-indigo-500" />{agreement.customer_name}</span>
            {agreement.customer_nic && <span className="inline-flex items-center gap-1.5"><Hash className="h-3.5 w-3.5 text-slate-400" />{agreement.customer_nic}</span>}
            {agreement.customer_phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-slate-400" />{agreement.customer_phone}</span>}
            {agreement.customer_address && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{agreement.customer_address}</span></span>}
          </div>
        </FormSection>

        <FormSection icon={ShieldCheck} title="Guarantors & Scheme" subtitle="Who backs the new agreement and how the balance is repaid.">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
            <Field label="Primary Guarantor" hint={optionalGuarantors ? 'Optional' : undefined} required={!optionalGuarantors} className="md:col-span-2 xl:col-span-4">
              <IconSlot icon={UserCheck}>
                <SearchSelect value={guarantor1} onChange={(value) => { setGuarantor1(value); if (!value || guarantor2 === value) setGuarantor2(''); }} options={options.guarantors.map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} placeholder={optionalGuarantors ? 'No guarantor' : 'Select primary guarantor'} emptyOption={optionalGuarantors ? 'No guarantor' : undefined} searchPlaceholder="Search by name or NIC..." className={iconInputClass} required={!optionalGuarantors} />
              </IconSlot>
            </Field>
            <Field label="Second Guarantor" className="xl:col-span-3">
              <IconSlot icon={Users}>
                <SearchSelect value={guarantor2} disabled={!guarantor1} onChange={setGuarantor2} options={options.guarantors.filter((guarantor) => guarantor.Code !== guarantor1).map((guarantor) => ({ value: guarantor.Code, label: guarantor.name, description: guarantor.NIC }))} title="Select second guarantor" emptyOption="Not required" searchPlaceholder="Search by name or NIC..." className={iconInputClass} />
              </IconSlot>
            </Field>
            <Field label="New Scheme" required className="xl:col-span-3">
              <IconSlot icon={Layers}>
                <SearchSelect value={schemaType} onChange={chooseScheme} options={schemeOptions(options.schemas)} placeholder="Select scheme" searchPlaceholder="Search schemes..." className={iconInputClass} required />
              </IconSlot>
            </Field>
            <Field label="Installment Due Day" required className="xl:col-span-2">
              <IconSlot icon={CalendarClock}>
                <input type="number" min="1" max="31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} className={`${iconInputClass} tabular-nums`} required />
              </IconSlot>
            </Field>
          </div>
          {selectedSchema && !isCustom && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge icon={CalendarClock} tone="indigo">{selectedSchema.NoOfInstallment} installments</Badge>
              <Badge icon={Percent}>Rate {Number(selectedSchema.InstallmentRate)}%{featureEnabled('hp_monthly_interest') ? ' / month' : ''}</Badge>
              <Badge icon={FileText}>
                Document charge{' '}
                {selectedSchema.DocumentChargeType === 'fixed'
                  ? `LKR ${Number(selectedSchema.DocumentChargeAmount || 0).toLocaleString()}`
                  : selectedSchema.DocumentChargeType === 'range'
                    ? 'Tiered range'
                    : `${Number(selectedSchema.DocumentCharagePrecentage)}%`}
              </Badge>
              <Badge icon={Banknote}>No down payment on a reschedule</Badge>
            </div>
          )}
          {(agreement.guarantor_1_code !== (guarantor1 || null) || (agreement.guarantor_2_code || '') !== guarantor2) && (
            <p className="mt-3 text-xs text-amber-700">
              Guarantors changed from {[agreement.guarantor_1_code, agreement.guarantor_2_code].filter(Boolean).map((code) => guarantorName(code!) || code).join(', ') || 'none'}.
            </p>
          )}
        </FormSection>

        <FormSection icon={ShoppingCart} title="Contract Items" subtitle="The goods stay with the customer. Each item carries its share of the remaining balance." bodyClassName="p-0">
          <div className="content-scrollbar overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Item</th>
                  <th className="px-5 py-3">Batch / serials</th>
                  <th className="px-5 py-3 text-right">Qty</th>
                  <th className="px-5 py-3 text-right">Original value</th>
                  <th className="px-5 py-3 text-right">Rescheduled value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {details.map((detail, index) => (
                  <tr key={detail.id}>
                    <td className="px-5 py-3"><div className="font-medium text-slate-900">{detail.item_code}</div><div className="text-xs text-slate-500">{detail.item_description}</div></td>
                    <td className="px-5 py-3 text-slate-600">{[detail.batch_no, ...(detail.serial_numbers || [])].filter(Boolean).join(', ') || '—'}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{detail.qty - detail.returned_qty}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-slate-500">{money(detail.net_value)}</td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums text-slate-900">{money(lineValues[index])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FormSection>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-6">
            {isCustom && terms && <CustomSchemeTerms className="shadow-sm" terms={terms} onChange={setTerms} error={termsError} interestOnDocumentCharge={interestOnDoc} />}
            <FormSection icon={Wallet} title="Current Agreement" subtitle="What the customer has paid and still owes.">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <OperationMetric label="Contract" value={money(agreement.contract_amount)} />
                <OperationMetric label="Paid so far" value={money(agreement.paid_amount)} tone="emerald" help={`${paidInstallments} of ${agreement.instalments.length} installments paid`} />
                <OperationMetric label="Installments unpaid" value={money(installmentOutstanding)} tone="amber" />
                <OperationMetric label="Current installment" value={money(currentInstallment)} tone="indigo" />
              </div>
              {downPaymentDue > 0 && (
                <p className="mt-3 text-xs text-slate-600">Includes unpaid down payment of <span className="font-semibold text-rose-700">{money(downPaymentDue)}</span>.</p>
              )}
              {preview && preview.unpaid_penalty > 0 && (
                <div className="mt-3"><OperationNotice type="warning">Late charges of {money(preview.unpaid_penalty)} are not carried to the new agreement. Collect or waive them first if needed.</OperationNotice></div>
              )}
              <div className="mt-4">
                <Field label="Reason for reschedule" required>
                  <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="e.g. Customer cannot pay the current installment" className={fieldClass} required />
                </Field>
              </div>
            </FormSection>
          </div>

          <SummaryCard icon={Calculator} title="New Agreement Summary" meta={`${details.length} ${details.length === 1 ? 'line' : 'lines'}`}>
            <div className="space-y-2.5 px-5 py-4">
              <SummaryRow label="Installments unpaid" value={money(installmentOutstanding)} />
              {downPaymentDue > 0 && <SummaryRow label="Down payment unpaid" value={money(downPaymentDue)} />}
              <SummaryHighlight label="Balance to reschedule" value={money(balance)} />
            </div>
            {calc ? (
              <>
                <div className="space-y-2.5 border-t border-slate-200 px-5 py-4">
                  {calc.interest_on_document_charge && (
                    <>
                      <SummaryRow label="Document charge" value={money(calc.document_charge)} />
                      <SummaryRow label="Balance + document charge" value={money(calc.interest_base)} />
                    </>
                  )}
                  <SummaryRow label="Interest" value={money(calc.interest_amount)} />
                  {!calc.interest_on_document_charge && <SummaryRow label="Document charge" value={money(calc.document_charge_in_capital ? calc.document_charge : 0)} />}
                  {Number(calc.rounding_adjustment || 0) > 0 && <SummaryRow label="Installment round-up" value={`+ ${money(calc.rounding_adjustment)}`} tone="rose" />}
                  <SummaryRow label="New HP value" value={money(calc.gross_hp_amount)} />
                </div>
                <div className="flex items-center justify-between border-t border-indigo-200 bg-indigo-50 px-5 py-4">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-800"><CalendarClock className="h-4 w-4" />Monthly × {calc.no_of_installments}</span>
                  <span className="text-lg font-bold tabular-nums text-indigo-950">{money(calc.installment_monthly)}</span>
                </div>
                {currentInstallment > 0 && (
                  <div className="border-t border-slate-200 px-5 py-3 text-xs text-slate-500">
                    Was {money(currentInstallment)} a month
                    {calc.installment_monthly < currentInstallment && <span className="font-semibold text-emerald-700"> · {money(currentInstallment - calc.installment_monthly)} less</span>}
                  </div>
                )}
              </>
            ) : previewError ? (
              <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-5 py-4 text-xs font-medium text-rose-700">
                <Calculator className="mt-px h-4 w-4 shrink-0 text-rose-500" />
                {previewError}
              </div>
            ) : (
              <div className="flex items-start gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs text-slate-500">
                <Calculator className="mt-px h-4 w-4 shrink-0 text-slate-400" />
                Calculating the new installment plan...
              </div>
            )}
          </SummaryCard>
        </div>

        <StickyFormFooter
          blockReason={blockReason}
          readyText={`Ready to reschedule${calc ? ` · ${calc.no_of_installments} × ${money(calc.installment_monthly)}` : ''}`}
          saving={saving}
          savingLabel="Rescheduling..."
          submitLabel="Reschedule Agreement"
          submitIcon={CalendarClock}
          onCancel={onClose}
        />
      </form>
    </OperationModal>
  );
}

function DownPaymentModal({ agreement, options, onClose, onSaved }: { agreement: HpAgreement; options: HpOptions; onClose: () => void; onSaved: (agreement: HpAgreement, message?: string) => void }) {
  const balance = Number(agreement.down_payment_outstanding || 0);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState(String(balance));
  const [method, setMethod] = useState('cash');
  const [bankId, setBankId] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cheque, setCheque] = useState({ bank_id: '', bank_branch_id: '', cheque_no: '', account_no: '', date: today() });
  const value = Number(amount || 0);
  const remaining = Math.max(0, Math.round((balance - value) * 100) / 100);
  const invalid = value <= 0 || value > balance + 0.009;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<HpAgreement>(`/v1/hp/${agreement.id}/down-payment`, {
        payment_date: date,
        amount: value,
        payment_method: method,
        bank_detail_id: bankId ? Number(bankId) : null,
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
      if (response.data) onSaved(response.data, response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <OperationModal title="Collect down payment balance" description={`${agreement.agreement_no} · ${agreement.customer_name}`} onClose={onClose} width="max-w-xl">
      <form onSubmit={submit} className="space-y-4 p-6">
        {error && <OperationNotice type="error">{error}</OperationNotice>}
        <div className="grid grid-cols-3 gap-3 rounded-xl border border-rose-100 bg-rose-50/60 px-4 py-3 text-sm">
          <div><div className="text-xs text-slate-500">Agreed</div><div className="font-semibold tabular-nums">{money(agreement.down_payment)}</div></div>
          <div><div className="text-xs text-slate-500">Balance due</div><div className="font-bold tabular-nums text-rose-700">{money(balance)}</div></div>
          <div><div className="text-xs text-slate-500">After this</div><div className="font-semibold tabular-nums">{money(remaining)}</div></div>
        </div>
        <OperationField label="Payment date" required><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        <OperationField label="Amount received" required>
          <input type="number" step="0.01" min="0" max={balance} value={amount} onChange={(event) => setAmount(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" />
          {value > balance + 0.009 && <p className="mt-1 text-xs text-rose-600">Cannot exceed the balance of {money(balance)}.</p>}
        </OperationField>
        <OperationField label="Payment method" required><select value={method} onChange={(event) => { setMethod(event.target.value); if (['card', 'bank_transfer'].includes(event.target.value) && !bankId) setBankId(options.bank_accounts[0]?.id?.toString() || ''); }} className="w-full rounded-xl border border-slate-200 px-3 py-2.5"><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option></select></OperationField>
        {['card', 'bank_transfer'].includes(method) && <OperationField label="Bank account" required><SearchSelect value={bankId} onChange={setBankId} options={options.bank_accounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no }))} placeholder="Select account" searchPlaceholder="Search bank accounts..." className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5" /></OperationField>}
        {method === 'cheque' && <ChequeEntryFields banks={options.cheque_banks} value={cheque} onChange={setCheque} />}
        <OperationField label="Note"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></OperationField>
        <OperationActions saving={saving} submitLabel="Collect payment" onCancel={onClose} disabled={invalid} />
      </form>
    </OperationModal>
  );
}

function NewPersonButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
    >
      <UserPlus className="h-4 w-4" />
      New
    </button>
  );
}

function paymentMethodIcon(method: string): LucideIcon {
  if (method === 'card') return CreditCard;
  if (method === 'bank_transfer') return Landmark;
  if (method === 'cheque') return ScrollText;
  return Banknote;
}
