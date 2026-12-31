'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Boxes,
  Calculator,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Hash,
  PackageCheck,
  PackagePlus,
  Plus,
  ScrollText,
  Package,
  Store,
  Tag,
  Trash2,
  Truck,
  Warehouse,
} from 'lucide-react';
import { OperationActions, OperationField, OperationModal, OperationNotice } from '@/components/operation-ui';
import {
  Badge,
  DiscountInput,
  type DiscountType,
  Field,
  fieldClass,
  FormGroup,
  FormPanel,
  IconSlot,
  iconInputClass,
  ItemsToolbar,
  LineField,
  LineHeader,
  LineNumber,
  MoneyInput,
  pageLineLabelClass,
  QuickAddButton,
  StickyFormFooter,
  SummaryCard,
  SummaryHighlight,
  SummaryRow,
} from '@/components/invoice-form-ui';
import { FormPage, FormPageBody, formPageFormClass, useLeaveGuard } from '@/components/form-page';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { clearAllFormOptions } from '@/lib/form-options';
import { formatCurrency, parseSerialNumbers } from '@/lib/inventory';
import type { PurchaseFormOptions } from '@/lib/purchase-options';
import {
  dateInputValue,
  numeric,
  PurchaseItemOption,
  PurchaseReceipt,
  PurchaseStore,
  SupplierOption,
} from '@/lib/purchases';
import { focusNextSerialInput, serialInputRows, updateSerialInput } from '@/lib/receipt-serials';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import { MobileInput } from '@/components/mobile-input';
import { SearchSelect } from '@/components/search-select';
import { ItemFormModal, type Item, type ItemFormState } from '@/components/item-form-modal';
import { ScanInput } from '@/components/scan-input';
import { clearPurchasePriceHintCache, LastPurchaseCostHint } from '@/components/purchase-price-history-modal';
import { findItemByScan } from '@/lib/barcode';

type BatchPricingMode = 'batch' | 'average' | 'last';

interface ReceiptLineForm {
  key: number;
  item_code: string;
  qty: string;
  free_qty: string;
  unit_price: string;
  sales_price: string;
  wholesale_price: string;
  pricing_mode: BatchPricingMode;
  discount: string;
  discount_type: DiscountType;
  batch_no: string;
  retail_min_qty: string;
  retail_max_qty: string;
  retail_min_price: string;
  retail_max_price: string;
  wholesale_min_qty: string;
  wholesale_max_qty: string;
  wholesale_min_price: string;
  wholesale_max_price: string;
  serial_numbers: string;
  auto_serial: boolean;
}

interface ReceiptForm {
  invoice_date: string;
  reference_no: string;
  supplier_code: string;
  purchase_order_no: string;
  store_id: string;
  discount: string;
  discount_type: DiscountType;
  cash_payment: string;
  cheque_payment: string;
  cheque_bank_id: string;
  cheque_bank_branch_id: string;
  cheque_no: string;
  cheque_account_no: string;
  cheque_release_date: string;
  items: ReceiptLineForm[];
}

let receiptLineKey = 1;

function blankReceiptLine(): ReceiptLineForm {
  return {
    key: receiptLineKey++,
    item_code: '',
    qty: '1',
    free_qty: '0',
    unit_price: '',
    sales_price: '',
    wholesale_price: '',
    pricing_mode: 'batch',
    discount: '0',
    discount_type: 'amount',
    batch_no: '',
    retail_min_qty: '',
    retail_max_qty: '',
    retail_min_price: '',
    retail_max_price: '',
    wholesale_min_qty: '',
    wholesale_max_qty: '',
    wholesale_min_price: '',
    wholesale_max_price: '',
    serial_numbers: '',
    auto_serial: true,
  };
}

function blankReceiptForm(): ReceiptForm {
  return {
    invoice_date: dateInputValue(),
    reference_no: '',
    supplier_code: '',
    purchase_order_no: '',
    store_id: '',
    discount: '0',
    discount_type: 'amount',
    cash_payment: '0',
    cheque_payment: '0',
    cheque_bank_id: '',
    cheque_bank_branch_id: '',
    cheque_no: '',
    cheque_account_no: '',
    cheque_release_date: '',
    items: [blankReceiptLine()],
  };
}

type ScanOutcome = { type: 'success' | 'error'; message: string };

/** Puts an item on a line and resets its prices and tracking details to that item's defaults. */
function applyItemToLine(
  line: ReceiptLineForm,
  itemCode: string,
  item: PurchaseItemOption | undefined
): ReceiptLineForm {
  return {
    ...line,
    item_code: itemCode,
    unit_price: String(numeric(item?.standard_purchase_price)),
    sales_price: String(numeric(item?.standard_sales_price)),
    wholesale_price: item?.wholesale_enabled ? String(numeric(item?.standard_wholesale_price)) : '',
    retail_min_qty: item?.retail_min_qty === null || item?.retail_min_qty === undefined ? '' : String(item.retail_min_qty),
    retail_max_qty: item?.retail_max_qty === null || item?.retail_max_qty === undefined ? '' : String(item.retail_max_qty),
    retail_min_price: item?.retail_min_price === null || item?.retail_min_price === undefined ? '' : String(item.retail_min_price),
    retail_max_price: item?.retail_max_price === null || item?.retail_max_price === undefined ? '' : String(item.retail_max_price),
    wholesale_min_qty: item?.wholesale_min_qty === null || item?.wholesale_min_qty === undefined ? '' : String(item.wholesale_min_qty),
    wholesale_max_qty: item?.wholesale_max_qty === null || item?.wholesale_max_qty === undefined ? '' : String(item.wholesale_max_qty),
    wholesale_min_price: item?.wholesale_min_price === null || item?.wholesale_min_price === undefined ? '' : String(item.wholesale_min_price),
    wholesale_max_price: item?.wholesale_max_price === null || item?.wholesale_max_price === undefined ? '' : String(item.wholesale_max_price),
    pricing_mode: (item?.default_batch_price_mode as BatchPricingMode | undefined) ?? 'batch',
    batch_no: '',
    serial_numbers: '',
  };
}

