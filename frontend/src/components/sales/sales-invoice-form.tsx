'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Barcode,
  Boxes,
  Calculator,
  CalendarDays,
  CheckCircle2,
  CreditCard,
  Hash,
  Landmark,
  Layers,
  MapPin,
  Package,
  PencilLine,
  Printer,
  ReceiptText,
  ScrollText,
  StickyNote,
  Tag,
  Trash2,
  UserCheck,
  UserPlus,
  UserRound,
  Wallet,
  Warehouse,
} from 'lucide-react';
import {
  OperationActions,
  OperationField,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { customerDetail, customerKeywords } from '@/lib/customer-search';
import { useAuth } from '@/lib/auth-context';
import {
  formatCurrency,
  parseSerialNumbers,
  StockBatch,
  StockItem,
} from '@/lib/inventory';
import { dateInputValue, numeric } from '@/lib/purchases';
import { SalesCustomer, SalesInvoice } from '@/lib/sales';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { RecordEditPanel } from '@/components/record-edit-panel';
import { type RecordEditCheck, restoreSoldStock } from '@/lib/record-edit';
import { CustomerAccountSummary } from '@/components/customer-account-summary';
import { MobileInput } from '@/components/mobile-input';
import { NicInput } from '@/components/nic-input';
import { CustomerAreaRouteFields } from '@/components/customer-area-route-fields';
import { SearchSelect, type SearchSelectLoader } from '@/components/search-select';
import { OtherBranchStock } from '@/components/stock/other-branch-stock';
import { ScanInput } from '@/components/scan-input';
import { StockQtyInput } from '@/components/stock-qty-input';
import { WarrantyLineBadge } from '@/components/warranty-line-badge';
import { SeizedLineBadge } from '@/components/hp/seized-line-badge';
import {
  hasSeizedStock,
  lineSeizedUnit,
  lineSeizureNos,
  seizedOption,
  seizedUnitLabel,
  storeSeizedUnits,
} from '@/lib/hp-seizures';
import { SeizedUnitDetails } from '@/components/hp/seized-unit-details';
import { findItemByScan } from '@/lib/barcode';
import { NO_NIC_CONFIRM, nicConfirmMessage, nicError, normalizeNic } from '@/lib/nic';
import {
  Badge,
  DiscountInput,
  DiscountRangeHint,
  type DiscountType,
  Field,
  fieldClass,
  IconSlot,
  iconInputClass,
  LineField,
  LineHeader,
  LineNumber,
  MoneyInput,
  SummaryCard,
  SummaryHighlight,
  SummaryRow,
  StickyFormFooter,
  FormGroup,
  FormPanel,
  ItemsToolbar,
  pageLineGridClass,
  pageLineLabelClass,
  QuickAddButton,
} from '@/components/invoice-form-ui';
import { FormPage, FormPageBody, formPageFormClass, useLeaveGuard } from '@/components/form-page';
import type { SalesFormOptions } from '@/lib/sales-options';
import { confirmFromText, useConfirm } from '@/components/confirm-dialog';
import { PriceTypeToggle } from '@/components/price-type-toggle';
import { batchPrice, discountRange, maximumUnitPrice, standardPrice, tierIssue, type PriceType } from '@/lib/wholesale';

export interface SalesInvoiceEdit { invoice: SalesInvoice; check: RecordEditCheck }

type BatchPricingMode = 'batch' | 'average' | 'last';

interface SaleLineForm {
  key: number;
  item_code: string;
  batch_no: string;
  qty: string;
  pricing_mode: BatchPricingMode;
  price_type: PriceType;
  unit_price: string;
  discount: string;
  discount_type: DiscountType;
  serial_numbers: string;
  /** Repossessed unit sold on this line (plain items pick it; batch / serial units are found automatically). */
  seizure_detail_id: string;
}

interface SaleForm {
  invoice_date: string;
  reference_no: string;
  invoice_note: string;
  customer_code: string;
  store_id: string;
  salesman_id: string;
  discount: string;
  discount_type: DiscountType;
  advance_amount: string;
  cash_payment: string;
  card_payment: string;
  cheque_payment: string;
  bank_transfer: string;
  bank_detail_id: string;
  cheque_bank_id: string;
  cheque_bank_branch_id: string;
  cheque_no: string;
  cheque_account_no: string;
  cheque_due_date: string;
  items: SaleLineForm[];
}

interface CustomerQuickAddForm {
  name: string;
  NIC: string;
  phone: string;
  address: string;
  area_id: string;
  route_id: string;
}

let saleLineKey = 1;

function blankLine(): SaleLineForm {
  return {
    key: saleLineKey++,
    item_code: '',
    batch_no: '',
    qty: '1',
    pricing_mode: 'batch',
    price_type: 'retail',
    unit_price: '',
    discount: '0',
    discount_type: 'amount',
    serial_numbers: '',
    seizure_detail_id: '',
  };
}

function customerOption(customer: SalesCustomer) {
  return {
    value: customer.Code,
    label: `${customer.Code} - ${customer.name}`,
    description: customerDetail(customer),
    keywords: customerKeywords(customer),
  };
}

function blankForm(): SaleForm {
  return {
    invoice_date: dateInputValue(),
    reference_no: '',
    invoice_note: '',
    customer_code: '',
    store_id: '',
    salesman_id: '',
    discount: '0',
    discount_type: 'amount',
    advance_amount: '0',
    cash_payment: '0',
    card_payment: '0',
    cheque_payment: '0',
    bank_transfer: '0',
    bank_detail_id: '',
    cheque_bank_id: '',
    cheque_bank_branch_id: '',
    cheque_no: '',
    cheque_account_no: '',
    cheque_due_date: '',
    items: [blankLine()],
  };
}

function blankCustomerQuickAdd(): CustomerQuickAddForm {
  return {
    name: '',
    NIC: '',
    phone: '',
    address: '',
    area_id: '',
    route_id: '',
  };
}

function getAvailableBatches(item: StockItem | undefined, storeId: string): StockBatch[] {
  if (!item?.is_batch || !storeId) return [];

  return item.batches
    .filter((candidate) => candidate.store_id === Number(storeId) && candidate.qty_in_hand > 0)
    .sort((left, right) => left.id - right.id);
}

/** Stock of an item in the chosen store (or across all stores before a store is picked). */
function storeQty(item: StockItem, storeId: string): number {
  if (!storeId) return item.total_qty;
  return item.stores.find((store) => store.store_id === Number(storeId))?.qty_in_hand ?? 0;
}

function getDefaultPricingMode(item: StockItem | undefined): BatchPricingMode {
  return item?.is_batch
    ? ((item.default_batch_price_mode as BatchPricingMode | undefined) ?? 'batch')
    : 'batch';
}

function pricingModeLabel(mode: BatchPricingMode): string {
  if (mode === 'average') return 'Average price';
  if (mode === 'last') return 'Last price';
  return 'Batch price';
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

function discountAmount(baseAmount: number, value: string, type: DiscountType): number {
  const discountValue = numeric(value);

  if (discountValue <= 0) return 0;
  if (type === 'percent') {
    return Math.min(baseAmount, (baseAmount * discountValue) / 100);
  }

  return Math.min(baseAmount, discountValue);
}

function toMoneyInput(value: number): string {
  return Number.isFinite(value) && value > 0 ? value.toFixed(2) : '';
}

function resolveBatchUnitPrice(
  item: StockItem | undefined,
  storeId: string,
  batchNo: string,
  pricingMode: BatchPricingMode,
  priceType: PriceType = 'retail'
): string {
  if (!item) return '';

  const fallback = standardPrice(item, priceType);

  if (!item.is_batch) {
    return toMoneyInput(fallback);
  }

  const batches = getAvailableBatches(item, storeId);
  if (batches.length === 0) {
    return toMoneyInput(fallback);
  }

  // A seized (repossessed) batch always sells at its own resale price, whatever the pricing mode.
  const seizedBatch = batches.find((candidate) => candidate.batch_no === batchNo && candidate.seizure_no);
  if (seizedBatch) {
    return toMoneyInput(batchPrice(seizedBatch, priceType));
  }

  if (pricingMode === 'average') {
    const totalQty = batches.reduce((sum, batch) => sum + batch.qty_in_hand, 0);
    if (totalQty <= 0) {
      return toMoneyInput(batches[0] ? batchPrice(batches[0], priceType) : fallback);
    }

    const weightedAverage = batches.reduce(
      (sum, batch) => sum + batchPrice(batch, priceType) * batch.qty_in_hand,
      0
    ) / totalQty;

    return toMoneyInput(weightedAverage);
  }

  if (pricingMode === 'last') {
    const latestBatch = [...batches].sort((left, right) => right.id - left.id)[0];
    return toMoneyInput(latestBatch ? batchPrice(latestBatch, priceType) : fallback);
  }

  const selectedBatch = batches.find((candidate) => candidate.batch_no === batchNo) ?? batches[0];
  return toMoneyInput(selectedBatch ? batchPrice(selectedBatch, priceType) : fallback);
}

/** Puts an item on a line the same way for the item picker and the barcode scanner. */
function selectItemOnLine(
  line: SaleLineForm,
  itemCode: string,
  item: StockItem | undefined,
  storeId: string,
  batchNo: string
): SaleLineForm {
  const pricingMode = getDefaultPricingMode(item);

  return {
    ...line,
    item_code: itemCode,
    batch_no: item?.is_batch ? batchNo : '',
    pricing_mode: pricingMode,
    price_type: 'retail',
    unit_price: resolveBatchUnitPrice(item, storeId, batchNo, pricingMode),
    serial_numbers: '',
    seizure_detail_id: '',
  };
}

type ScanOutcome = { type: 'success' | 'error'; message: string };

/**
 * Applies one scanned item to the draft invoice (never saves it, never moves stock):
 * adds 1 to a line of the same item/batch whose price and discount were not changed by hand,
 * otherwise starts a new line on the first batch that still has stock left in the store.
 */
function applyScanToForm(form: SaleForm, item: StockItem): { form: SaleForm; outcome: ScanOutcome } {
  const label = `${item.item_code} - ${item.item_description}`;
  const serialHint = item.is_serialized ? ' Select the serial number for the new unit.' : '';

  if (!form.store_id) {
    return { form, outcome: { type: 'error', message: 'Select the store before scanning items.' } };
  }

  if (storeQty(item, form.store_id) <= 0) {
    return { form, outcome: { type: 'error', message: `${label} is out of stock in this store.` } };
  }

  const batches = getAvailableBatches(item, form.store_id);
  const remaining = (batchNo: string) => {
    const onHand = item.is_batch
      ? batches.find((candidate) => candidate.batch_no === batchNo)?.qty_in_hand ?? 0
      : storeQty(item, form.store_id);
    const used = form.items
      .filter((line) => line.item_code === item.item_code && (!item.is_batch || line.batch_no === batchNo))
      .reduce((sum, line) => sum + numeric(line.qty), 0);

    return onHand - used;
  };

  const defaultMode = getDefaultPricingMode(item);
  const mergeLine = form.items.find((line) =>
    line.item_code === item.item_code
    && line.pricing_mode === defaultMode
    && line.price_type === 'retail'
    && numeric(line.discount) <= 0
    && numeric(line.unit_price) === numeric(resolveBatchUnitPrice(item, form.store_id, line.batch_no, defaultMode))
    && remaining(line.batch_no) > 0
  );

  if (mergeLine) {
    const qty = numeric(mergeLine.qty) + 1;
    return {
      form: {
        ...form,
        items: form.items.map((line) => (line.key === mergeLine.key ? { ...line, qty: String(qty) } : line)),
      },
      outcome: { type: 'success', message: `${label}: quantity is now ${qty}.${serialHint}` },
    };
  }

  const batchNo = item.is_batch
    ? batches.find((candidate) => remaining(candidate.batch_no) > 0)?.batch_no
    : remaining('') > 0 ? '' : undefined;

  if (batchNo === undefined) {
    return { form, outcome: { type: 'error', message: `No more stock of ${label} left in this store for this invoice.` } };
  }

  const blank = form.items.find((line) => !line.item_code);
  const newLine = {
    ...selectItemOnLine(blank ?? blankLine(), item.item_code, item, form.store_id, batchNo),
    qty: '1',
  };

  return {
    form: {
      ...form,
      items: blank
        ? form.items.map((line) => (line.key === blank.key ? newLine : line))
        : [...form.items, newLine],
    },
    outcome: {
      type: 'success',
      message: `${label} added${item.is_batch ? ` from batch ${batchNo}` : ''}.${serialHint}`,
    },
  };
}

function openPendingPrintWindow() {
  if (typeof window === 'undefined') return null;

  const popup = window.open('', '_blank');
  if (!popup) return null;

  popup.document.open();
  popup.document.write(`
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Preparing invoice...</title>
        <style>
          body {
            margin: 0;
            min-height: 100vh;
            display: grid;
            place-items: center;
            font-family: Inter, Arial, sans-serif;
            background: #f8fafc;
            color: #0f172a;
          }
          .card {
            width: min(92vw, 420px);
            border-radius: 24px;
            background: #ffffff;
            box-shadow: 0 20px 45px rgba(15, 23, 42, 0.08);
            border: 1px solid #e2e8f0;
            padding: 32px 28px;
            text-align: center;
          }
          .dot {
            width: 14px;
            height: 14px;
            margin: 0 auto 18px;
            border-radius: 999px;
            background: #4f46e5;
            box-shadow: 0 0 0 10px rgba(79, 70, 229, 0.14);
          }
          h1 {
            margin: 0 0 10px;
            font-size: 20px;
            line-height: 1.3;
          }
          p {
            margin: 0;
            font-size: 14px;
            color: #475569;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="dot"></div>
          <h1>Preparing invoice print...</h1>
          <p>Please wait while the printable receipt is generated.</p>
        </div>
      </body>
    </html>
  `);
  popup.document.close();

  return popup;
}

/** The form filled from a posted invoice. */
function formFromInvoice(invoice: SalesInvoice, inventory: StockItem[]): SaleForm {
  return {
    ...blankForm(),
    invoice_date: invoice.Invoice_date.slice(0, 10),
    reference_no: invoice.reference_no ?? '',
    invoice_note: invoice.invoice_note ?? '',
    customer_code: invoice.customer_code,
    store_id: String(invoice.store_id),
    salesman_id: invoice.salesman_id ? String(invoice.salesman_id) : '',
    discount: String(numeric(invoice.discount_value)),
    discount_type: invoice.discount_type ?? 'amount',
    advance_amount: String(numeric(invoice.advance_applied)),
    cash_payment: String(numeric(invoice.Cash_Pay)),
    card_payment: String(numeric(invoice.card_payment)),
    cheque_payment: String(numeric(invoice.Cheque)),
    bank_transfer: String(numeric(invoice.bank_transfer)),
    bank_detail_id: invoice.bank_detail_id ? String(invoice.bank_detail_id) : '',
    items: invoice.details.map((line) => {
      const item = inventory.find((candidate) => candidate.item_code === line.Item_code);
      return {
        ...blankLine(),
        item_code: line.Item_code,
        batch_no: line.batch_no ?? '',
        qty: String(line.QTY),
        pricing_mode: getDefaultPricingMode(item),
        price_type: line.price_type ?? 'retail',
        unit_price: String(numeric(line.Unit_price)),
        discount: String(numeric(line.discount_value)),
        discount_type: line.discount_type ?? 'amount',
        serial_numbers: (line.serial_numbers ?? []).join('\n'),
        seizure_detail_id: line.seizure_detail_id && item && !item.is_batch && !item.is_serialized ? String(line.seizure_detail_id) : '',
      };
    }),
  };
}

/** Ties the date in the page header to the form below it. */
const FORM_ID = 'sales-invoice-form';

/** New sales invoice, or a posted one in edit mode, as a full page. */
export function SalesInvoiceForm({ options, editing, backHref, onSaved }: {
  options: SalesFormOptions;
  editing?: SalesInvoiceEdit;
  backHref: string;
  onSaved: (message: string) => void;
}) {
  const { featureEnabled } = useAuth();
  // Discount range hints belong to the wholesale pricing feature (developer switch).
  const discountHints = featureEnabled('wholesale_pricing');
  const allowAboveMax = featureEnabled('sell_above_max_price');
  const confirm = useConfirm();
  const { stores, salespeople, chequeBanks, bankAccounts } = options;

  // An edited invoice's own stock goes back on save, so it stays selectable on the form.
  const restoreOwnStock = useCallback((items: StockItem[]) => (editing
    ? restoreSoldStock(items, editing.invoice.store_id, editing.invoice.details.map((line) => ({
        item_code: line.Item_code,
        batch_no: line.batch_no,
        qty: line.QTY,
        serial_numbers: line.serial_numbers,
      })))
    : items), [editing]);
  // Items found by a scan that the loaded stock did not have.
  const [lookedUp, setLookedUp] = useState<StockItem[]>([]);
  const inventory = useMemo(() => {
    const newer = new Set(lookedUp.map((item) => item.item_code));
    return restoreOwnStock(newer.size === 0 ? options.inventory : [...options.inventory.filter((item) => !newer.has(item.item_code)), ...lookedUp]);
  }, [options.inventory, lookedUp, restoreOwnStock]);

  // Customers are searched on the server; only the chosen one is kept in memory.
  const [customerRecord, setCustomerRecord] = useState<SalesCustomer | null>(editing?.invoice.customer ?? null);
  const customerCache = useRef(new Map<string, SalesCustomer>());
  const [form, setForm] = useState<SaleForm>(() => (editing ? formFromInvoice(editing.invoice, inventory) : blankForm()));
  const [customerQuickAdd, setCustomerQuickAdd] = useState<CustomerQuickAddForm>(blankCustomerQuickAdd);
  const [showCustomerQuickAdd, setShowCustomerQuickAdd] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [editOverride, setEditOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customerSaving, setCustomerSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<ScanOutcome | null>(null);

  const snapshot = JSON.stringify([form, editReason]);
  const [initialSnapshot] = useState(snapshot);
  const leave = useLeaveGuard(snapshot !== initialSnapshot, backHref, saving);

  // Latest committed form/inventory for the scan handler, so fast scans build on each other in order.
  const formRef = useRef(form);
  const inventoryRef = useRef(inventory);
  const scanQueueRef = useRef<Promise<void>>(Promise.resolve());

  useLayoutEffect(() => {
    formRef.current = form;
    inventoryRef.current = inventory;
  });

  // Keep a newly added or scanned line in view when the item rows scroll.
  const lineListRef = useRef<HTMLDivElement>(null);
  const lineCountRef = useRef(form.items.length);
  useEffect(() => {
    if (form.items.length > lineCountRef.current) lineListRef.current?.scrollTo({ top: lineListRef.current.scrollHeight });
    lineCountRef.current = form.items.length;
  }, [form.items.length]);

  const selectedCustomer = customerRecord && customerRecord.Code === form.customer_code ? customerRecord : undefined;
  const needsBankAccount =
    numeric(form.card_payment) > 0 || numeric(form.bank_transfer) > 0;
  const advanceAvailable = numeric(selectedCustomer?.advance_balance)
    + (editing && editing.invoice.customer_code === form.customer_code ? numeric(editing.invoice.advance_applied) : 0);

  // Option lists are memoized so typing in the form does not rebuild them on every keystroke.
  const loadCustomerOptions = useCallback<SearchSelectLoader>(async (query, page, pageSize) => {
    const response = await api.getPage<SalesCustomer>('/v1/customers', { page, perPage: pageSize, search: query });
    const list = response.data ?? [];
    list.forEach((customer) => customerCache.current.set(customer.Code, customer));
    return { options: list.map(customerOption), total: response.meta?.total ?? list.length };
  }, []);
  const storeOptions = useMemo(() => stores.map((store) => ({ value: String(store.id), label: store.name })), [stores]);
  const salespersonOptions = useMemo(
    () => salespeople.map((person) => ({ value: String(person.id), label: person.name })),
    [salespeople]
  );
  const bankAccountOptions = useMemo(
    () => bankAccounts.map((bank) => ({ value: String(bank.id), label: bank.bank_name, description: bank.account_no })),
    [bankAccounts]
  );
  const itemOptions = useMemo(
    () =>
      inventory.map((stock) => {
        const qty = storeQty(stock, form.store_id);
        return {
          value: stock.item_code,
          label: `${stock.item_code} - ${stock.item_description}`,
          description: qty > 0 ? `${qty} in stock${form.store_id ? '' : ' (all stores)'}` : 'Out of stock',
          keywords: stock.barcode,
          disabled: qty <= 0,
          ...(form.store_id && hasSeizedStock(stock, Number(form.store_id)) ? { highlight: true, tag: 'Seized stock' } : {}),
        };
      }),
    [inventory, form.store_id]
  );
  /** Same list, but a line's already-selected item stays selectable even when out of stock. */
  const itemOptionsForLine = useCallback(
    (itemCode: string) =>
      itemOptions.some((option) => option.disabled && option.value === itemCode)
        ? itemOptions.map((option) => (option.value === itemCode ? { ...option, disabled: false } : option))
        : itemOptions,
    [itemOptions]
  );

  const totals = useMemo(() => {
    const gross = form.items.reduce(
      (sum, line) => sum + numeric(line.qty) * numeric(line.unit_price),
      0
    );
    const lineDiscount = form.items.reduce(
      (sum, line) =>
        sum + discountAmount(
          numeric(line.qty) * numeric(line.unit_price),
          line.discount,
          line.discount_type
        ),
      0
    );
    const headerDiscount = discountAmount(
      Math.max(0, gross - lineDiscount),
      form.discount,
      form.discount_type
    );
    const net = Math.max(0, gross - lineDiscount - headerDiscount);
    const methods =
      numeric(form.cash_payment)
      + numeric(form.card_payment)
      + numeric(form.cheque_payment)
      + numeric(form.bank_transfer);
    const paid = methods + numeric(form.advance_amount);
    return {
      gross,
      discount: lineDiscount + headerDiscount,
      net,
      methods,
      paid,
      credit: Math.max(0, net - paid),
      overpaid: paid > net,
    };
  }, [form]);

  const totalUnits = form.items.reduce((sum, line) => sum + numeric(line.qty), 0);
  const blockReason = !form.customer_code
    ? 'Select a customer to continue.'
    : !form.store_id
      ? 'Select the store the stock is sold from.'
      : form.items.some((line) => !line.item_code || numeric(line.qty) <= 0)
        ? 'Choose an item and quantity on every line.'
        : needsBankAccount && !form.bank_detail_id
          ? 'Choose the bank account for card / bank transfer.'
          : totals.overpaid
            ? 'Payments exceed the invoice net amount.'
            : editing && editReason.trim().length < 3
              ? 'Enter the reason for this edit.'
              : editing?.check.day_closed && !editOverride
                ? 'Tick the closed day-end override to save.'
                : null;

  const processScan = async (code: string) => {
    let item = findItemByScan(inventoryRef.current, code);

    if (!item) {
      // The item may have been created or given a barcode after this page loaded.
      try {
        const response = await api.get<StockItem[]>(`/v1/stock?search=${encodeURIComponent(code)}`);
        const fresh = findItemByScan(response.data ?? [], code);

        if (fresh) {
          // Kept on top of the loaded stock; an edited invoice's own stock counts here too.
          setLookedUp((current) => [...current.filter((candidate) => candidate.item_code !== fresh.item_code), fresh]);
          item = restoreOwnStock([fresh])[0];
        }
      } catch (error) {
        setScanNotice({ type: 'error', message: getApiErrorMessage(error, `Could not look up "${code}".`) });
        return;
      }
    }

    if (!item) {
      setScanNotice({ type: 'error', message: `Unknown barcode "${code}". No item in this branch uses it.` });
      return;
    }

    const result = applyScanToForm(formRef.current, item);
    if (result.form !== formRef.current) {
      formRef.current = result.form;
      setForm(result.form);
    }
    setScanNotice(result.outcome);
  };

  // Scans are queued so each one is applied after the previous, even when a lookup is slow.
  const handleScan = (code: string) => {
    scanQueueRef.current = scanQueueRef.current
      .then(() => processScan(code))
      .catch(() => undefined);
  };

  const saveQuickCustomer = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    // NIC is optional (cash customers); when entered it must be valid.
    const nic = normalizeNic(customerQuickAdd.NIC);
    const invalidNic = nic === '' ? null : nicError(nic);
    if (invalidNic) {
      setError(invalidNic);
      return;
    }
    if (!(await confirm(confirmFromText(nic === '' ? NO_NIC_CONFIRM : nicConfirmMessage(nic), { confirmLabel: 'Yes, save', cancelLabel: 'Check again', tone: 'warning' })))) return;

    setCustomerSaving(true);

    try {
      const response = await api.post<SalesCustomer>('/v1/customers', {
        name: customerQuickAdd.name.trim(),
        NIC: nic || null,
        phone: customerQuickAdd.phone.trim() || null,
        address: customerQuickAdd.address.trim() || null,
        area_id: customerQuickAdd.area_id ? Number(customerQuickAdd.area_id) : null,
        route_id: customerQuickAdd.route_id ? Number(customerQuickAdd.route_id) : null,
      });

      const createdCustomer = response.data;
      if (createdCustomer?.Code) {
        setCustomerRecord(createdCustomer);
        setForm((current) => ({
          ...current,
          customer_code: createdCustomer.Code,
          advance_amount: '0',
        }));
      }

      setShowCustomerQuickAdd(false);
      setCustomerQuickAdd(blankCustomerQuickAdd());
    } catch (error) {
      setError(getApiErrorMessage(error, 'Unable to create customer.'));
    } finally {
      setCustomerSaving(false);
    }
  };

  const changeStore = (storeId: string) => {
    setForm((current) => ({
      ...current,
      store_id: storeId,
      items: current.items.map((line) => {
        const item = inventory.find((candidate) => candidate.item_code === line.item_code);
        const nextBatch = item?.is_batch
          ? getAvailableBatches(item, storeId).find((candidate) => candidate.batch_no === line.batch_no)
            ?? getAvailableBatches(item, storeId)[0]
          : undefined;

        return {
          ...line,
          batch_no: item?.is_batch ? nextBatch?.batch_no ?? '' : '',
          unit_price: resolveBatchUnitPrice(
            item,
            storeId,
            nextBatch?.batch_no ?? '',
            line.pricing_mode,
            line.price_type
          ),
          serial_numbers: '',
          seizure_detail_id: '',
        };
      }),
    }));
  };

  const updateLine = (
    key: number,
    field: keyof Omit<SaleLineForm, 'key'>,
    value: string
  ) => {
    setForm((current) => ({
      ...current,
      items: current.items.map((line) => {
        if (line.key !== key) return line;

        const nextItemCode = field === 'item_code' ? value : line.item_code;
        const item = inventory.find((candidate) => candidate.item_code === nextItemCode);

        if (field === 'item_code') {
          const firstBatch = getAvailableBatches(item, current.store_id)[0];
          return selectItemOnLine(line, value, item, current.store_id, firstBatch?.batch_no ?? '');
        }

        if (field === 'batch_no') {
          return {
            ...line,
            batch_no: value,
            unit_price: resolveBatchUnitPrice(item, current.store_id, value, line.pricing_mode, line.price_type),
            serial_numbers: '',
            seizure_detail_id: '',
          };
        }

        if (field === 'seizure_detail_id') {
          // Plain items: picking a seized unit sells it at its own resale price.
          const unit = value
            ? storeSeizedUnits(item, current.store_id).find((candidate) => String(candidate.seizure_detail_id) === value)
            : undefined;
          return {
            ...line,
            seizure_detail_id: value,
            unit_price: unit
              ? toMoneyInput(unit.resale_price)
              : resolveBatchUnitPrice(item, current.store_id, line.batch_no, line.pricing_mode, line.price_type),
          };
        }

        if (field === 'serial_numbers' && item && !item.is_batch) {
          // Serial items without batches: a seized serial carries the seized resale price.
          const unit = lineSeizedUnit(item, current.store_id, '', parseSerialNumbers(value), '');
          const previous = lineSeizedUnit(item, current.store_id, '', parseSerialNumbers(line.serial_numbers), '');
          if (unit) return { ...line, serial_numbers: value, unit_price: toMoneyInput(unit.resale_price) };
          if (previous) {
            return {
              ...line,
              serial_numbers: value,
              unit_price: resolveBatchUnitPrice(item, current.store_id, '', line.pricing_mode, line.price_type),
            };
          }
        }

        if (field === 'pricing_mode') {
          const pricingMode = value as BatchPricingMode;
          return {
            ...line,
            pricing_mode: pricingMode,
            unit_price: resolveBatchUnitPrice(item, current.store_id, line.batch_no, pricingMode, line.price_type),
          };
        }

        if (field === 'price_type') {
          const priceType = value as PriceType;
          return {
            ...line,
            price_type: priceType,
            unit_price: resolveBatchUnitPrice(item, current.store_id, line.batch_no, line.pricing_mode, priceType),
          };
        }

        return { ...line, [field]: value };
      }),
    }));
  };

  const addLine = () => {
    setForm((current) => ({
      ...current,
      items: [...current.items, blankLine()],
    }));
  };

  const removeLine = (key: number) => {
    setForm((current) => ({
      ...current,
      items: current.items.length === 1
        ? current.items
        : current.items.filter((line) => line.key !== key),
    }));
  };

  const submitInvoice = async (event: React.FormEvent) => {
    event.preventDefault();
    if (editing) {
      await saveEdit(editing);
      return;
    }
    setSaving(true);
    setError(null);

    const printWindow = openPendingPrintWindow();

    try {
      const response = await api.post<SalesInvoice>('/v1/sales-invoices', invoicePayload());

      if (response.data?.id) {
        const printUrl = `/dashboard/sales/${response.data.id}/print`;

        if (printWindow && !printWindow.closed) {
          printWindow.location.replace(printUrl);
        } else {
          window.open(printUrl, '_blank');
        }
      } else {
        printWindow?.close();
      }

      onSaved(printWindow
        ? 'Sales invoice posted, stock dispatched, and print view opened successfully.'
        : 'Sales invoice posted and stock dispatched. If the print window did not open, allow pop-ups and try again.');
    } catch (submitError) {
      printWindow?.close();
      setError(getApiErrorMessage(submitError, 'Unable to post the sales invoice.'));
      setSaving(false);
    }
  };

  const saveEdit = async ({ invoice, check }: SalesInvoiceEdit) => {
    const ok = await confirm(confirmFromText(
      `Save the changes to ${invoice.Invoice_no}? The current invoice is reversed (stock, payments and books) and posted again with the new details.`,
      { confirmLabel: 'Yes, save changes', cancelLabel: 'Check again', tone: 'warning' }
    ));
    if (!ok) return;

    setSaving(true);
    setError(null);
    try {
      const response = await api.put<SalesInvoice>(`/v1/sales-invoices/${invoice.id}`, {
        ...invoicePayload(),
        reason: editReason.trim(),
        override_closed_day: check.can_override_closed_day && editOverride,
      });
      onSaved(`Invoice ${response.data?.Invoice_no ?? invoice.Invoice_no} updated. Stock, payments and the books were re-posted.`);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, 'Unable to save the invoice changes.'));
      setSaving(false);
    }
  };

  const invoicePayload = () => ({
    invoice_date: form.invoice_date,
    reference_no: form.reference_no || null,
    invoice_note: form.invoice_note.trim() || null,
    customer_code: form.customer_code,
    store_id: Number(form.store_id),
    salesman_id: form.salesman_id ? Number(form.salesman_id) : null,
    discount: numeric(form.discount),
    discount_type: form.discount_type,
    advance_amount: numeric(form.advance_amount),
    cash_payment: numeric(form.cash_payment),
    card_payment: numeric(form.card_payment),
    cheque_payment: numeric(form.cheque_payment),
    bank_transfer: numeric(form.bank_transfer),
    bank_detail_id: needsBankAccount ? Number(form.bank_detail_id) : null,
    items: form.items.map((line) => {
      const item = inventory.find((candidate) => candidate.item_code === line.item_code);
      return {
        item_code: line.item_code,
        batch_no: item?.is_batch ? line.batch_no : null,
        qty: Number(line.qty),
        unit_price: numeric(line.unit_price),
        price_type: line.price_type,
        discount: numeric(line.discount),
        discount_type: line.discount_type,
        serial_numbers: item?.is_serialized
          ? parseSerialNumbers(line.serial_numbers)
          : [],
        seizure_detail_id: line.seizure_detail_id ? Number(line.seizure_detail_id) : null,
      };
    }),
    cheque: numeric(form.cheque_payment) > 0
      ? {
          bank_id: Number(form.cheque_bank_id),
          bank_branch_id: Number(form.cheque_bank_branch_id),
          cheque_no: form.cheque_no,
          account_no: form.cheque_account_no,
          due_date: form.cheque_due_date,
        }
      : null,
  });

  const summary = (
    <SummaryCard
      page
      icon={Calculator}
      title="Invoice Summary"
      meta={`${form.items.length} ${form.items.length === 1 ? 'line' : 'lines'} · ${totalUnits} ${totalUnits === 1 ? 'unit' : 'units'}`}
    >
      <div className="space-y-1.5 px-4 py-3">
        <SummaryRow label="Gross amount" value={formatCurrency(totals.gross)} />
        <SummaryRow label="Discounts" value={totals.discount > 0 ? `− ${formatCurrency(totals.discount)}` : formatCurrency(0)} tone={totals.discount > 0 ? 'rose' : undefined} />
        <SummaryHighlight label="Net Amount" value={formatCurrency(totals.net)} />
        <SummaryRow label="Paid now" value={formatCurrency(totals.methods)} tone="emerald" />
        <SummaryRow label="Advance used" value={formatCurrency(numeric(form.advance_amount))} tone="emerald" />
      </div>
      {totals.overpaid && (
        <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
          Payments exceed the invoice net amount by {formatCurrency(totals.paid - totals.net)}.
        </div>
      )}
      <div className={`sticky bottom-0 flex items-center justify-between border-t px-4 py-3 ${totals.credit > 0 ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
        <span className={`inline-flex items-center gap-2 text-sm font-semibold ${totals.credit > 0 ? 'text-amber-800' : 'text-emerald-800'}`}>
          {totals.credit > 0 ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          {totals.credit > 0 ? 'Credit balance' : 'Fully paid'}
        </span>
        <span className={`text-lg font-bold tabular-nums ${totals.credit > 0 ? 'text-amber-900' : 'text-emerald-900'}`}>{formatCurrency(totals.credit)}</span>
      </div>
    </SummaryCard>
  );

  const actions = (
    <StickyFormFooter
      page
      blockReason={blockReason}
      readyText={editing ? `Ready to save · Net ${formatCurrency(totals.net)}` : `Ready to post · Net ${formatCurrency(totals.net)}`}
      saving={saving}
      savingLabel={editing ? 'Saving...' : 'Posting...'}
      submitLabel={editing ? 'Save Changes' : 'Post & Print Invoice'}
      submitIcon={editing ? PencilLine : Printer}
      onCancel={leave}
    />
  );

  return (
    <>
    <FormPage
      title={editing ? `Edit Invoice ${editing.invoice.Invoice_no}` : 'New Sales Invoice'}
      description={editing
        ? 'Saving reverses the current invoice and posts it again under the same number.'
        : 'Stock is dispatched immediately when this invoice is posted.'}
      icon={editing ? PencilLine : ReceiptText}
      onBack={leave}
      actions={
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          Date
          <IconSlot icon={CalendarDays} className="w-44">
            <input type="date" value={form.invoice_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value })} form={FORM_ID} aria-label="Invoice date" className={`${iconInputClass} font-semibold`} required />
          </IconSlot>
        </label>
      }
    >
      <form id={FORM_ID} onSubmit={submitInvoice} className={formPageFormClass}>
        {error && !showCustomerQuickAdd && <OperationNotice type="error">{error}</OperationNotice>}

        {editing && (
          <RecordEditPanel
            compact
            check={editing.check}
            reason={editReason}
            onReasonChange={setEditReason}
            override={editOverride}
            onOverrideChange={setEditOverride}
            effect={`Stock, warranties, advance and payments of the current version are reversed and re-posted.${numeric(editing.invoice.Cheque) > 0 ? ' The pending cheque is cancelled: enter the cheque details again if the cheque still applies.' : ''}`}
          />
        )}

        <FormPageBody summary={summary} actions={actions}>
          <FormPanel label="Customer and invoice">
            <FormGroup title="Customer" icon={UserRound}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
                <Field label="Customer" required className="col-span-2 @2xl/main:col-span-8">
                  <div className="flex gap-1">
                    <IconSlot icon={UserRound} className="flex-1">
                      <SearchSelect
                        value={form.customer_code}
                        onChange={(value) => {
                          setCustomerRecord(customerCache.current.get(value) ?? null);
                          setForm({ ...form, customer_code: value, advance_amount: '0' });
                        }}
                        loadOptions={loadCustomerOptions}
                        selectedOption={selectedCustomer ? customerOption(selectedCustomer) : null}
                        placeholder="Select customer"
                        searchPlaceholder="Search by code, name or NIC..."
                        className={iconInputClass}
                        required
                      />
                    </IconSlot>
                    <QuickAddButton
                      icon={UserPlus}
                      onClick={() => {
                        setError(null);
                        setCustomerQuickAdd(blankCustomerQuickAdd());
                        setShowCustomerQuickAdd(true);
                      }}
                      title="Add a new customer"
                    />
                  </div>
                </Field>
                <Field label="Salesperson" hint="Optional" className="col-span-2 @2xl/main:col-span-4">
                  <IconSlot icon={UserCheck}>
                    <SearchSelect value={form.salesman_id} onChange={(value) => setForm({ ...form, salesman_id: value })} options={salespersonOptions} title="Select salesperson" emptyOption="No salesperson" searchPlaceholder="Search salespeople..." className={iconInputClass} />
                  </IconSlot>
                </Field>
              </div>
              {selectedCustomer && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  {selectedCustomer.address && <span className="inline-flex min-w-0 max-w-full items-center gap-1"><MapPin className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedCustomer.address}</span></span>}
                  <CustomerAccountSummary key={form.customer_code} customerCode={form.customer_code} advance={numeric(selectedCustomer.advance_balance)} />
                </div>
              )}
            </FormGroup>
            <FormGroup title="Invoice" icon={ReceiptText}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
                <Field label="Store" required className="@2xl/main:col-span-8">
                  <IconSlot icon={Warehouse}>
                    <SearchSelect value={form.store_id} onChange={changeStore} options={storeOptions} placeholder="Select store" searchPlaceholder="Search stores..." className={iconInputClass} required />
                  </IconSlot>
                </Field>
                <Field label="Reference" className="@2xl/main:col-span-4">
                  <IconSlot icon={Hash}>
                    <input value={form.reference_no} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} placeholder="Optional" className={iconInputClass} />
                  </IconSlot>
                </Field>
              </div>
            </FormGroup>
          </FormPanel>

          {/* With several items only the rows scroll, so the payment fields stay in view. */}
          <FormPanel label="Items" className={`flex flex-col overflow-hidden ${form.items.length > 1 ? 'lg:min-h-[14rem] lg:shrink' : 'shrink-0'}`}>
            <ItemsToolbar
              scanNotice={scanNotice}
              scan={(
                <ScanInput
                  onScan={handleScan}
                  disabled={!form.store_id}
                  placeholder={form.store_id ? 'Scan barcode + Enter' : 'Select a store to scan'}
                  className="min-w-40 flex-1 @2xl/main:max-w-72"
                />
              )}
              onAdd={addLine}
            />

            <LineHeader columns={['Item', 'Batch', 'Qty', 'Unit Price', 'Discount', 'Line Net']} gridClassName={`shrink-0 px-[var(--panel-p)] py-1.5 @3xl/main:grid ${pageLineGridClass}`} />

            <div ref={lineListRef} className="min-h-0 divide-y divide-slate-100 overflow-y-auto">
            {form.items.map((line, lineIndex) => {
              const item = inventory.find((candidate) => candidate.item_code === line.item_code);
              const batches = getAvailableBatches(item, form.store_id);
              const batch = batches.find((candidate) => candidate.batch_no === line.batch_no);
              const onHand = item?.is_batch
                ? batch?.qty_in_hand ?? 0
                : item?.stores.find((store) => store.store_id === Number(form.store_id))?.qty_in_hand ?? 0;
              // Other lines selling the same item (and batch) draw from the same stock.
              const usedElsewhere = form.items
                .filter((other) => other.key !== line.key && other.item_code === line.item_code && (!item?.is_batch || other.batch_no === line.batch_no))
                .reduce((sum, other) => sum + numeric(other.qty), 0);
              // Plain items with repossessed units in this store: the line may pick one.
              const plainSeizedUnits = item && !item.is_batch && !item.is_serialized ? storeSeizedUnits(item, form.store_id) : [];
              const pickedSeized = line.seizure_detail_id
                ? plainSeizedUnits.find((unit) => String(unit.seizure_detail_id) === line.seizure_detail_id)
                : undefined;
              const available = Math.max(0, Math.min(onHand - usedElsewhere, pickedSeized?.qty_available ?? Infinity));
              const stockKnown = Boolean(item && form.store_id && (!item.is_batch || line.batch_no));
              const selectedSerials = serialSelections(line.serial_numbers, line.qty);
              const seizedUnit = lineSeizedUnit(item, form.store_id, line.batch_no, selectedSerials.filter(Boolean), line.seizure_detail_id);
              const availableSerials = item?.available_serials.filter(
                (serial) => serial.store_id === Number(form.store_id)
              ) ?? [];
              const lineGross = numeric(line.qty) * numeric(line.unit_price);
              const lineNet = Math.max(0, lineGross - discountAmount(lineGross, line.discount, line.discount_type));
              // Discount allowed before the price drops below the item's minimum (shown as a tooltip).
              const lineDiscountRange = discountHints && item && line.unit_price !== ''
                ? discountRange(item, line.price_type, numeric(line.unit_price), numeric(line.qty), numeric(line.discount), line.discount_type, batch)
                : null;

              return (
                <div key={line.key} className="px-[var(--panel-p)] py-2 transition hover:bg-slate-50/50">
                  <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 @3xl/main:hidden">
                    <LineNumber value={lineIndex + 1} />
                    Item line
                  </div>

                  <div className={`grid grid-cols-2 gap-2 @xl/main:grid-cols-12 @3xl/main:items-start ${pageLineGridClass}`}>
                    <span className="hidden h-[var(--field-h)] items-center justify-center @3xl/main:flex">
                      <LineNumber value={lineIndex + 1} />
                    </span>
                    <LineField label="Item" required className="col-span-2 @xl/main:col-span-6 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <IconSlot icon={Package}>
                        <SearchSelect
                          value={line.item_code}
                          onChange={(value) => updateLine(line.key, 'item_code', value)}
                          options={itemOptionsForLine(line.item_code)}
                          placeholder="Select item"
                          searchPlaceholder="Search by code, description or barcode..."
                          className={iconInputClass}
                          required
                        />
                      </IconSlot>
                    </LineField>
                    <LineField label="Batch" required={Boolean(item?.is_batch)} className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      {item?.is_batch ? (
                        <IconSlot icon={Layers}>
                          <SearchSelect value={line.batch_no} onChange={(value) => updateLine(line.key, 'batch_no', value)} options={batches.map((candidate) => ({ value: candidate.batch_no, label: candidate.batch_no, description: `${candidate.qty_in_hand} in hand`, ...seizedOption(candidate.seizure_no) }))} placeholder="Select batch" searchPlaceholder="Search batches..." className={iconInputClass} required />
                        </IconSlot>
                      ) : (
                        <div className="flex h-[var(--field-h)] items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-2 text-sm text-slate-400">
                          <Layers className="h-4 w-4" />
                          Not batched
                        </div>
                      )}
                    </LineField>
                    <LineField label="Qty" required className="@xl/main:col-span-2 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <StockQtyInput value={line.qty} onChange={(value) => updateLine(line.key, 'qty', value)} available={stockKnown ? available : null} className={`${fieldClass} px-2 text-center tabular-nums`} required />
                    </LineField>
                    <LineField label="Unit Price" required className="@xl/main:col-span-3 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <input type="number" min="0" step="0.01" value={line.unit_price} onChange={(event) => updateLine(line.key, 'unit_price', event.target.value)} className={`${fieldClass} text-right tabular-nums`} placeholder="0.00" required />
                      {allowAboveMax && item && (() => {
                        const maxPrice = maximumUnitPrice(item, line.price_type, batch);
                        if (maxPrice === null) return null;
                        const above = line.unit_price !== '' && numeric(line.unit_price) > maxPrice + 0.005;
                        return (
                          <span className={`mt-1 block text-right text-[11px] font-medium ${above ? 'text-amber-600' : 'text-slate-400'}`} title="Configured maximum price (selling above it is allowed)">
                            {above ? 'Above max ' : 'Max '}{formatCurrency(maxPrice)}
                          </span>
                        );
                      })()}
                    </LineField>
                    <LineField label="Discount" className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <DiscountInput
                        type={line.discount_type}
                        value={line.discount}
                        onTypeChange={(value) => updateLine(line.key, 'discount_type', value)}
                        onValueChange={(value) => updateLine(line.key, 'discount', value)}
                        hint={lineDiscountRange ? <DiscountRangeHint range={lineDiscountRange} format={formatCurrency} /> : undefined}
                        warn={Boolean(lineDiscountRange?.exceeded)}
                      />
                    </LineField>
                    <LineField label="Line Net" className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                      <div className="flex h-[var(--field-h)] items-center justify-end rounded-xl bg-indigo-50 px-2 text-sm font-bold tabular-nums text-indigo-900">
                        {formatCurrency(lineNet)}
                      </div>
                    </LineField>
                    <div className="flex items-end @3xl/main:items-start">
                      <button
                        type="button"
                        onClick={() => removeLine(line.key)}
                        disabled={form.items.length === 1}
                        title="Remove line"
                        aria-label={`Remove line ${lineIndex + 1}`}
                        className="flex h-[var(--field-h)] w-full items-center justify-center rounded-xl border border-rose-100 text-rose-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {item && (
                    <div className="mt-1 flex flex-wrap items-center gap-1 @3xl/main:pl-6 [&>span]:py-0.5">
                      <Badge icon={Tag}>
                        {item.is_batch ? `${pricingModeLabel(line.pricing_mode)} (set by item master)` : 'Fixed item price'}
                      </Badge>
                      <PriceTypeToggle
                        item={item}
                        value={line.price_type}
                        onChange={(value) => updateLine(line.key, 'price_type', value)}
                        issue={line.unit_price !== ''
                          ? tierIssue(item, line.price_type, numeric(line.qty), numeric(line.unit_price), batch, allowAboveMax)
                          : null}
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

                  {item && stockKnown && available === 0 && (
                    <div className="mt-2 max-w-md rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 @3xl/main:ml-6">
                      <p className="mb-2 text-xs font-semibold text-amber-800">Not in stock here. Other branches:</p>
                      <OtherBranchStock itemCode={item.item_code} compact />
                    </div>
                  )}

                  {plainSeizedUnits.length > 0 && (
                    <div className="mt-2 max-w-md @3xl/main:ml-6">
                      <LineField label="Seized unit" labelClassName="">
                        <SearchSelect
                          value={line.seizure_detail_id}
                          onChange={(value) => updateLine(line.key, 'seizure_detail_id', value)}
                          emptyOption="Normal stock"
                          options={plainSeizedUnits.map((unit) => ({
                            value: String(unit.seizure_detail_id),
                            label: seizedUnitLabel(unit),
                            description: `${formatCurrency(unit.resale_price)} · ${unit.qty_available} left`,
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
                              updateLine(
                                line.key,
                                'serial_numbers',
                                updateSerialSelection(line.serial_numbers, line.qty, serialIndex, value)
                              )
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

          <FormPanel label="Payment">
            <FormGroup title="Discount & Advance" icon={Tag}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)]">
                <Field label="Invoice Discount">
                  <DiscountInput
                    type={form.discount_type}
                    value={form.discount}
                    onTypeChange={(value) => setForm({ ...form, discount_type: value })}
                    onValueChange={(value) => setForm({ ...form, discount: value })}
                  />
                </Field>
                <Field label="Apply Advance" hint={selectedCustomer ? `Avail. ${formatCurrency(advanceAvailable)}` : undefined}>
                  <MoneyInput icon={Wallet} value={form.advance_amount} max={advanceAvailable} onChange={(value) => setForm({ ...form, advance_amount: value })} />
                </Field>
              </div>
            </FormGroup>
            <FormGroup title="Payment" icon={Banknote}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-4">
                <Field label="Cash">
                  <MoneyInput icon={Banknote} value={form.cash_payment} onChange={(value) => setForm({ ...form, cash_payment: value })} />
                </Field>
                <Field label="Card">
                  <MoneyInput icon={CreditCard} value={form.card_payment} onChange={(value) => setForm({ ...form, card_payment: value, bank_detail_id: form.bank_detail_id || bankAccounts[0]?.id?.toString() || '' })} />
                </Field>
                <Field label="Cheque">
                  <MoneyInput icon={ScrollText} value={form.cheque_payment} onChange={(value) => setForm({ ...form, cheque_payment: value })} />
                </Field>
                <Field label="Bank Transfer">
                  <MoneyInput icon={Landmark} value={form.bank_transfer} onChange={(value) => setForm({ ...form, bank_transfer: value, bank_detail_id: form.bank_detail_id || bankAccounts[0]?.id?.toString() || '' })} />
                </Field>
              </div>
            </FormGroup>
            {needsBankAccount && (
              <FormGroup title="Bank Account" icon={Landmark}>
                <Field label="Received into" required className="@2xl/main:max-w-md">
                  <IconSlot icon={Landmark}>
                    <SearchSelect
                      value={form.bank_detail_id}
                      onChange={(value) => setForm({ ...form, bank_detail_id: value })}
                      options={bankAccountOptions}
                      placeholder="Select account"
                      searchPlaceholder="Search bank accounts..."
                      className={iconInputClass}
                      required
                    />
                  </IconSlot>
                </Field>
                {bankAccounts.length === 0 && (
                  <OperationNotice type="error" popup={false}>
                    Add an internal bank account before using card or bank transfer on invoices.
                  </OperationNotice>
                )}
              </FormGroup>
            )}
            {numeric(form.cheque_payment) > 0 && (
              <FormGroup title="Cheque" icon={ScrollText}>
                <ChequeEntryFields
                  compact
                  banks={chequeBanks}
                  value={{ bank_id: form.cheque_bank_id, bank_branch_id: form.cheque_bank_branch_id, cheque_no: form.cheque_no, account_no: form.cheque_account_no, date: form.cheque_due_date }}
                  onChange={(cheque) => setForm({ ...form, cheque_bank_id: cheque.bank_id, cheque_bank_branch_id: cheque.bank_branch_id, cheque_no: cheque.cheque_no, cheque_account_no: cheque.account_no, cheque_due_date: cheque.date })}
                />
              </FormGroup>
            )}
          </FormPanel>

          <FormPanel label="Note">
            <FormGroup title="Note" icon={StickyNote}>
              <input value={form.invoice_note} onChange={(event) => setForm({ ...form, invoice_note: event.target.value })} maxLength={500} placeholder="Optional. Prints on the invoice." title={form.invoice_note || undefined} aria-label="Note" className={fieldClass} />
            </FormGroup>
          </FormPanel>
        </FormPageBody>
      </form>
    </FormPage>

      {showCustomerQuickAdd && (
        <OperationModal
          title="Add customer"
          description="Create a customer profile and continue this invoice."
          icon={UserPlus}
          onClose={() => {
            if (!customerSaving) setShowCustomerQuickAdd(false);
          }}
          width="max-w-2xl"
        >
          <form onSubmit={saveQuickCustomer} className="grid gap-4 p-6 sm:grid-cols-2">
            {error && (
              <div className="sm:col-span-2">
                <OperationNotice type="error">{error}</OperationNotice>
              </div>
            )}
            <OperationField label="Customer name" required>
              <input
                value={customerQuickAdd.name}
                onChange={(event) =>
                  setCustomerQuickAdd((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                placeholder="Full name"
                className={inputClass}
                required
              />
            </OperationField>
            <OperationField label="NIC (optional for cash sales)">
              <NicInput
                value={customerQuickAdd.NIC}
                onChange={(NIC) =>
                  setCustomerQuickAdd((current) => ({
                    ...current,
                    NIC,
                  }))
                }
                className={inputClass}
              />
            </OperationField>
            <OperationField label="Mobile number">
              <MobileInput
                value={customerQuickAdd.phone}
                onChange={(phone) =>
                  setCustomerQuickAdd((current) => ({
                    ...current,
                    phone,
                  }))
                }
                className={inputClass}
              />
            </OperationField>
            <OperationField label="Address" className="sm:col-span-2">
              <textarea
                value={customerQuickAdd.address}
                onChange={(event) =>
                  setCustomerQuickAdd((current) => ({
                    ...current,
                    address: event.target.value,
                  }))
                }
                rows={3}
                placeholder="Postal address"
                className={inputClass}
              />
            </OperationField>
            <CustomerAreaRouteFields
              areaId={customerQuickAdd.area_id}
              routeId={customerQuickAdd.route_id}
              onChange={(values) => setCustomerQuickAdd((current) => ({ ...current, ...values }))}
              className={inputClass}
            />
            <div className="sm:col-span-2">
              <OperationActions
                saving={customerSaving}
                submitLabel="Create customer"
                onCancel={() => setShowCustomerQuickAdd(false)}
                disabled={!customerQuickAdd.name.trim()}
              />
            </div>
          </form>
        </OperationModal>
      )}
    </>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100';
