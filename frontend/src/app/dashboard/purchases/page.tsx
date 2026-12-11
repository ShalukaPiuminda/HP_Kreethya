'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Layers,
  PackageCheck,
  Plus,
  Printer,
  Receipt,
  RefreshCcw,
  Search,
  Store,
  Tag,
  Trash2,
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
import { useUrlQuery } from '@/lib/url-query';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, parseSerialNumbers } from '@/lib/inventory';
import {
  dateInputValue,
  displayDate,
  numeric,
  PurchaseItemOption,
  PurchaseOrder,
  PurchaseReceipt,
  PurchaseStore,
  SupplierOption,
} from '@/lib/purchases';
import { ChequeEntryFields } from '@/components/cheque-entry-fields';
import type { ChequeBank, PaymentOptions } from '@/lib/payment-options';
import { PHONE_PATTERN, PHONE_TITLE } from '@/lib/phone';
import { SearchSelect } from '@/components/search-select';
import { ItemFormModal, type Item, type ItemFormState } from '@/components/item-form-modal';
import { ScanInput } from '@/components/scan-input';
import { clearPurchasePriceHintCache, LastPurchaseCostHint } from '@/components/purchase-price-history-modal';
import { findItemByScan } from '@/lib/barcode';
import { saveChangesConfirm, useConfirm } from '@/components/confirm-dialog';
import { GrnDetailModal } from '@/components/grn-detail-modal';
import { FormSection } from '@/components/invoice-form-ui';

type BatchPricingMode = 'batch' | 'average' | 'last';
type DiscountType = 'amount' | 'percent';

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

interface GrnSerialEditState {
  receipt: PurchaseReceipt;
  selectedDetailId: number;
  serialsByDetail: Record<number, string>;
}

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

function serialInputRows(value: string, qty: string, freeQty: string): string[] {
  const count = Math.max(0, Number(qty || 0) + Number(freeQty || 0));
  const serials = parseSerialNumbers(value);

  return Array.from({ length: count }, (_, index) => serials[index] || '');
}

function updateSerialInput(value: string, qty: string, freeQty: string, index: number, serialNo: string): string {
  const serials = serialInputRows(value, qty, freeQty);
  serials[index] = serialNo;

  return serials.filter(Boolean).join('\n');
}

function openBarcodeLabels(receiptId: number, autoPrint = false) {
  window.open(`/dashboard/purchases/${receiptId}/barcodes${autoPrint ? '?auto=1' : ''}`, '_blank');
}

function openGrnPrint(receiptId: number) {
  window.open(`/dashboard/purchases/${receiptId}/print`, '_blank');
}