function discountAmount(baseAmount: number, value: string, type: DiscountType): number {
  const discountValue = numeric(value);

  if (discountValue <= 0) return 0;
  if (type === 'percent') {
    return Math.min(baseAmount, (baseAmount * discountValue) / 100);
  }

  return Math.min(baseAmount, discountValue);
}

/** Loaded rows plus the ones just added from this form, which a refresh that was already running may not have. */
function withCreated<T>(loaded: T[], created: T[], key: (row: T) => string | number): T[] {
  const known = new Set(loaded.map(key));
  return [...loaded, ...created.filter((row) => !known.has(key(row)))];
}

/** One row (# · item · billed · free · cost · discount · net · remove) when the form column is wide enough. */
const lineGrid =
  '@3xl/main:grid-cols-[1.25rem_minmax(0,2.4fr)_4rem_4rem_minmax(6.5rem,0.9fr)_minmax(8rem,0.9fr)_minmax(7.5rem,0.8fr)_2.25rem] @3xl/main:gap-1.5';

/** Ties the date in the page header to the form below it. */
const FORM_ID = 'purchase-receipt-form';

/** New purchase receipt (GRN), as a full page. */
export function PurchaseReceiptForm({ options, backHref, onSaved }: {
  options: PurchaseFormOptions;
  backHref: string;
  onSaved: (message: string, receiptId: number | null) => void;
}) {
  const { hasPermission } = useAuth();
  const canCreateSupplier = hasPermission('suppliers', 'can_create');
  const canCreateStore = hasPermission('stores', 'can_create');
  const canCreateItem = hasPermission('items', 'can_create');

  const { openOrders, chequeBanks } = options;
  const [created, setCreated] = useState<{ suppliers: SupplierOption[]; stores: PurchaseStore[]; items: PurchaseItemOption[] }>({ suppliers: [], stores: [], items: [] });
  const suppliers = useMemo(() => withCreated(options.suppliers, created.suppliers, (row) => row.Code), [options.suppliers, created.suppliers]);
  const stores = useMemo(() => withCreated(options.stores, created.stores, (row) => row.id), [options.stores, created.stores]);
  const items = useMemo(() => withCreated(options.items, created.items, (row) => row.item_code), [options.items, created.items]);

  const [form, setForm] = useState<ReceiptForm>(blankReceiptForm);
  const [quickSupplierOpen, setQuickSupplierOpen] = useState(false);
  const [quickStoreOpen, setQuickStoreOpen] = useState(false);
  const [quickSupplier, setQuickSupplier] = useState({ name: '', phone: '', address: '', type: 'normal' });
  const [quickStore, setQuickStore] = useState({ name: '', location: '' });
  const [newItemLine, setNewItemLine] = useState<{
    lineKey: number;
    initialValues: Partial<ItemFormState>;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<ScanOutcome | null>(null);

  const snapshot = JSON.stringify(form);
  const [initialSnapshot] = useState(snapshot);
  const leave = useLeaveGuard(snapshot !== initialSnapshot, backHref, saving);

  // Latest committed form for the scan handler, so fast scans build on each other in order.
  const formRef = useRef(form);
  useLayoutEffect(() => {
    formRef.current = form;
  });

  // New lines go on top: keep them in view when the item rows scroll.
  const lineListRef = useRef<HTMLDivElement>(null);
  const lineCountRef = useRef(form.items.length);
  useEffect(() => {
    if (form.items.length > lineCountRef.current) lineListRef.current?.scrollTo({ top: 0 });
    lineCountRef.current = form.items.length;
  }, [form.items.length]);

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
    const paid = numeric(form.cash_payment) + numeric(form.cheque_payment);
    const totalUnits = form.items.reduce(
      (sum, line) => sum + (Number(line.qty) || 0) + (Number(line.free_qty) || 0),
      0
    );
    return {
      gross,
      lineDiscount,
      headerDiscount,
      net,
      paid,
      balance: Math.max(0, net - paid),
      overpaid: paid > net,
      totalUnits,
    };
  }, [form]);

  const selectedOrder = openOrders.find(
    (order) => order.po_no === form.purchase_order_no
  );
  const availableOrders = openOrders.filter(
    (order) => !form.supplier_code || order.supplier_code === form.supplier_code
  );

  const blockReason = !form.supplier_code
    ? 'Select a supplier to continue.'
    : !form.store_id
      ? 'Select the store that receives the stock.'
      : form.items.some((line) => !line.item_code)
        ? 'Choose an item on every line.'
        : totals.overpaid
          ? 'Payment cannot exceed the receipt net amount.'
          : null;

  const createLineForItem = (
    item: PurchaseItemOption | undefined,
    quantity = 1,
    unitPrice?: number
  ): ReceiptLineForm => ({
    ...blankReceiptLine(),
    item_code: item?.item_code ?? '',
    qty: String(quantity),
    free_qty: '0',
    unit_price: String(unitPrice ?? numeric(item?.standard_purchase_price)),
    sales_price: String(numeric(item?.standard_sales_price)),
    wholesale_price: item?.wholesale_enabled ? String(numeric(item?.standard_wholesale_price)) : '',
    retail_min_qty: item?.retail_min_qty === null || item?.retail_min_qty === undefined ? '' : String(item.retail_min_qty),
    retail_max_qty: item?.retail_max_qty === null || item?.retail_max_qty === undefined ? '' : String(item.retail_max_qty),
    retail_min_price: item?.retail_min_price === null || item?.retail_min_price === undefined ? '' : String(item.retail_min_price),
    retail_max_price: item?.retail_max_price === null || item?.retail_max_price === undefined ? '' : String(item.retail_max_price),
    wholesale_min_qty: item?.wholesale_min_qty === null || item?.wholesale_min_qty === undefined ? '' : String(item.wholesale_min_qty),
    wholesale_max_qty: item?.wholesale_max_qty === null || item?.wholesale_max_qty === undefined ? '' : String(item.wholesale_max_qty),
    wholesale_min_price: item?.wholesale_min_price === null || item?.wholesale_min_price === undefined ? '' : String(item.wholesale_min_price),
    wholesale_max_price: item?.wholesale_max_price === null || item?.wholesale_max_price === undefined ? '' : String(item.wholesale_max_price),
    pricing_mode: (item?.default_batch_price_mode as BatchPricingMode | undefined) ?? 'batch',
  });

  /**
   * Applies one scanned item to the draft GRN (never posts, never moves stock).
   * A GRN keeps one line per item, so a repeat scan adds 1 to that line; against a
   * purchase order only ordered items are accepted, up to the remaining quantity.
   */
  const handleScan = (code: string) => {
    const item = findItemByScan(items, code);
    if (!item) {
      setScanNotice({
        type: 'error',
        message: `Unknown barcode "${code}". No item in this branch uses it. If it was just added, reload the page.`,
      });
      return;
    }

    const current = formRef.current;
    const label = `${item.item_code} - ${item.item_description}`;
    const serialHint = item.is_serialized ? ' Enter or scan the serial number for each unit.' : '';
    const order = openOrders.find((candidate) => candidate.po_no === current.purchase_order_no);
    const existing = current.items.find((line) => line.item_code === item.item_code);
    let next: ReceiptForm;
    let outcome: ScanOutcome;

    if (existing) {
      const qty = numeric(existing.qty) + 1;
      if (order) {
        const detail = order.details.find((candidate) => candidate.item_code === item.item_code);
        const remaining = detail ? detail.remaining_qty ?? detail.qty - detail.received_qty : 0;
        if (qty > remaining) {
          setScanNotice({ type: 'error', message: `Only ${remaining} of ${label} remain on ${order.po_no}.` });
          return;
        }
      }

      next = {
        ...current,
        items: current.items.map((line) => (line.key === existing.key ? { ...line, qty: String(qty) } : line)),
      };
      outcome = { type: 'success', message: `${label}: quantity is now ${qty}.${serialHint}` };
    } else {
      if (order) {
        setScanNotice({ type: 'error', message: `${label} is not on purchase order ${order.po_no}.` });
        return;
      }

      const blank = current.items.find((line) => !line.item_code);
      const newLine = createLineForItem(item);
      next = {
        ...current,
        // Newest line goes on top so it stays next to the scan box and Add Line button.
        items: [newLine, ...current.items.filter((line) => line.key !== blank?.key)],
      };
      outcome = {
        type: 'success',
        message: `${label} added.${item.is_batch ? ' Enter the batch number and batch sales price.' : ''}${serialHint}`,
      };
    }

    formRef.current = next;
    setForm(next);
    setScanNotice(outcome);
  };

  const changeSupplier = (supplierCode: string) => {
    setForm((current) => ({
      ...current,
      supplier_code: supplierCode,
      purchase_order_no:
        current.purchase_order_no
        && openOrders.some(
          (order) => order.po_no === current.purchase_order_no && order.supplier_code === supplierCode
        )
          ? current.purchase_order_no
          : '',
    }));
  };

  const changeOrder = (orderNo: string) => {
    const order = openOrders.find((candidate) => candidate.po_no === orderNo);
    if (!order) {
      setForm((current) => ({ ...current, purchase_order_no: '' }));
      return;
    }

    const orderLines = order.details
      .filter((detail) => (detail.remaining_qty ?? detail.qty - detail.received_qty) > 0)
      .map((detail) => {
        const item = items.find((candidate) => candidate.item_code === detail.item_code);
        return createLineForItem(
          item,
          detail.remaining_qty ?? detail.qty - detail.received_qty,
          numeric(detail.unit_price)
        );
      });

    setForm((current) => ({
      ...current,
      supplier_code: order.supplier_code,
      purchase_order_no: order.po_no,
      items: orderLines.length > 0 ? orderLines : current.items,
    }));
  };

  const updateLine = (
    key: number,
    field: keyof Omit<ReceiptLineForm, 'key'>,
    value: string
  ) => {
    setForm((current) => ({
      ...current,
      items: current.items.map((line) => {
        if (line.key !== key) return line;
        if (field !== 'item_code') return { ...line, [field]: value };

        return applyItemToLine(line, value, items.find((candidate) => candidate.item_code === value));
      }),
    }));
  };

  const toggleAutoSerial = (key: number, autoSerial: boolean) => {
    setForm((current) => ({
      ...current,
      items: current.items.map((line) =>
        line.key === key ? { ...line, auto_serial: autoSerial } : line
      ),
    }));
  };

  /** Opens the item form from a line's item picker, pre-filled with what was searched. */
  const openNewItem = (lineKey: number, query: string) => {
    // A scanned or typed number is a barcode; anything else starts the description.
    const looksLikeBarcode = /^\d{6,}$/.test(query);
    setNewItemLine({
      lineKey,
      initialValues: looksLikeBarcode ? { barcode: query } : { item_description: query },
    });
  };

  /** Adds the new item to the picker list and selects it on the line it was created from. */
  const handleItemCreated = (saved: Item) => {
    const lineKey = newItemLine?.lineKey;
    setCreated((current) => ({ ...current, items: [...current.items, saved] }));
    clearAllFormOptions();
    setNewItemLine(null);
    if (lineKey === undefined) return;

    setForm((current) => ({
      ...current,
      items: current.items.map((line) => (
        line.key === lineKey ? applyItemToLine(line, saved.item_code, saved) : line
      )),
    }));
    setScanNotice({
      type: 'success',
      message: `${saved.item_code} - ${saved.item_description} created and added. Enter the quantity and unit cost.`,
    });
  };

  const addLine = () => {
    setForm((current) => ({
      ...current,
      items: [blankReceiptLine(), ...current.items],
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

  const submitReceipt = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const response = await api.post<PurchaseReceipt>('/v1/purchase-receipts', {
        invoice_date: form.invoice_date,
        reference_no: form.reference_no || null,
        supplier_code: form.supplier_code,
        purchase_order_no: form.purchase_order_no || null,
        store_id: Number(form.store_id),
        discount: numeric(form.discount),
        discount_type: form.discount_type,
        cash_payment: numeric(form.cash_payment),
        cheque_payment: numeric(form.cheque_payment),
        items: form.items.map((line) => {
          const item = items.find((candidate) => candidate.item_code === line.item_code);
          return {
            item_code: line.item_code,
            qty: Number(line.qty),
            free_qty: Number(line.free_qty || 0),
            unit_price: numeric(line.unit_price),
            sales_price: item?.is_batch ? numeric(line.sales_price) : undefined,
            wholesale_price: item?.is_batch && item.wholesale_enabled ? numeric(line.wholesale_price) : undefined,
            retail_min_qty: item?.is_batch && item.wholesale_enabled ? (line.retail_min_qty ? Number(line.retail_min_qty) : null) : undefined,
            retail_max_qty: item?.is_batch && item.wholesale_enabled ? (line.retail_max_qty ? Number(line.retail_max_qty) : null) : undefined,
            retail_min_price: item?.is_batch && item.wholesale_enabled ? (line.retail_min_price ? Number(line.retail_min_price) : null) : undefined,
            retail_max_price: item?.is_batch && item.wholesale_enabled ? (line.retail_max_price ? Number(line.retail_max_price) : null) : undefined,
            wholesale_min_qty: item?.is_batch && item.wholesale_enabled ? (line.wholesale_min_qty ? Number(line.wholesale_min_qty) : null) : undefined,
            wholesale_max_qty: item?.is_batch && item.wholesale_enabled ? (line.wholesale_max_qty ? Number(line.wholesale_max_qty) : null) : undefined,
            wholesale_min_price: item?.is_batch && item.wholesale_enabled ? (line.wholesale_min_price ? Number(line.wholesale_min_price) : null) : undefined,
            wholesale_max_price: item?.is_batch && item.wholesale_enabled ? (line.wholesale_max_price ? Number(line.wholesale_max_price) : null) : undefined,
            price_mode: item?.is_batch ? line.pricing_mode : null,
            discount: numeric(line.discount),
            discount_type: line.discount_type,
            batch_no: item?.is_batch ? line.batch_no : null,
            auto_serial: Boolean(item?.is_serialized && line.auto_serial),
            serial_numbers: item?.is_serialized && !line.auto_serial
              ? parseSerialNumbers(line.serial_numbers)
              : [],
          };
        }),
        cheque: numeric(form.cheque_payment) > 0
          ? {
              bank_id: Number(form.cheque_bank_id),
              bank_branch_id: Number(form.cheque_bank_branch_id),
              cheque_no: form.cheque_no,
              account_no: form.cheque_account_no || null,
              release_date: form.cheque_release_date,
            }
          : null,
      });
      clearPurchasePriceHintCache();
      const receipt = response.data;
      onSaved(
        receipt?.Invoice_no
          ? `Purchase receipt ${receipt.Invoice_no} posted and stock updated successfully.`
          : 'Purchase receipt posted and stock updated successfully.',
        receipt?.id ?? null
      );
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, 'Unable to post the purchase receipt.'));
      setSaving(false);
    }
  };

  const submitQuickSupplier = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<SupplierOption>('/v1/suppliers', {
        name: quickSupplier.name,
        phone: quickSupplier.phone || null,
        address: quickSupplier.address || null,
        type: quickSupplier.type,
      });
      const created = response.data;
      if (created) {
        setCreated((current) => ({ ...current, suppliers: [...current.suppliers, created] }));
        clearAllFormOptions();
        setForm((current) => ({ ...current, supplier_code: created.Code, purchase_order_no: '' }));
      }
      setQuickSupplier({ name: '', phone: '', address: '', type: 'normal' });
      setQuickSupplierOpen(false);
    } catch (createError) {
      setError(getApiErrorMessage(createError, 'Unable to create supplier.'));
    } finally {
      setSaving(false);
    }
  };

  const submitQuickStore = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await api.post<PurchaseStore>('/v1/stores', {
        name: quickStore.name,
        location: quickStore.location || null,
      });
      const created = response.data;
      if (created) {
        setCreated((current) => ({ ...current, stores: [...current.stores, created] }));
        clearAllFormOptions();
        setForm((current) => ({ ...current, store_id: created.id.toString() }));
      }
      setQuickStore({ name: '', location: '' });
      setQuickStoreOpen(false);
    } catch (createError) {
      setError(getApiErrorMessage(createError, 'Unable to create store.'));
    } finally {
      setSaving(false);
    }
  };

  const summary = (
    <SummaryCard
      page
      icon={Calculator}
      title="Receipt Summary"
      meta={`${form.items.length} ${form.items.length === 1 ? 'line' : 'lines'} · ${totals.totalUnits} ${totals.totalUnits === 1 ? 'unit' : 'units'}`}
    >
      <div className="space-y-1.5 px-4 py-3">
        <SummaryRow label="Gross amount" value={formatCurrency(totals.gross)} />
        <SummaryRow label="Line discounts" value={totals.lineDiscount > 0 ? `− ${formatCurrency(totals.lineDiscount)}` : formatCurrency(0)} tone={totals.lineDiscount > 0 ? 'rose' : undefined} />
        <SummaryRow label="Receipt discount" value={totals.headerDiscount > 0 ? `− ${formatCurrency(totals.headerDiscount)}` : formatCurrency(0)} tone={totals.headerDiscount > 0 ? 'rose' : undefined} />
        <SummaryHighlight label="Net Payable" value={formatCurrency(totals.net)} />
        <SummaryRow label="Paid now" value={formatCurrency(totals.paid)} tone="emerald" />
      </div>
      {totals.overpaid && (
        <div className="flex items-start gap-2 border-t border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
          Payment exceeds the receipt net amount by {formatCurrency(totals.paid - totals.net)}.
        </div>
      )}
      <div className={`sticky bottom-0 flex items-center justify-between border-t px-4 py-3 ${totals.balance > 0 ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
        <span className={`inline-flex items-center gap-2 text-sm font-semibold ${totals.balance > 0 ? 'text-amber-800' : 'text-emerald-800'}`}>
          {totals.balance > 0 ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          {totals.balance > 0 ? 'Owed to supplier' : 'Fully paid'}
        </span>
        <span className={`text-lg font-bold tabular-nums ${totals.balance > 0 ? 'text-amber-900' : 'text-emerald-900'}`}>{formatCurrency(totals.balance)}</span>
      </div>
    </SummaryCard>
  );

  const actions = (
    <StickyFormFooter
      page
      blockReason={blockReason}
      readyText={`Ready to post · Net ${formatCurrency(totals.net)}`}
      saving={saving}
      savingLabel="Posting..."
      submitLabel="Post GRN"
      submitIcon={PackageCheck}
      onCancel={leave}
    />
  );

  return (
    <>
    <FormPage
      title="New Purchase Receipt"
      description="Posting a GRN immediately updates store stock and what is owed to the supplier."
      icon={PackagePlus}
      onBack={leave}
      actions={
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          Date
          <IconSlot icon={CalendarDays} className="w-44">
            <input type="date" value={form.invoice_date} onChange={(event) => setForm({ ...form, invoice_date: event.target.value })} form={FORM_ID} aria-label="Receipt date" className={`${iconInputClass} font-semibold`} required />
          </IconSlot>
        </label>
      }
    >
      <form id={FORM_ID} onSubmit={submitReceipt} className={formPageFormClass}>
        {error && !quickSupplierOpen && !quickStoreOpen && <OperationNotice type="error">{error}</OperationNotice>}

        <FormPageBody summary={summary} actions={actions}>
          <FormPanel label="Supplier and receipt">
            <FormGroup title="Supplier" icon={Truck}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
                <Field label="Supplier" required className="col-span-2 @2xl/main:col-span-8">
                  <div className="flex gap-1">
                    <IconSlot icon={Truck} className="flex-1">
                      <SearchSelect
                        value={form.supplier_code}
                        onChange={changeSupplier}
                        options={suppliers.map((supplier) => ({
                          value: supplier.Code,
                          label: `${supplier.Code} - ${supplier.name}`,
                        }))}
                        placeholder="Select supplier"
                        searchPlaceholder="Search suppliers..."
                        className={iconInputClass}
                        required
                      />
                    </IconSlot>
                    {canCreateSupplier && <QuickAddButton icon={Plus} onClick={() => { setError(null); setQuickSupplierOpen(true); }} title="Add a new supplier" />}
                  </div>
                </Field>
                <Field label="Supplier Invoice No." className="col-span-2 @2xl/main:col-span-4">
                  <IconSlot icon={Hash}>
                    <input value={form.reference_no} onChange={(event) => setForm({ ...form, reference_no: event.target.value })} placeholder="Optional" className={iconInputClass} />
                  </IconSlot>
                </Field>
              </div>
            </FormGroup>
            <FormGroup title="Receive" icon={Store}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)] @2xl/main:grid-cols-12">
                <Field label="Receiving Store" required className="col-span-2 @md/main:col-span-1 @2xl/main:col-span-6">
                  <div className="flex gap-1">
                    <IconSlot icon={Warehouse} className="flex-1">
                      <SearchSelect
                        value={form.store_id}
                        onChange={(value) => setForm({ ...form, store_id: value })}
                        options={stores.map((store) => ({
                          value: String(store.id),
                          label: store.name,
                          description: store.location || undefined,
                        }))}
                        placeholder="Select store"
                        searchPlaceholder="Search stores..."
                        className={iconInputClass}
                        required
                      />
                    </IconSlot>
                    {canCreateStore && <QuickAddButton icon={Plus} onClick={() => { setError(null); setQuickStoreOpen(true); }} title="Add a new store" />}
                  </div>
                </Field>
                <Field label="Purchase Order" hint={selectedOrder ? `${selectedOrder.details.length} order lines` : 'Optional'} className="col-span-2 @md/main:col-span-1 @2xl/main:col-span-6">
                  <IconSlot icon={ClipboardList}>
                    <SearchSelect
                      value={form.purchase_order_no}
                      onChange={changeOrder}
                      options={availableOrders.map((order) => ({
                        value: order.po_no,
                        label: order.po_no,
                        description: order.supplier?.name ?? order.supplier_code,
                      }))}
                      title="Select purchase order"
                      emptyOption="Direct receipt (No PO)"
                      searchPlaceholder="Search purchase orders..."
                      className={iconInputClass}
                    />
                  </IconSlot>
                </Field>
              </div>
            </FormGroup>
          </FormPanel>

          {/* With several items only the rows scroll, so the payment fields stay in view. */}
          <FormPanel label="Items" className={`flex flex-col overflow-hidden ${form.items.length > 1 ? 'lg:min-h-[14rem] lg:shrink' : 'shrink-0'}`}>
            <ItemsToolbar
              scanNotice={scanNotice}
              scan={<ScanInput onScan={handleScan} placeholder="Scan barcode + Enter" className="min-w-40 flex-1 @2xl/main:max-w-72" />}
              onAdd={selectedOrder ? undefined : addLine}
            />

            <LineHeader columns={['Item', 'Billed', 'Free', 'Unit Cost', 'Discount', 'Line Net']} gridClassName={`shrink-0 px-[var(--panel-p)] py-1.5 @3xl/main:grid ${lineGrid}`} />

            <div ref={lineListRef} className="min-h-0 divide-y divide-slate-100 overflow-y-auto">
              {form.items.map((line, lineIndex) => {
                const item = items.find((candidate) => candidate.item_code === line.item_code);
                const orderDetail = selectedOrder?.details.find(
                  (detail) => detail.item_code === line.item_code
                );
                const maxQuantity =
                  orderDetail?.remaining_qty ??
                  (orderDetail ? orderDetail.qty - orderDetail.received_qty : undefined);
                const lineUnits = (Number(line.qty) || 0) + (Number(line.free_qty) || 0);
                const baseTotal = numeric(line.qty) * numeric(line.unit_price);
                const lineNet = Math.max(0, baseTotal - discountAmount(baseTotal, line.discount, line.discount_type));

                return (
                  <div key={line.key} className="px-[var(--panel-p)] py-2 transition hover:bg-slate-50/50">
                    <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 @3xl/main:hidden">
                      <LineNumber value={lineIndex + 1} />
                      Item line
                    </div>

                    <div className={`grid grid-cols-2 gap-2 @xl/main:grid-cols-12 @3xl/main:items-start ${lineGrid}`}>
                      <span className="hidden h-[var(--field-h)] items-center justify-center @3xl/main:flex">
                        <LineNumber value={lineIndex + 1} />
                      </span>
                      <LineField label="Item" required className="col-span-2 @xl/main:col-span-8 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                        <IconSlot icon={Package}>
                          <SearchSelect
                            value={line.item_code}
                            onChange={(value) => updateLine(line.key, 'item_code', value)}
                            options={items.map((candidate) => ({
                              value: candidate.item_code,
                              label: `${candidate.item_code} - ${candidate.item_description}`,
                              keywords: candidate.barcode,
                              disabled: form.items.some(
                                (existing) => existing.key !== line.key && existing.item_code === candidate.item_code
                              ),
                            }))}
                            placeholder="Select item"
                            searchPlaceholder="Search by code, description or barcode..."
                            createAction={
                              canCreateItem
                                ? {
                                    label: 'Add new item',
                                    onCreate: (query) => openNewItem(line.key, query),
                                  }
                                : undefined
                            }
                            className={iconInputClass}
                            disabled={Boolean(selectedOrder)}
                            required
                          />
                        </IconSlot>
                      </LineField>
                      <LineField label="Billed Qty" required className="@xl/main:col-span-2 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                        <input type="number" min="1" max={maxQuantity} value={line.qty} onChange={(event) => updateLine(line.key, 'qty', event.target.value)} className={`${fieldClass} text-center tabular-nums`} required />
                      </LineField>
                      <LineField label="Free Qty" className="@xl/main:col-span-2 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                        <input type="number" min="0" value={line.free_qty} onChange={(event) => updateLine(line.key, 'free_qty', event.target.value)} className={`${fieldClass} text-center tabular-nums`} placeholder="0" />
                      </LineField>
                      <LineField label="Unit Cost" required className="@xl/main:col-span-3 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                        <input type="number" min="0" step="0.01" value={line.unit_price} onChange={(event) => updateLine(line.key, 'unit_price', event.target.value)} className={`${fieldClass} text-right tabular-nums`} placeholder="0.00" required />
                      </LineField>
                      <LineField label="Discount" className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                        <DiscountInput
                          type={line.discount_type}
                          value={line.discount}
                          onTypeChange={(value) => updateLine(line.key, 'discount_type', value)}
                          onValueChange={(value) => updateLine(line.key, 'discount', value)}
                        />
                      </LineField>
                      <LineField label="Line Net" className="@xl/main:col-span-4 @3xl/main:col-span-1" labelClassName={pageLineLabelClass}>
                        <div className="flex h-[var(--field-h)] items-center justify-end rounded-xl bg-indigo-50 px-2 text-sm font-bold tabular-nums text-indigo-900">
                          {formatCurrency(lineNet)}
                        </div>
                      </LineField>
                      {!selectedOrder && (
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
                      )}
                    </div>

                    {item && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 @3xl/main:pl-6 [&>span]:py-0.5">
                        <Badge icon={Boxes} tone="emerald">{lineUnits} into stock</Badge>
                        {maxQuantity !== undefined && <Badge icon={ClipboardList} tone="indigo">{maxQuantity} left on order</Badge>}
                        <div className="min-w-0 max-w-full [&>button]:mt-0">
                          <LastPurchaseCostHint itemCode={line.item_code} itemName={item.item_description} enteredPrice={line.unit_price} />
                        </div>
                      </div>
                    )}

                    {(item?.is_batch || item?.is_serialized) && (
                      <div className="mt-1.5 space-y-1.5 @3xl/main:ml-6">
                          {item.is_batch && (
                            <div className="rounded-xl border border-amber-200/80 bg-amber-50/30 px-2.5 py-2">
                              <div className="mb-1.5 flex items-center gap-2">
                                <Tag className="h-4 w-4 text-amber-700" />
                                <span className="text-xs font-semibold text-amber-900">
                                  Batch &amp; sales price
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-2 @3xl/main:grid-cols-4">
                                <Field label="Default Sales Price Mode">
                                  <select
                                    value={line.pricing_mode}
                                    onChange={(event) => updateLine(line.key, 'pricing_mode', event.target.value)}
                                    className={fieldClass}
                                  >
                                    <option value="batch">Batch price</option>
                                    <option value="average">Average of all batches</option>
                                    <option value="last">Last batch price</option>
                                  </select>
                                </Field>
                                <Field label="Batch Number" required>
                                  <input
                                    value={line.batch_no}
                                    onChange={(event) => updateLine(line.key, 'batch_no', event.target.value)}
                                    className={fieldClass}
                                    placeholder="Supplier batch / lot"
                                    required
                                  />
                                </Field>
                                <Field label={item.wholesale_enabled ? 'Batch Retail Price' : 'Batch Sales Price'} required>
                                  <input
                                    type="number"
                                    min="0.01"
                                    step="0.01"
                                    value={line.sales_price}
                                    onChange={(event) =>
                                      setForm((current) => ({
                                        ...current,
                                        items: current.items.map((candidate) =>
                                          candidate.key === line.key
                                            ? {
                                                ...candidate,
                                                sales_price: event.target.value,
                                                retail_min_price: event.target.value,
                                              }
                                            : candidate
                                        ),
                                      }))
                                    }
                                    className={fieldClass}
                                    placeholder="0.00"
                                    required
                                  />
                                </Field>
                                {item.wholesale_enabled && (
                                  <Field label="Batch Wholesale Price" required>
                                    <input
                                      type="number"
                                      min="0.01"
                                      step="0.01"
                                      value={line.wholesale_price}
                                      onChange={(event) =>
                                        setForm((current) => ({
                                          ...current,
                                          items: current.items.map((candidate) =>
                                            candidate.key === line.key
                                              ? {
                                                  ...candidate,
                                                  wholesale_price: event.target.value,
                                                  wholesale_min_price: event.target.value,
                                                }
                                              : candidate
                                          ),
                                        }))
                                      }
                                      className={fieldClass}
                                      placeholder="0.00"
                                      required
                                    />
                                  </Field>
                                )}
                              </div>

                              {item.wholesale_enabled && (
                                <div className="mt-2 grid gap-2 @3xl/main:grid-cols-2">
                                  {(['retail', 'wholesale'] as const).map((tier) => (
                                    <div key={tier} className="rounded-xl border border-amber-200/60 bg-white/70 p-2">
                                      <p className="mb-1 text-[11px] font-semibold text-amber-900">
                                        {tier === 'retail' ? 'Retail' : 'Wholesale'} allowed range
                                      </p>
                                      <div className="grid grid-cols-2 gap-2 @lg/main:grid-cols-4">
                                        {([
                                          ['min_qty', 'Min Qty'],
                                          ['max_qty', 'Max Qty'],
                                          ['min_price', 'Min Price'],
                                          ['max_price', 'Max Price'],
                                        ] as const).map(([suffix, fieldLabel]) => {
                                          const field = `${tier}_${suffix}` as keyof ReceiptLineForm;
                                          return (
                                            <Field key={field} label={fieldLabel}>
                                              <input
                                                type="number"
                                                min={suffix.includes('qty') ? 1 : 0}
                                                step={suffix.includes('qty') ? 1 : 0.01}
                                                value={String(line[field] ?? '')}
                                                onChange={(event) =>
                                                  updateLine(line.key, field as keyof Omit<ReceiptLineForm, 'key'>, event.target.value)
                                                }
                                                placeholder="No limit"
                                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400"
                                              />
                                            </Field>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {item.is_serialized && (
                            <div className="rounded-xl border border-dashed border-indigo-200 bg-indigo-50/40 px-2.5 py-1.5">
                              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                <div className="flex items-center gap-2">
                                  <Tag className="h-4 w-4 text-indigo-700" />
                                  <span className="text-xs font-semibold text-slate-700">
                                    Serial Numbers ({lineUnits} required)
                                  </span>
                                </div>
                                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                                  <input
                                    type="checkbox"
                                    checked={line.auto_serial}
                                    onChange={(event) => toggleAutoSerial(line.key, event.target.checked)}
                                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                  />
                                  Auto-generate serial numbers on posting
                                </label>
                              </div>

                              {line.auto_serial ? (
                                <p className="rounded-xl border border-dashed border-indigo-200 bg-white px-3 py-1.5 text-xs text-indigo-700">
                                  {lineUnits} serial numbers ({line.item_code}-000001 format) will be generated automatically when this GRN is posted.
                                </p>
                              ) : (
                                <div data-serial-group className="grid grid-cols-2 gap-2 @2xl/main:grid-cols-3 @4xl/main:grid-cols-5">
                                  {serialInputRows(line.serial_numbers, line.qty, line.free_qty).map((serialNo, serialIndex) => (
                                    <input
                                      key={serialIndex}
                                      value={serialNo}
                                      onKeyDown={focusNextSerialInput}
                                      autoComplete="off"
                                      onChange={(event) =>
                                        updateLine(
                                          line.key,
                                          'serial_numbers',
                                          updateSerialInput(line.serial_numbers, line.qty, line.free_qty, serialIndex, event.target.value)
                                        )
                                      }
                                      className={`${fieldClass} font-mono`}
                                      placeholder={`Serial #${serialIndex + 1}`}
                                      required
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </FormPanel>

          <FormPanel label="Discount and payment">
            <FormGroup title="Discount" icon={Tag}>
              <Field label="Receipt Discount" className="@2xl/main:max-w-[calc(50%-var(--row-gap)/2)]">
                <DiscountInput
                  type={form.discount_type}
                  value={form.discount}
                  onTypeChange={(value) => setForm({ ...form, discount_type: value })}
                  onValueChange={(value) => setForm({ ...form, discount: value })}
                />
              </Field>
            </FormGroup>
            <FormGroup title="Paid Now" icon={Banknote}>
              <div className="grid grid-cols-2 gap-[var(--row-gap)]">
                <Field label="Cash">
                  <MoneyInput icon={Banknote} value={form.cash_payment} onChange={(value) => setForm({ ...form, cash_payment: value })} />
                </Field>
                <Field label="Cheque">
                  <MoneyInput icon={ScrollText} value={form.cheque_payment} onChange={(value) => setForm({ ...form, cheque_payment: value })} />
                </Field>
              </div>
              <p className="form-page-extra mt-1 text-xs leading-4 text-slate-500">Leave both at 0 to owe the full amount to the supplier.</p>
            </FormGroup>
            {numeric(form.cheque_payment) > 0 && (
              <FormGroup title="Cheque" icon={ScrollText}>
                <ChequeEntryFields
                  compact
                  banks={chequeBanks}
                  dateLabel="Release Date"
                  ownAccount
                  value={{
                    bank_id: form.cheque_bank_id,
                    bank_branch_id: form.cheque_bank_branch_id,
                    cheque_no: form.cheque_no,
                    account_no: form.cheque_account_no,
                    date: form.cheque_release_date,
                  }}
                  onChange={(cheque) =>
                    setForm({
                      ...form,
                      cheque_bank_id: cheque.bank_id,
                      cheque_bank_branch_id: cheque.bank_branch_id,
                      cheque_no: cheque.cheque_no,
                      cheque_account_no: cheque.account_no,
                      cheque_release_date: cheque.date,
                    })
                  }
                />
              </FormGroup>
            )}
          </FormPanel>
        </FormPageBody>
      </form>
    </FormPage>

      {quickSupplierOpen && (
        <OperationModal title="Add Supplier" description="Create a supplier without leaving the GRN." onClose={() => !saving && setQuickSupplierOpen(false)} width="max-w-xl">
          <form onSubmit={submitQuickSupplier} className="space-y-4 p-6">
            {error && <OperationNotice type="error">{error}</OperationNotice>}
            <OperationField label="Supplier Name" required>
              <input value={quickSupplier.name} onChange={(event) => setQuickSupplier({ ...quickSupplier, name: event.target.value })} className={inputClass} required />
            </OperationField>
            <OperationField label="Supplier Type" required>
              <select value={quickSupplier.type} onChange={(event) => setQuickSupplier({ ...quickSupplier, type: event.target.value })} className={inputClass} required>
                <option value="normal">Inventory supplier</option>
                <option value="service">Service supplier</option>
              </select>
            </OperationField>
            <OperationField label="Phone">
              <MobileInput allowLandline value={quickSupplier.phone} onChange={(phone) => setQuickSupplier({ ...quickSupplier, phone })} className={inputClass} />
            </OperationField>
            <OperationField label="Address">
              <textarea value={quickSupplier.address} onChange={(event) => setQuickSupplier({ ...quickSupplier, address: event.target.value })} className={inputClass} rows={3} />
            </OperationField>
            <OperationActions saving={saving} submitLabel="Add Supplier" onCancel={() => setQuickSupplierOpen(false)} disabled={!quickSupplier.name.trim()} />
          </form>
        </OperationModal>
      )}

      {quickStoreOpen && (
        <OperationModal title="Add Store" description="Create a receiving store without leaving the GRN." onClose={() => !saving && setQuickStoreOpen(false)} width="max-w-xl">
          <form onSubmit={submitQuickStore} className="space-y-4 p-6">
            {error && <OperationNotice type="error">{error}</OperationNotice>}
            <OperationField label="Store Name" required>
              <input value={quickStore.name} onChange={(event) => setQuickStore({ ...quickStore, name: event.target.value })} className={inputClass} required />
            </OperationField>
            <OperationField label="Location">
              <input value={quickStore.location} onChange={(event) => setQuickStore({ ...quickStore, location: event.target.value })} className={inputClass} />
            </OperationField>
            <OperationActions saving={saving} submitLabel="Add Store" onCancel={() => setQuickStoreOpen(false)} disabled={!quickStore.name.trim()} />
          </form>
        </OperationModal>
      )}

      {newItemLine && (
        <ItemFormModal
          initialValues={newItemLine.initialValues}
          onClose={() => setNewItemLine(null)}
          onSaved={handleItemCreated}
        />
      )}
    </>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';
