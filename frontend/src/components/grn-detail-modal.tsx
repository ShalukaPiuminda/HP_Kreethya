'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  CreditCard,
  FileText,
  Hash,
  Layers,
  LoaderCircle,
  PackageCheck,
  Phone,
  Printer,
  Receipt,
  Store,
  Tag,
} from 'lucide-react';
import { OperationModal, StatusPill } from '@/components/operation-ui';
import { formatCurrency } from '@/lib/inventory';
import { displayDate, numeric, type PurchaseReceipt } from '@/lib/purchases';

export interface GrnDetailModalProps {
  receipt: PurchaseReceipt;
  loading?: boolean;
  onClose: () => void;
  onEditSerial?: (detailId: number) => void;
  canEditSerials?: boolean;
  onPrintLabels?: (receiptId: number) => void;
  onPrintGrn?: (receiptId: number) => void;
}

export function GrnDetailModal({
  receipt,
  loading = false,
  onClose,
  onEditSerial,
  canEditSerials = false,
  onPrintLabels,
  onPrintGrn,
}: GrnDetailModalProps) {
  const [copiedSerial, setCopiedSerial] = useState<string | null>(null);
  const [expandedSerials, setExpandedSerials] = useState<Record<number, boolean>>({});

  const totalUnits = useMemo(() => {
    return receipt.details.reduce((sum, line) => sum + line.QTY + numeric(line.free_qty), 0);
  }, [receipt.details]);

  const totalReceivedQty = useMemo(() => {
    return receipt.details.reduce((sum, line) => sum + line.QTY, 0);
  }, [receipt.details]);

  const totalFreeQty = useMemo(() => {
    return receipt.details.reduce((sum, line) => sum + numeric(line.free_qty), 0);
  }, [receipt.details]);

  const outstanding = useMemo(() => {
    return Math.max(0, numeric(receipt.Net_Amount) - numeric(receipt.paid_amount));
  }, [receipt.Net_Amount, receipt.paid_amount]);

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSerial(label);
      window.setTimeout(() => setCopiedSerial(null), 2000);
    } catch {
      // Clipboard fallback
    }
  };

  const toggleSerialsExpanded = (detailId: number) => {
    setExpandedSerials((prev) => ({
      ...prev,
      [detailId]: !prev[detailId],
    }));
  };

  const hasAllocations = Boolean(receipt.allocations && receipt.allocations.length > 0);
  const hasInitialPayments =
    numeric(receipt.cash_payment) > 0 ||
    numeric(receipt.cheque_payment) > 0 ||
    numeric(receipt.credit_payment) > 0;

  return (
    <OperationModal
      title={`GRN Details · ${receipt.Invoice_no}`}
      description={`Goods Received Note recorded on ${displayDate(receipt.Invoice_date)}`}
      icon={PackageCheck}
      onClose={onClose}
      width="max-w-[1440px]"
    >
      <div className="space-y-6 p-6">
        {loading && (
          <div className="flex items-center gap-2 rounded-xl bg-indigo-50 px-4 py-2.5 text-xs font-semibold text-indigo-700">
            <LoaderCircle className="h-4 w-4 animate-spin text-indigo-600" />
            <span>Refreshing latest GRN details from server...</span>
          </div>
        )}

        {/* Top Header Card: Identity, Meta, Supplier & Store */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {/* Top banner strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50/80 px-6 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-xl font-bold tracking-tight text-indigo-700">
                {receipt.Invoice_no}
              </span>
              <StatusPill status={receipt.payment_status} />
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600">
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                <span>{displayDate(receipt.Invoice_date)}</span>
              </div>
              {receipt.Ref_no && (
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600">
                  <Hash className="h-3.5 w-3.5 text-slate-400" />
                  <span>Ref: <strong className="font-mono text-slate-800">{receipt.Ref_no}</strong></span>
                </div>
              )}
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600">
                <FileText className="h-3.5 w-3.5 text-slate-400" />
                <span>PO: <strong className="font-mono text-slate-800">{receipt.purchase_order_no || 'Direct receipt'}</strong></span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {onPrintGrn && (
                <button
                  type="button"
                  onClick={() => onPrintGrn(receipt.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm transition hover:bg-indigo-100 hover:text-indigo-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Print GRN
                </button>
              )}
              {onPrintLabels && (
                <button
                  type="button"
                  onClick={() => onPrintLabels(receipt.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-100 hover:text-emerald-800"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print Barcodes
                </button>
              )}
            </div>
          </div>

          {/* Supplier, Store & Account Balances Grid */}
          <div className="grid gap-6 p-6 sm:grid-cols-2 lg:grid-cols-3">
            {/* Supplier Information */}
            <div className="flex items-start gap-3.5 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-100">
                <Building2 className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Supplier</span>
                <div className="mt-1 font-bold text-slate-900 truncate">
                  {receipt.supplier?.name ?? receipt.supplier_code}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span className="font-mono font-medium">Code: {receipt.supplier_code}</span>
                  {receipt.supplier?.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3 w-3 text-slate-400" />
                      {receipt.supplier.phone}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Receiving Store */}
            <div className="flex items-start gap-3.5 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-100">
                <Store className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Receiving Store</span>
                <div className="mt-1 font-bold text-slate-900 truncate">
                  {receipt.store?.name ?? `Store #${receipt.store_id}`}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {receipt.store?.location ? `Location: ${receipt.store.location}` : `Store ID: ${receipt.store_id}`}
                </div>
              </div>
            </div>

            {/* Payment & Settlement Summary */}
            <div className="flex items-start gap-3.5 rounded-xl border border-slate-100 bg-slate-50/60 p-4 sm:col-span-2 lg:col-span-1">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-inset ring-amber-100">
                <Receipt className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Payment Breakdown</span>
                <div className="mt-1.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Net Bill:</span>
                    <span className="font-bold text-slate-900">{formatCurrency(numeric(receipt.Net_Amount))}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Paid to date:</span>
                    <span className="font-semibold text-emerald-700">{formatCurrency(numeric(receipt.paid_amount))}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200/60 pt-1">
                    <span className="font-semibold text-slate-700">Outstanding:</span>
                    <span className={`font-bold ${outstanding > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {formatCurrency(outstanding)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Financial KPI Cards Strip */}
        <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">Gross Total</span>
            <div className="mt-1 text-base font-bold text-slate-900">
              {formatCurrency(numeric(receipt.Gross_Amount))}
            </div>
            <span className="text-[11px] text-slate-400">Sum of line values</span>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">Receipt Discount</span>
            <div className="mt-1 text-base font-bold text-slate-900">
              {numeric(receipt.Discount) > 0 ? (
                <span>
                  {formatCurrency(numeric(receipt.Discount))}
                  {receipt.discount_type === 'percent' && (
                    <span className="ml-1 text-xs font-normal text-slate-500">
                      ({numeric(receipt.discount_value)}%)
                    </span>
                  )}
                </span>
              ) : (
                'Rs 0.00'
              )}
            </div>
            <span className="text-[11px] text-slate-400">Header discount</span>
          </div>

          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 shadow-sm">
            <span className="text-xs font-bold text-indigo-700">Net Payable</span>
            <div className="mt-1 text-base font-bold text-indigo-950">
              {formatCurrency(numeric(receipt.Net_Amount))}
            </div>
            <span className="text-[11px] text-indigo-600">Final bill amount</span>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/30 p-4 shadow-sm">
            <span className="text-xs font-bold text-emerald-700">Paid Amount</span>
            <div className="mt-1 text-base font-bold text-emerald-800">
              {formatCurrency(numeric(receipt.paid_amount))}
            </div>
            <span className="text-[11px] text-emerald-600">Initial + allocated</span>
          </div>

          <div className={`rounded-2xl border p-4 shadow-sm ${
            outstanding > 0
              ? 'border-amber-200 bg-amber-50/40'
              : 'border-slate-200 bg-white'
          }`}>
            <span className={`text-xs font-semibold ${outstanding > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
              Balance Due
            </span>
            <div className={`mt-1 text-base font-bold ${outstanding > 0 ? 'text-amber-800' : 'text-slate-900'}`}>
              {formatCurrency(outstanding)}
            </div>
            <span className="text-[11px] text-slate-400">
              {outstanding === 0 ? 'Fully settled' : 'Payable to supplier'}
            </span>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <span className="text-xs font-semibold text-slate-500">Total Units</span>
            <div className="mt-1 text-base font-bold text-slate-900">
              {totalUnits.toLocaleString()}{' '}
              <span className="text-xs font-normal text-slate-500">pcs</span>
            </div>
            <span className="text-[11px] text-slate-400">
              {receipt.details.length} lines ({totalReceivedQty} rec + {totalFreeQty} free)
            </span>
          </div>
        </div>

        {/* Received Items Table Section */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-6 py-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-100">
                <Layers className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Received Line Items</h3>
                <p className="text-xs text-slate-500">
                  {receipt.details.length} line{receipt.details.length === 1 ? '' : 's'} recorded on this receipt
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-600">
              <span>Billed: <strong className="font-bold text-slate-900">{totalReceivedQty}</strong></span>
              <span>·</span>
              <span>Free: <strong className="font-bold text-emerald-700">{totalFreeQty}</strong></span>
              <span>·</span>
              <span>Total Units: <strong className="font-bold text-indigo-700">{totalUnits}</strong></span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/90 text-xs font-semibold uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="w-12 px-4 py-3.5 text-center">#</th>
                  <th className="min-w-[280px] px-4 py-3.5">Item & Details</th>
                  <th className="w-28 px-4 py-3.5 text-center">Batch</th>
                  <th className="w-24 px-4 py-3.5 text-right">Received</th>
                  <th className="w-20 px-4 py-3.5 text-right">Free</th>
                  <th className="w-24 px-4 py-3.5 text-right">Total Units</th>
                  <th className="w-32 px-4 py-3.5 text-right">Unit Cost</th>
                  <th className="w-32 px-4 py-3.5 text-right">Sales Price</th>
                  <th className="w-28 px-4 py-3.5 text-right">Discount</th>
                  <th className="w-36 px-4 py-3.5 text-right">Net Value</th>
                  <th className="w-48 px-4 py-3.5 text-right">Serials & Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {receipt.details.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-6 py-12 text-center text-slate-400">
                      No line items recorded on this GRN.
                    </td>
                  </tr>
                ) : (
                  receipt.details.map((detail, index) => {
                    const lineUnits = detail.QTY + numeric(detail.free_qty);
                    const serials = detail.serial_numbers ?? [];
                    const isSerialized = Boolean(detail.item?.is_serialized || serials.length > 0);
                    const missingSerials = isSerialized ? Math.max(0, lineUnits - serials.length) : 0;
                    const isExpanded = expandedSerials[detail.id] ?? false;

                    return (
                      <React.Fragment key={detail.id || index}>
                        <tr className="transition hover:bg-slate-50/70">
                          <td className="px-4 py-3.5 text-center font-mono text-xs text-slate-400">
                            {index + 1}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="font-semibold text-slate-900 leading-snug">
                              {detail.Item_description ?? detail.item?.item_description ?? detail.Item_code}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-indigo-700">
                                {detail.Item_code}
                              </span>
                              {detail.item?.barcode && (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                                  <Barcode className="h-3 w-3 text-slate-400" />
                                  {detail.item.barcode}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-center">
                            {detail.batch_no ? (
                              <span className="inline-flex items-center rounded-lg bg-amber-50 px-2.5 py-1 font-mono text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                                {detail.batch_no}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-medium text-slate-800">
                            {detail.QTY}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            {numeric(detail.free_qty) > 0 ? (
                              <span className="font-semibold text-emerald-700">+{detail.free_qty}</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-bold text-slate-900">
                            {lineUnits}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono text-slate-700">
                            {formatCurrency(numeric(detail.Unit_price))}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono text-slate-700">
                            {formatCurrency(numeric(detail.Sales_price))}
                          </td>
                          <td className="px-4 py-3.5 text-right text-slate-600">
                            {numeric(detail.Discount) > 0 ? (
                              <span>
                                {formatCurrency(numeric(detail.Discount))}
                                {detail.discount_type === 'percent' && ` (${detail.discount_value}%)`}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-bold text-indigo-900">
                            {formatCurrency(numeric(detail.Net_value))}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="flex flex-col items-end gap-1.5">
                              {/* Serial status badge & toggle */}
                              {isSerialized ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleSerialsExpanded(detail.id)}
                                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                                      missingSerials === 0
                                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                        : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    }`}
                                    title="Click to view serial numbers"
                                  >
                                    <Tag className="h-3 w-3" />
                                    <span>{serials.length}/{lineUnits} Serials</span>
                                    {isExpanded ? (
                                      <ChevronUp className="h-3 w-3" />
                                    ) : (
                                      <ChevronDown className="h-3 w-3" />
                                    )}
                                  </button>

                                  {canEditSerials && onEditSerial && (
                                    <button
                                      type="button"
                                      onClick={() => onEditSerial(detail.id)}
                                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50"
                                      title="Edit serial numbers"
                                    >
                                      Edit
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">Non-serial</span>
                              )}

                              {/* Barcode print indicator */}
                              {detail.barcode_printed_at ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Printed ({detail.barcode_print_count ?? 1}x)
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">Barcodes unprinted</span>
                              )}
                            </div>
                          </td>
                        </tr>

                        {/* Collapsible Serials Drawer Sub-Row */}
                        {isExpanded && isSerialized && (
                          <tr className="bg-slate-50/90 border-t border-b border-indigo-100">
                            <td colSpan={11} className="px-6 py-4">
                              <div className="rounded-xl border border-indigo-200/80 bg-white p-4 shadow-sm">
                                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                                  <div className="flex items-center gap-2">
                                    <Tag className="h-4 w-4 text-indigo-600" />
                                    <span className="text-xs font-bold text-slate-900">
                                      Recorded Serials for {detail.Item_code} ({serials.length} of {lineUnits})
                                    </span>
                                    {missingSerials > 0 && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                                        <AlertCircle className="h-3 w-3" />
                                        {missingSerials} missing
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-2">
                                    {serials.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          copyToClipboard(serials.join('\n'), `all-${detail.id}`)
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                                      >
                                        {copiedSerial === `all-${detail.id}` ? (
                                          <>
                                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                                            <span className="text-emerald-700">Copied All</span>
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="h-3.5 w-3.5 text-slate-400" />
                                            <span>Copy All ({serials.length})</span>
                                          </>
                                        )}
                                      </button>
                                    )}

                                    {canEditSerials && onEditSerial && (
                                      <button
                                        type="button"
                                        onClick={() => onEditSerial(detail.id)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                                      >
                                        Edit Serials
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="mt-3">
                                  {serials.length === 0 ? (
                                    <p className="text-xs italic text-slate-400 py-2">
                                      No serial numbers have been recorded for this item yet. Click &quot;Edit Serials&quot; to add them.
                                    </p>
                                  ) : (
                                    <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto pt-1">
                                      {serials.map((s, sIdx) => (
                                        <button
                                          key={sIdx}
                                          type="button"
                                          onClick={() => copyToClipboard(s, `${detail.id}-${s}`)}
                                          title="Click to copy serial"
                                          className="group inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1 font-mono text-xs text-slate-800 transition hover:border-indigo-300 hover:bg-white hover:text-indigo-700"
                                        >
                                          <span>{s}</span>
                                          {copiedSerial === `${detail.id}-${s}` ? (
                                            <Check className="h-3 w-3 text-emerald-600" />
                                          ) : (
                                            <Copy className="h-3 w-3 text-slate-300 opacity-0 group-hover:opacity-100" />
                                          )}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 bg-slate-50/90 font-semibold text-slate-900">
                <tr>
                  <td colSpan={3} className="px-4 py-3.5 text-left font-bold uppercase tracking-wider text-xs text-slate-600">
                    Totals
                  </td>
                  <td className="px-4 py-3.5 text-right font-bold text-slate-900">{totalReceivedQty}</td>
                  <td className="px-4 py-3.5 text-right">
                    {totalFreeQty > 0 ? (
                      <span className="font-semibold text-emerald-700">+{totalFreeQty}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-right font-bold text-indigo-700">{totalUnits}</td>
                  <td colSpan={3} className="px-4 py-3.5"></td>
                  <td className="px-4 py-3.5 text-right font-bold text-indigo-900 text-base">
                    {formatCurrency(numeric(receipt.Net_Amount))}
                  </td>
                  <td className="px-4 py-3.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Payment History & Allocations Section */}
        <div className="grid gap-6 md:grid-cols-2">
          {/* Initial Payments Recorded */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-2.5 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-100">
                <CreditCard className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Initial Payment Recorded</h3>
                <p className="text-xs text-slate-500">Recorded when posting the receipt</p>
              </div>
            </div>
            <div className="p-5">
              {hasInitialPayments ? (
                <div className="space-y-2.5 text-sm">
                  {numeric(receipt.cash_payment) > 0 && (
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-slate-600">Cash Payment:</span>
                      <span className="font-bold text-slate-900 font-mono">
                        {formatCurrency(numeric(receipt.cash_payment))}
                      </span>
                    </div>
                  )}
                  {numeric(receipt.cheque_payment) > 0 && (
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-slate-600">Cheque Payment:</span>
                      <span className="font-bold text-slate-900 font-mono">
                        {formatCurrency(numeric(receipt.cheque_payment))}
                      </span>
                    </div>
                  )}
                  {numeric(receipt.credit_payment) > 0 && (
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-slate-600">Credit / Outstanding:</span>
                      <span className="font-bold text-amber-700 font-mono">
                        {formatCurrency(numeric(receipt.credit_payment))}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1 text-sm font-bold">
                    <span className="text-slate-800">Total Down Payment:</span>
                    <span className="text-emerald-700 font-mono">
                      {formatCurrency(
                        numeric(receipt.cash_payment) +
                          numeric(receipt.cheque_payment)
                      )}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400 py-3 text-center">
                  No initial down payment was made when this GRN was posted.
                </p>
              )}
            </div>
          </div>

          {/* Supplier Payment Allocations */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-2.5 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-100">
                <Coins className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Supplier Payment Allocations</h3>
                <p className="text-xs text-slate-500">Payments allocated from the accounts payable ledger</p>
              </div>
            </div>
            <div className="p-5">
              {hasAllocations ? (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {receipt.allocations?.map((alloc) => (
                    <div
                      key={alloc.id}
                      className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs"
                    >
                      <div>
                        <div className="font-mono font-bold text-indigo-700">{alloc.payment_no}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {alloc.payment?.Payment_date ? displayDate(alloc.payment.Payment_date) : 'Allocated'}
                          {alloc.payment?.Payment_note ? ` · ${alloc.payment.Payment_note}` : ''}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-emerald-700 font-mono text-sm">
                          {formatCurrency(numeric(alloc.amount_allocated))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400 py-3 text-center">
                  {outstanding === 0
                    ? 'Invoice is fully settled.'
                    : 'No subsequent supplier payments allocated yet.'}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5">
          <div className="flex flex-wrap items-center gap-3">
            {onPrintGrn && (
              <button
                type="button"
                onClick={() => onPrintGrn(receipt.id)}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
              >
                <Printer className="h-4 w-4" />
                Print GRN
              </button>
            )}
            {onPrintLabels && (
              <button
                type="button"
                onClick={() => onPrintLabels(receipt.id)}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 hover:text-emerald-800"
              >
                <Printer className="h-4 w-4" />
                Print Barcode Labels
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </OperationModal>
  );
}
