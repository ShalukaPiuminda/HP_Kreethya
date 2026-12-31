'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Eye,
  FileText,
  PackageCheck,
  Plus,
  Printer,
  RefreshCcw,
  Search,
  Tag,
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
import {
  canReceiveStock,
  purchaseFormOptions,
  type PurchaseFormOptions,
  purchaseFormResult,
} from '@/lib/purchase-options';
import { focusNextSerialInput, serialInputRows, updateSerialInput } from '@/lib/receipt-serials';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, parseSerialNumbers } from '@/lib/inventory';
import { displayDate, numeric, PurchaseReceipt } from '@/lib/purchases';
import { saveChangesConfirm, useConfirm } from '@/components/confirm-dialog';
import { GrnDetailModal } from '@/components/grn-detail-modal';

interface GrnSerialEditState {
  receipt: PurchaseReceipt;
  selectedDetailId: number;
  serialsByDetail: Record<number, string>;
}

function openBarcodeLabels(receiptId: number, autoPrint = false) {
  window.open(`/dashboard/purchases/${receiptId}/barcodes${autoPrint ? '?auto=1' : ''}`, '_blank');
}

function openGrnPrint(receiptId: number) {
  window.open(`/dashboard/purchases/${receiptId}/print`, '_blank');
}

export default function PurchasesPage() {
  const { hasPermission } = useAuth();
  const confirm = useConfirm();
  const canRead = hasPermission('purchases', 'can_read');
  const canCreate = hasPermission('purchases', 'can_create');
  const [receipts, setReceipts] = useState<PurchaseReceipt[]>([]);
  // For the create button, and kept as the starting copy for the form page.
  const [options, setOptions] = useState<PurchaseFormOptions | null>(purchaseFormOptions.saved);
  const canReceive = !options || canReceiveStock(options);
  const [viewingReceipt, setViewingReceipt] = useState<PurchaseReceipt | null>(null);
  const [loadingViewingReceipt, setLoadingViewingReceipt] = useState(false);
  const [serialEdit, setSerialEdit] = useState<GrnSerialEditState | null>(null);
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
  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const receiptResponse = await api.getAll<PurchaseReceipt>('/v1/purchase-receipts');
      setReceipts(receiptResponse.data ?? []);
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to load purchase receipts.'),
      });
    } finally {
      setLoading(false);
    }
  }, [canRead]);

  const loadOptions = useCallback(async () => {
    if (!canRead) return;
    try {
      setOptions(await purchaseFormOptions.load());
    } catch (error) {
      setNotice({
        type: 'error',
        message: getApiErrorMessage(error, 'Unable to load suppliers, items and stores.'),
      });
    }
  }, [canRead]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
      void loadOptions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData, loadOptions]);

  // Back from the GRN form: show what was saved.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const result = purchaseFormResult.take();
      if (!result) return;
      setLabelReceiptId(result.receiptId);
      setNotice({ type: 'success', message: result.text });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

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

  if (!canRead) {
    return (
      <OperationNotice type="error" popup={false}>
        You do not have permission to view purchase receipts.
      </OperationNotice>
    );
  }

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

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Procurement"
        title="Purchase Receipts"
        description="Receive supplier deliveries into a store, preserve batch and serial tracking, and create the supplier payable."
        icon={PackageCheck}
        actions={
          canCreate ? (
            canReceive ? (
              <Link
                href="/dashboard/purchases/new"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700"
              >
                <Plus className="h-4 w-4" />
                New GRN
              </Link>
            ) : (
              <button type="button" disabled className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl bg-slate-300 px-4 py-2.5 text-sm font-semibold text-white">
                <Plus className="h-4 w-4" />
                New GRN
              </button>
            )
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

      {!canReceive && (
        <OperationNotice type="error" popup={false}>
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
              onClick={() => { void loadData(); void loadOptions(); }}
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

    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';