/** Enter in a serial box (e.g. from a scanner) moves to the next serial box instead of posting the GRN. */
function focusNextSerialInput(event: React.KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;

  event.preventDefault();
  const group = event.currentTarget.closest('[data-serial-group]');
  const inputs = Array.from(group?.querySelectorAll<HTMLInputElement>('input') ?? []);
  inputs[inputs.indexOf(event.currentTarget) + 1]?.focus();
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

export default function PurchasesPage() {
  const { hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('purchases', 'can_read');
  const canCreate = hasPermission('purchases', 'can_create');
  const canCreateSupplier = hasPermission('suppliers', 'can_create');
  const canCreateStore = hasPermission('stores', 'can_create');
  const canCreateItem = hasPermission('items', 'can_create');

  const [receipts, setReceipts] = useState<PurchaseReceipt[]>([]);
  const [openOrders, setOpenOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [items, setItems] = useState<PurchaseItemOption[]>([]);
  const [stores, setStores] = useState<PurchaseStore[]>([]);
  const [chequeBanks, setChequeBanks] = useState<ChequeBank[]>([]);
  const [form, setForm] = useState<ReceiptForm>(blankReceiptForm);
  const [showForm, setShowForm] = useState(false);
  const [viewingReceipt, setViewingReceipt] = useState<PurchaseReceipt | null>(null);
  const [loadingViewingReceipt, setLoadingViewingReceipt] = useState(false);
  const [serialEdit, setSerialEdit] = useState<GrnSerialEditState | null>(null);
  const [quickSupplierOpen, setQuickSupplierOpen] = useState(false);
  const [quickStoreOpen, setQuickStoreOpen] = useState(false);
  const [quickSupplier, setQuickSupplier] = useState({ name: '', phone: '', address: '', type: 'normal' });
  const [quickStore, setQuickStore] = useState({ name: '', location: '' });
  const [newItemLine, setNewItemLine] = useState<{
    lineKey: number;
    initialValues: Partial<ItemFormState>;
  } | null>(null);
  const [search, setSearch] = useState('');
  useUrlQuery(setSearch);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  // GRN just posted, so the notice can offer its barcode labels.
  const [labelReceiptId, setLabelReceiptId] = useState<number | null>(null);
  const [scanNotice, setScanNotice] = useState<ScanOutcome | null>(null);
  // Latest committed form for the scan handler, so fast scans build on each other in order.
  const formRef = useRef(form);

  useLayoutEffect(() => {
    formRef.current = form;
  });

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [receiptResponse, orderResponse, supplierResponse, itemResponse, storeResponse, paymentOptionResponse] =
        await Promise.all([
          api.getAll<PurchaseReceipt>('/v1/purchase-receipts'),
          api.get<PurchaseOrder[]>('/v1/purchase-orders/open'),
          api.getAll<SupplierOption>('/v1/suppliers'),
          api.getAll<PurchaseItemOption>('/v1/items'),
          api.getAll<PurchaseStore>('/v1/stores'),
          api.get<PaymentOptions>('/v1/payment-options'),
        ]);

      setReceipts(receiptResponse.data ?? []);
      setOpenOrders(orderResponse.data ?? []);
      setSuppliers(supplierResponse.data ?? []);
      setItems(itemResponse.data ?? []);
      setStores(storeResponse.data ?? []);
      setChequeBanks(paymentOptionResponse.data?.cheque_banks ?? []);
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to load purchase receipts.'),
      });
    } finally {
      setLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    const timer = window.setTimeout(loadData, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const filteredReceipts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return receipts.filter((receipt) => {
      const matchesStatus =
        statusFilter === 'all' || receipt.payment_status === statusFilter;
      const matchesSearch =
        !term
        || receipt.Invoice_no.toLowerCase().includes(term)
        || receipt.Ref_no?.toLowerCase().includes(term)
        || receipt.supplier?.name.toLowerCase().includes(term)
        || receipt.supplier_code.toLowerCase().includes(term);
      return matchesStatus && matchesSearch;
    });
  }, [receipts, search, statusFilter]);

  const metrics = useMemo(() => ({
    receipts: receipts.length,
    units: receipts.reduce(
      (sum, receipt) => sum + receipt.details.reduce((lineSum, line) => lineSum + line.QTY + numeric(line.free_qty), 0),
      0
    ),
    purchased: receipts.reduce((sum, receipt) => sum + numeric(receipt.Net_Amount), 0),
    outstanding: receipts.reduce(
      (sum, receipt) => sum + Math.max(0, numeric(receipt.Net_Amount) - numeric(receipt.paid_amount)),
      0
    ),
  }), [receipts]);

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

  if (!canRead) {
    return (
      <OperationNotice type="error">
        You do not have permission to view purchase receipts.
      </OperationNotice>
    );
  }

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

  const openCreate = () => {
    setForm(blankReceiptForm());
    setNotice(null);
    setScanNotice(null);
    setShowForm(true);
  };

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
    setItems((current) => [...current, saved]);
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
    setNotice(null);
    setLabelReceiptId(null);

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

      setShowForm(false);
      await loadData();
      const receipt = response.data;
      setLabelReceiptId(receipt?.id ?? null);
      setNotice({
        type: 'success',
        message: receipt?.Invoice_no
          ? `Purchase receipt ${receipt.Invoice_no} posted and stock updated successfully.`
          : 'Purchase receipt posted and stock updated successfully.',
      });
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to post the purchase receipt.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const openViewReceipt = async (receipt: PurchaseReceipt) => {
    setViewingReceipt(receipt);
    setLoadingViewingReceipt(true);
    try {
      const response = await api.get<PurchaseReceipt>(`/v1/purchase-receipts/${receipt.id}`);
      if (response.data) {
        setViewingReceipt(response.data);
      }
    } catch {
      // Keep existing receipt if network fetch fails
    } finally {
      setLoadingViewingReceipt(false);
    }
  };

  const openSerialEditModal = (receipt: PurchaseReceipt, preferredDetailId?: number) => {
    const serialized = receipt.details.filter(
      (line) => line.item?.is_serialized || (line.serial_numbers?.length ?? 0) > 0
    );
    if (serialized.length === 0) return;

    const targetDetailId =
      preferredDetailId && serialized.some((d) => d.id === preferredDetailId)
        ? preferredDetailId
        : serialized[0].id;

    const serialsMap: Record<number, string> = {};
    for (const detail of serialized) {
      serialsMap[detail.id] = (detail.serial_numbers ?? []).join('\n');
    }

    setSerialEdit({
      receipt,
      selectedDetailId: targetDetailId,
      serialsByDetail: serialsMap,
    });
    setNotice(null);
  };

  const submitSerialEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!serialEdit) return;

    const serializedList = serialEdit.receipt.details.filter(
      (line) => line.item?.is_serialized || (line.serial_numbers?.length ?? 0) > 0
    );
    const currentDetail =
      serializedList.find((d) => d.id === serialEdit.selectedDetailId) ?? serializedList[0];
    if (!currentDetail) return;

    const currentSerials = serialEdit.serialsByDetail[currentDetail.id] ?? '';

    if (
      !(await confirm(
        saveChangesConfirm(
          `serial numbers for ${currentDetail.Item_code}`,
          'The serial numbers recorded on this GRN line will be replaced with the list you entered.'
        )
      ))
    )
      return;

    setSaving(true);
    setNotice(null);
    try {
      const serialsArray = parseSerialNumbers(currentSerials);
      await api.patch(`/v1/purchase-receipts/${serialEdit.receipt.id}/serials`, {
        detail_id: currentDetail.id,
        serial_numbers: serialsArray,
      });

      const updatedDetails = serialEdit.receipt.details.map((d) =>
        d.id === currentDetail.id ? { ...d, serial_numbers: serialsArray } : d
      );
      const updatedReceipt = { ...serialEdit.receipt, details: updatedDetails };

      setSerialEdit((curr) =>
        curr ? { ...curr, receipt: updatedReceipt } : null
      );

      await loadData();
      if (viewingReceipt && viewingReceipt.id === serialEdit.receipt.id) {
        try {
          const refreshed = await api.get<PurchaseReceipt>(`/v1/purchase-receipts/${serialEdit.receipt.id}`);
          if (refreshed.data) {
            setViewingReceipt(refreshed.data);
          }
        } catch {
          // Keep current
        }
      }
      setNotice({
        type: 'success',
        message: `Serial numbers for ${currentDetail.Item_code} updated successfully.`,
      });

      if (serializedList.length <= 1) {
        setSerialEdit(null);
      }
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to update GRN serial numbers.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const submitQuickSupplier = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const response = await api.post<SupplierOption>('/v1/suppliers', {
        name: quickSupplier.name,
        phone: quickSupplier.phone || null,
        address: quickSupplier.address || null,
        type: quickSupplier.type,
      });
      const created = response.data;
      if (created) {
        setSuppliers((current) => [...current, created].sort((a, b) => a.Code.localeCompare(b.Code)));
        setForm((current) => ({ ...current, supplier_code: created.Code, purchase_order_no: '' }));
      }
      setQuickSupplier({ name: '', phone: '', address: '', type: 'normal' });
      setQuickSupplierOpen(false);
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to create supplier.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const submitQuickStore = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const response = await api.post<PurchaseStore>('/v1/stores', {
        name: quickStore.name,
        location: quickStore.location || null,
      });
      const created = response.data;
      if (created) {
        setStores((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
        setForm((current) => ({ ...current, store_id: created.id.toString() }));
      }
      setQuickStore({ name: '', location: '' });
      setQuickStoreOpen(false);
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to create store.'),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Procurement"
        title="Purchase Receipts"
        description="Receive supplier deliveries into a store, preserve batch and serial tracking, and create the supplier payable."
        icon={PackageCheck}
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={openCreate}
              disabled={suppliers.length === 0 || items.length === 0 || stores.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
            >
              <Plus className="h-4 w-4" />
              New GRN
            </button>
          ) : undefined
        }
      />

      {notice && (
        <OperationNotice type={notice.type}>
          <span className="flex flex-wrap items-center gap-3">
            <span>{notice.message}</span>
            {notice.type === 'success' && labelReceiptId && (
              <button
                type="button"
                onClick={() => openGrnPrint(labelReceiptId)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-indigo-700"
              >
                <FileText className="h-3.5 w-3.5" />
                Print GRN
              </button>
            )}
            {notice.type === 'success' && labelReceiptId && (
              <button
                type="button"
                onClick={() => openBarcodeLabels(labelReceiptId, true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-700"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Barcode Labels
              </button>
            )}
          </span>
        </OperationNotice>
      )}

      {(suppliers.length === 0 || items.length === 0 || stores.length === 0) && !loading && (
        <OperationNotice type="error">
          Suppliers, items, and at least one store are required before receiving stock.
        </OperationNotice>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Receipts" value={metrics.receipts.toLocaleString()} tone="indigo" />
        <OperationMetric label="Units Received" value={metrics.units.toLocaleString()} tone="emerald" />
        <OperationMetric label="Purchase Value" value={formatCurrency(metrics.purchased)} />
        <OperationMetric label="Supplier Outstanding" value={formatCurrency(metrics.outstanding)} tone="amber" />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search GRN, supplier invoice, or supplier"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-300 focus:bg-white focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700"
            >
              <option value="all">All payment statuses</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
            </select>
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="rounded-xl border border-slate-200 p-2.5 text-slate-500 transition hover:bg-slate-50 hover:text-indigo-600 disabled:opacity-50"
              title="Refresh"
            >
              <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-left text-sm">
            <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Receipt</th>
                <th className="px-5 py-3.5">Supplier</th>
                <th className="px-5 py-3.5">Order / Store</th>
                <th className="px-5 py-3.5 text-right">Items</th>
                <th className="px-5 py-3.5 text-right">Net Amount</th>
                <th className="px-5 py-3.5 text-right">Outstanding</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={8} label="Loading purchase receipts..." />
              ) : filteredReceipts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-14 text-center text-slate-400">
                    No purchase receipts match the current filters.
                  </td>
                </tr>
              ) : filteredReceipts.map((receipt) => {
                const units = receipt.details.reduce((sum, line) => sum + line.QTY + numeric(line.free_qty), 0);
                const outstanding = Math.max(
                  0,
                  numeric(receipt.Net_Amount) - numeric(receipt.paid_amount)
                );
                const serializedDetails = receipt.details.filter((line) => line.item?.is_serialized || (line.serial_numbers?.length ?? 0) > 0);
                return (
                  <tr
                    key={receipt.id}
                    onClick={() => openViewReceipt(receipt)}
                    className="group cursor-pointer transition hover:bg-slate-50/90"
                    title="Click to view GRN details"
                  >
                    <td className="px-5 py-4">
                      <div className="font-mono text-xs font-bold text-indigo-700 group-hover:text-indigo-900 group-hover:underline">
                        {receipt.Invoice_no}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{displayDate(receipt.Invoice_date)}</div>
                      {receipt.Ref_no && <div className="mt-1 text-xs text-slate-400">Ref: {receipt.Ref_no}</div>}
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-semibold text-slate-900">{receipt.supplier?.name ?? receipt.supplier_code}</div>
                      <div className="mt-1 font-mono text-xs text-slate-400">{receipt.supplier_code}</div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-mono text-xs font-semibold text-slate-700">
                        {receipt.purchase_order_no || 'Direct receipt'}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{receipt.store?.name ?? `Store ${receipt.store_id}`}</div>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="font-bold text-slate-900">{units}</div>
                      <div className="text-xs text-slate-400">{receipt.details.length} lines</div>
                    </td>
                    <td className="px-5 py-4 text-right font-bold text-slate-900">
                      {formatCurrency(numeric(receipt.Net_Amount))}
                    </td>
                    <td className="px-5 py-4 text-right font-semibold text-amber-700">
                      {formatCurrency(outstanding)}
                    </td>
                    <td className="px-5 py-4"><StatusPill status={receipt.payment_status} /></td>
                    <td className="px-5 py-4 text-right">
                      <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => openViewReceipt(receipt)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                          title="View GRN Details"
                        >
                          <Eye className="h-3.5 w-3.5 text-slate-500" />
                          View
                        </button>
                        {serializedDetails.length > 0 && (
                          <button
                            type="button"
                            onClick={() => openSerialEditModal(receipt)}
                            className="relative inline-flex items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50/70 p-1.5 text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 hover:text-indigo-900"
                            title={`Edit serial numbers (${serializedDetails.length} serialized item${serializedDetails.length > 1 ? 's' : ''})`}
                          >
                            <Tag className="h-4 w-4" />
                            {serializedDetails.some((d) => (d.serial_numbers?.length ?? 0) < d.QTY + numeric(d.free_qty)) && (
                              <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openGrnPrint(receipt.id)}
                          className="inline-flex items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50/70 p-1.5 text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 hover:text-indigo-900"
                          title="Print GRN"
                        >
                          <FileText className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openBarcodeLabels(receipt.id)}
                          className="inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50/70 p-1.5 text-emerald-700 transition hover:border-emerald-300 hover:bg-emerald-100 hover:text-emerald-900"
                          title="Print Barcode Labels"
                        >
                          <Printer className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {showForm && (
        <OperationModal
          title="New Purchase Receipt"
          description="Posting a GRN immediately updates store stock and supplier outstanding."
          onClose={() => !saving && setShowForm(false)}
          width="max-w-[1440px]"
        >
          <form onSubmit={submitReceipt} className="space-y-6 p-6">
            {notice?.type === 'error' && (
              <OperationNotice type="error">{notice.message}</OperationNotice>
            )}

            {/* Header Details Section */}
            <FormSection
              icon={FileText}
              title="Receipt Details"
              subtitle="Receipt date, invoice reference, purchase order, supplier, and receiving store"
            >
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
                <OperationField label="Receipt Date" required className="lg:col-span-2">
                  <input
                    type="date"
                    value={form.invoice_date}
                    onChange={(event) => setForm({ ...form, invoice_date: event.target.value })}
                    className={inputClass}
                    required
                  />
                </OperationField>

                <OperationField label="Supplier Invoice Ref" className="lg:col-span-2">
                  <input
                    value={form.reference_no}
                    onChange={(event) => setForm({ ...form, reference_no: event.target.value })}
                    className={inputClass}
                    placeholder="Optional ref / bill #"
                  />
                </OperationField>

                <OperationField label="Purchase Order" className="lg:col-span-3">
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
                    className={inputClass}
                  />
                </OperationField>

                <OperationField label="Supplier" required className="lg:col-span-3">
                  <div className="flex gap-2">
                    <SearchSelect
                      value={form.supplier_code}
                      onChange={changeSupplier}
                      options={suppliers.map((supplier) => ({
                        value: supplier.Code,
                        label: `${supplier.Code} - ${supplier.name}`,
                      }))}
                      placeholder="Select supplier"
                      searchPlaceholder="Search suppliers..."
                      className={inputClass}
                      wrapperClassName="flex-1"
                      required
                    />
                    {canCreateSupplier && (
                      <button
                        type="button"
                        onClick={() => setQuickSupplierOpen(true)}
                        className="shrink-0 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        + Add
                      </button>
                    )}
                  </div>
                </OperationField>

                <OperationField label="Receiving Store" required className="lg:col-span-2">
                  <div className="flex gap-2">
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
                      className={inputClass}
                      wrapperClassName="flex-1"
                      required
                    />
                    {canCreateStore && (
                      <button
                        type="button"
                        onClick={() => setQuickStoreOpen(true)}
                        className="shrink-0 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      >
                        + Add
                      </button>
                    )}
                  </div>
                </OperationField>
              </div>

              {(form.supplier_code || selectedOrder || form.store_id) && (
                <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                  {form.supplier_code && (
                    <span className="flex items-center gap-1.5 font-medium text-slate-800">
                      <Building2 className="h-4 w-4 text-indigo-600" />
                      <span>Supplier: <strong>{suppliers.find((s) => s.Code === form.supplier_code)?.name ?? form.supplier_code}</strong></span>
                    </span>
                  )}
                  {selectedOrder && (
                    <span className="flex items-center gap-1.5 font-medium text-slate-800">
                      <FileText className="h-4 w-4 text-emerald-600" />
                      <span>PO: <strong>{selectedOrder.po_no}</strong> ({selectedOrder.details.length} order lines loaded)</span>
                    </span>
                  )}
                  {form.store_id && (
                    <span className="flex items-center gap-1.5 text-slate-500">
                      <Store className="h-4 w-4 text-slate-400" />
                      <span>Store: <strong>{stores.find((st) => String(st.id) === form.store_id)?.name ?? `Store ${form.store_id}`}</strong></span>
                    </span>
                  )}
                </div>
              )}
            </FormSection>

            {/* Received Items Section */}
            <FormSection
              icon={Layers}
              title={`Received Items (${form.items.length})`}
              subtitle={
                selectedOrder
                  ? `Receiving against order ${selectedOrder.po_no}. Quantities cannot exceed remaining order balance.`
                  : 'Add delivery lines, quantities, unit costs, pricing modes, and serial tracking.'
              }
              action={
                <div className="flex shrink-0 items-center gap-2">
                  <ScanInput onScan={handleScan} placeholder="Scan barcode + Enter" className="w-48 sm:w-64" />
                  {!selectedOrder && (
                    <button
                      type="button"
                      onClick={addLine}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Line
                    </button>
                  )}
                </div>
              }
            >
              {scanNotice && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`mb-4 flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                    scanNotice.type === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {scanNotice.type === 'error' ? (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  )}
                  {scanNotice.message}
                </div>
              )}

              <div className="space-y-4">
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
                  const lineDiscountVal = discountAmount(baseTotal, line.discount, line.discount_type);
                  const lineNet = Math.max(0, baseTotal - lineDiscountVal);

                  return (
                    <div
                      key={line.key}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
                    >
                      {/* Line Header */}
                      <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-50 font-mono text-xs font-bold text-indigo-700 ring-1 ring-inset ring-indigo-200">
                            {lineIndex + 1}
                          </span>
                          <span className="text-xs font-bold text-slate-800">
                            {item ? `${item.item_code} · ${item.item_description}` : `Line #${lineIndex + 1}`}
                          </span>
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <span className="mr-2 text-xs text-slate-400">Line Net:</span>
                            <span className="font-mono text-sm font-bold text-indigo-900">
                              {formatCurrency(lineNet)}
                            </span>
                          </div>
                          {!selectedOrder && (
                            <button
                              type="button"
                              onClick={() => removeLine(line.key)}
                              disabled={form.items.length === 1}
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                              title="Remove line"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Main Line Fields Grid */}
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
                        <OperationField label="Item" required className="lg:col-span-4">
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
                            className={inputClass}
                            disabled={Boolean(selectedOrder)}
                            required
                          />
                        </OperationField>

                        <OperationField
                          label={`Billed Qty${maxQuantity ? ` (max ${maxQuantity})` : ''}`}
                          required
                          className="lg:col-span-2"
                        >
                          <input
                            type="number"
                            min="1"
                            max={maxQuantity}
                            value={line.qty}
                            onChange={(event) => updateLine(line.key, 'qty', event.target.value)}
                            className={inputClass}
                            required
                          />
                        </OperationField>

                        <OperationField label="Free Qty" className="lg:col-span-2">
                          <input
                            type="number"
                            min="0"
                            value={line.free_qty}
                            onChange={(event) => updateLine(line.key, 'free_qty', event.target.value)}
                            className={inputClass}
                            placeholder="0"
                          />
                        </OperationField>

                        <OperationField label="Unit Cost" required className="lg:col-span-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={line.unit_price}
                            onChange={(event) => updateLine(line.key, 'unit_price', event.target.value)}
                            className={inputClass}
                            placeholder="0.00"
                            required
                          />
                          {line.item_code && (
                            <LastPurchaseCostHint
                              itemCode={line.item_code}
                              itemName={item?.item_description}
                              enteredPrice={line.unit_price}
                            />
                          )}
                        </OperationField>

                        <OperationField label="Line Discount" className="lg:col-span-2">
                          <div className="flex min-w-0 overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
                            <select
                              value={line.discount_type}
                              onChange={(event) => updateLine(line.key, 'discount_type', event.target.value)}
                              className="w-16 shrink-0 border-r border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-600 outline-none"
                            >
                              <option value="amount">LKR</option>
                              <option value="percent">%</option>
                            </select>
                            <input
                              type="number"
                              min="0"
                              max={line.discount_type === 'percent' ? 100 : undefined}
                              step="0.01"
                              value={line.discount}
                              onChange={(event) => updateLine(line.key, 'discount', event.target.value)}
                              className="min-w-0 flex-1 px-3 py-2 text-right text-sm tabular-nums outline-none"
                              placeholder="0"
                            />
                          </div>
                        </OperationField>
                      </div>

                      {/* Batch Tracking & Serial Tracking Sub-Panels */}
                      {(item?.is_batch || item?.is_serialized) && (
                        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                          {item.is_batch && (
                            <div className="rounded-xl border border-amber-200/80 bg-amber-50/30 p-4">
                              <div className="mb-3 flex items-center gap-2">
                                <Tag className="h-4 w-4 text-amber-700" />
                                <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
                                  Batch Tracking & Sales Pricing
                                </span>
                              </div>
                              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                                <OperationField label="Default Sales Price Mode">
                                  <select
                                    value={line.pricing_mode}
                                    onChange={(event) => updateLine(line.key, 'pricing_mode', event.target.value)}
                                    className={inputClass}
                                  >
                                    <option value="batch">Batch price</option>
                                    <option value="average">Average of all batches</option>
                                    <option value="last">Last batch price</option>
                                  </select>
                                </OperationField>
                                <OperationField label="Batch Number" required>
                                  <input
                                    value={line.batch_no}
                                    onChange={(event) => updateLine(line.key, 'batch_no', event.target.value)}
                                    className={inputClass}
                                    placeholder="Supplier batch / lot"
                                    required
                                  />
                                </OperationField>
                                <OperationField label={item.wholesale_enabled ? 'Batch Retail Price' : 'Batch Sales Price'} required>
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
                                    className={inputClass}
                                    placeholder="0.00"
                                    required
                                  />
                                </OperationField>
                                {item.wholesale_enabled && (
                                  <OperationField label="Batch Wholesale Price" required>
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
                                      className={inputClass}
                                      placeholder="0.00"
                                      required
                                    />
                                  </OperationField>
                                )}
                              </div>

                              {item.wholesale_enabled && (
                                <div className="mt-3 grid gap-3 md:grid-cols-2">
                                  {(['retail', 'wholesale'] as const).map((tier) => (
                                    <div key={tier} className="rounded-xl border border-amber-200/60 bg-white/70 p-3">
                                      <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-amber-900">
                                        {tier === 'retail' ? 'Retail' : 'Wholesale'} Allowed Ranges
                                      </p>
                                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                        {([
                                          ['min_qty', 'Min Qty'],
                                          ['max_qty', 'Max Qty'],
                                          ['min_price', 'Min Price'],
                                          ['max_price', 'Max Price'],
                                        ] as const).map(([suffix, fieldLabel]) => {
                                          const field = `${tier}_${suffix}` as keyof ReceiptLineForm;
                                          return (
                                            <OperationField key={field} label={fieldLabel}>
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
                                            </OperationField>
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
                            <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/30 p-4">
                              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                  <Tag className="h-4 w-4 text-indigo-700" />
                                  <span className="text-xs font-bold uppercase tracking-wider text-indigo-900">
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
                                <p className="rounded-xl border border-dashed border-indigo-200 bg-white px-4 py-3 text-xs text-indigo-700">
                                  {lineUnits} serial numbers ({line.item_code}-000001 format) will be generated automatically when this GRN is posted.
                                </p>
                              ) : (
                                <div data-serial-group className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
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
                                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-indigo-400 focus:ring-1 focus:ring-indigo-200"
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

                      {/* Line Summary Footer */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
                        <div className="flex items-center gap-4">
                          <span>Billed: <strong className="text-slate-800">{line.qty || 0}</strong></span>
                          <span>·</span>
                          <span>Free: <strong className="text-emerald-700">{line.free_qty || 0}</strong></span>
                          <span>·</span>
                          <span>Total Stock: <strong className="text-indigo-700">{lineUnits}</strong></span>
                        </div>
                        <div className="font-semibold text-slate-700">
                          Net: {formatCurrency(lineNet)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </FormSection>

            {/* Payment & Summary Section */}
            <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
              {/* Immediate Payment Section */}
              <FormSection
                icon={CreditCard}
                title="Immediate Payment"
                subtitle="Leave payment values at zero to create a fully outstanding supplier invoice."
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <OperationField label="Receipt Discount">
                    <div className="flex min-w-0 overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
                      <select
                        value={form.discount_type}
                        onChange={(event) => setForm({ ...form, discount_type: event.target.value as DiscountType })}
                        className="w-16 shrink-0 border-r border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-600 outline-none"
                      >
                        <option value="amount">LKR</option>
                        <option value="percent">%</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        max={form.discount_type === 'percent' ? 100 : undefined}
                        step="0.01"
                        value={form.discount}
                        onChange={(event) => setForm({ ...form, discount: event.target.value })}
                        className="min-w-0 flex-1 px-3 py-2 text-right text-sm tabular-nums outline-none"
                        placeholder="0"
                      />
                    </div>
                  </OperationField>

                  <OperationField label="Cash Payment">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.cash_payment}
                      onChange={(event) => setForm({ ...form, cash_payment: event.target.value })}
                      className={inputClass}
                      placeholder="0.00"
                    />
                  </OperationField>

                  <OperationField label="Cheque Payment">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.cheque_payment}
                      onChange={(event) => setForm({ ...form, cheque_payment: event.target.value })}
                      className={inputClass}
                      placeholder="0.00"
                    />
                  </OperationField>
                </div>

                {numeric(form.cheque_payment) > 0 && (
                  <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-600">
                      Cheque Information
                    </h4>
                    <ChequeEntryFields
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
                  </div>
                )}
              </FormSection>

              {/* Receipt Summary Card */}
              <div className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
                  <div className="flex items-center gap-2">
                    <Receipt className="h-4 w-4 text-indigo-600" />
                    <h3 className="text-sm font-bold text-slate-900">Receipt Summary</h3>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    {totals.totalUnits} Units
                  </span>
                </div>

                <div className="flex-1 space-y-3 p-5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">Gross Amount:</span>
                    <span className="font-mono font-semibold text-slate-800">{formatCurrency(totals.gross)}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">Line Discounts:</span>
                    <span className="font-mono text-slate-700">-{formatCurrency(totals.lineDiscount)}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">Header Discount:</span>
                    <span className="font-mono text-slate-700">-{formatCurrency(totals.headerDiscount)}</span>
                  </div>

                  <div className="my-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-900">Net Payable:</span>
                      <span className="font-mono text-lg font-bold text-indigo-700">{formatCurrency(totals.net)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-500">Immediate Paid:</span>
                    <span className="font-mono font-semibold text-emerald-700">{formatCurrency(totals.paid)}</span>
                  </div>

                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-700">Supplier Balance:</span>
                      <span className={`font-mono text-base font-bold ${totals.balance > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {formatCurrency(totals.balance)}
                      </span>
                    </div>
                  </div>

                  {totals.overpaid && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                      Immediate payment cannot exceed the receipt net amount.
                    </div>
                  )}
                </div>
              </div>
            </div>

            <OperationActions
              saving={saving}
              submitLabel="Post GRN"
              onCancel={() => setShowForm(false)}
              disabled={
                totals.overpaid
                || !form.supplier_code
                || !form.store_id
                || form.items.some((line) => !line.item_code)
              }
            />
          </form>
        </OperationModal>
      )}

      {viewingReceipt && (
        <GrnDetailModal
          receipt={viewingReceipt}
          loading={loadingViewingReceipt}
          onClose={() => setViewingReceipt(null)}
          canEditSerials={canCreate}
          onEditSerial={(detailId) => openSerialEditModal(viewingReceipt, detailId)}
          onPrintLabels={(receiptId) => openBarcodeLabels(receiptId)}
          onPrintGrn={openGrnPrint}
        />
      )}

      {serialEdit && (() => {
        const serializedList = serialEdit.receipt.details.filter(
          (line) => line.item?.is_serialized || (line.serial_numbers?.length ?? 0) > 0
        );
        const currentDetail =
          serializedList.find((d) => d.id === serialEdit.selectedDetailId) ?? serializedList[0];
        const currentUnits = currentDetail ? currentDetail.QTY + numeric(currentDetail.free_qty) : 0;
        const currentItemDesc = currentDetail
          ? currentDetail.Item_description ?? currentDetail.item?.item_description ?? currentDetail.Item_code
          : '';
        const currentSerials = currentDetail ? serialEdit.serialsByDetail[currentDetail.id] ?? '' : '';

        return (
          <OperationModal
            title="Edit GRN Serial Numbers"
            description={`GRN: ${serialEdit.receipt.Invoice_no} · ${serialEdit.receipt.supplier?.name ?? serialEdit.receipt.supplier_code}`}
            onClose={() => !saving && setSerialEdit(null)}
            width="max-w-2xl"
          >
            <form onSubmit={submitSerialEdit} className="space-y-5 p-6">
              {notice?.type === 'error' && (
                <OperationNotice type="error">{notice.message}</OperationNotice>
              )}

              {serializedList.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
                  <span className="text-xs font-semibold text-slate-500">Items:</span>
                  {serializedList.map((det) => {
                    const isSelected = det.id === currentDetail.id;
                    const detUnits = det.QTY + numeric(det.free_qty);
                    const count = parseSerialNumbers(serialEdit.serialsByDetail[det.id] ?? '').length;
                    const isComplete = count === detUnits;

                    return (
                      <button
                        key={det.id}
                        type="button"
                        onClick={() =>
                          setSerialEdit((curr) =>
                            curr ? { ...curr, selectedDetailId: det.id } : null
                          )
                        }
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                          isSelected
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <span>{det.Item_code}</span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : isComplete
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {count}/{detUnits}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm">
                <div className="font-bold text-slate-900">{currentItemDesc}</div>
                <div className="mt-1 font-mono text-xs text-slate-500">
                  {serialEdit.receipt.Invoice_no} / {currentDetail.Item_code}
                </div>
              </div>

              <OperationField label={`Serial Numbers (${currentUnits} required)`} required>
                <div className="grid gap-3 sm:grid-cols-2" data-serial-group>
                  {serialInputRows(currentSerials, String(currentUnits), '0').map((serialNo, serialIndex) => (
                    <input
                      key={serialIndex}
                      value={serialNo}
                      onKeyDown={focusNextSerialInput}
                      onChange={(event) => {
                        const updated = updateSerialInput(
                          currentSerials,
                          String(currentUnits),
                          '0',
                          serialIndex,
                          event.target.value
                        );
                        setSerialEdit((current) =>
                          current
                            ? {
                                ...current,
                                serialsByDetail: {
                                  ...current.serialsByDetail,
                                  [currentDetail.id]: updated,
                                },
                              }
                            : current
                        );
                      }}
                      className={inputClass}
                      placeholder={`Serial #${serialIndex + 1}`}
                      required
                    />
                  ))}
                </div>
              </OperationField>
              <OperationActions
                onCancel={() => setSerialEdit(null)}
                saving={saving}
                submitLabel={
                  serializedList.length > 1
                    ? `Update ${currentDetail.Item_code} Serials`
                    : 'Update Serials'
                }
              />
            </form>
          </OperationModal>
        );
      })()}

      {quickSupplierOpen && (
        <OperationModal title="Add Supplier" description="Create a supplier without leaving the GRN." onClose={() => !saving && setQuickSupplierOpen(false)} width="max-w-xl">
          <form onSubmit={submitQuickSupplier} className="space-y-4 p-6">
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
              <input value={quickSupplier.phone} onChange={(event) => setQuickSupplier({ ...quickSupplier, phone: event.target.value })} className={inputClass} pattern={PHONE_PATTERN} title={PHONE_TITLE} />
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
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';
