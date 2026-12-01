'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCcw, RotateCcw, Search } from 'lucide-react';
import {
  LoadingTableRow,
  OperationActions,
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, parseSerialNumbers } from '@/lib/inventory';
import {
  dateInputValue,
  displayDate,
  numeric,
  PurchaseReceipt,
  PurchaseReceiptDetail,
  PurchaseReturn,
} from '@/lib/purchases';
import { SearchSelect } from '@/components/search-select';

interface ReturnLineForm {
  purchase_detail_id: number;
  qty: string;
  serial_numbers: string;
}

const receivedQty = (detail: PurchaseReceiptDetail) => detail.QTY + (detail.free_qty ?? 0);

const returnableQty = (detail: PurchaseReceiptDetail) =>
  receivedQty(detail) - (detail.return_details?.reduce((sum, line) => sum + line.qty, 0) ?? 0);

/** Mirrors the backend: line cost per received unit, with the GRN header discount spread across lines. */
const unitCost = (receipt: PurchaseReceipt, detail: PurchaseReceiptDetail) => {
  const linesNet = receipt.details.reduce((sum, line) => sum + numeric(line.Net_value), 0);
  const headerFactor = linesNet > 0 ? numeric(receipt.Net_Amount) / linesNet : 0;
  return Math.round(numeric(detail.Net_value) / Math.max(1, receivedQty(detail)) * headerFactor * 100) / 100;
};

const receiptOutstanding = (receipt: PurchaseReceipt) =>
  Math.max(0, numeric(receipt.Net_Amount) - numeric(receipt.paid_amount) - numeric(receipt.returned_amount));

export default function PurchaseReturnsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('purchases', 'can_read');
  const canCreate = hasPermission('purchases', 'can_create');
  const [returns, setReturns] = useState<PurchaseReturn[]>([]);
  const [receipts, setReceipts] = useState<PurchaseReceipt[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [returnDate, setReturnDate] = useState(dateInputValue());
  const [grnNo, setGrnNo] = useState('');
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState('cash');
  const [lines, setLines] = useState<ReturnLineForm[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [returnResponse, receiptResponse] = await Promise.all([
        api.getAll<PurchaseReturn>('/v1/purchase-returns'),
        api.getAll<PurchaseReceipt>('/v1/purchase-receipts'),
      ]);
      setReturns(returnResponse.data ?? []);
      setReceipts(receiptResponse.data ?? []);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to load purchase returns.') });
    } finally {
      setLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    const timer = window.setTimeout(loadData, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const selectedReceipt = receipts.find((receipt) => receipt.Invoice_no === grnNo);
  const eligibleReceipts = receipts.filter((receipt) => receipt.details.some((detail) => returnableQty(detail) > 0));
  const filteredReturns = returns.filter((purchaseReturn) => {
    const term = search.trim().toLowerCase();
    return !term
      || purchaseReturn.return_no.toLowerCase().includes(term)
      || purchaseReturn.grn_no.toLowerCase().includes(term)
      || (purchaseReturn.supplier?.name ?? '').toLowerCase().includes(term);
  });

  const returnTotal = useMemo(() => {
    if (!selectedReceipt) return 0;
    return lines.reduce((sum, line) => {
      const detail = selectedReceipt.details.find((item) => item.id === line.purchase_detail_id);
      if (!detail) return sum;
      return sum + unitCost(selectedReceipt, detail) * numeric(line.qty);
    }, 0);
  }, [lines, selectedReceipt]);

  const payableAdjustment = Math.min(returnTotal, selectedReceipt ? receiptOutstanding(selectedReceipt) : 0);
  const refundAmount = Math.max(0, returnTotal - payableAdjustment);
  const metrics = {
    returns: returns.length,
    value: returns.reduce((sum, purchaseReturn) => sum + numeric(purchaseReturn.total_amount), 0),
    payable: returns.reduce((sum, purchaseReturn) => sum + numeric(purchaseReturn.payable_adjustment), 0),
    refunds: returns.reduce((sum, purchaseReturn) => sum + numeric(purchaseReturn.refund_amount), 0),
  };

  if (!canRead) {
    return <OperationNotice type="error">You do not have permission to view purchase returns.</OperationNotice>;
  }

  const selectReceipt = (value: string) => {
    const receipt = receipts.find((candidate) => candidate.Invoice_no === value);
    setGrnNo(value);
    setLines(receipt?.details.map((detail) => ({
      purchase_detail_id: detail.id,
      qty: '0',
      serial_numbers: '',
    })) ?? []);
  };

  const openCreate = () => {
    setReturnDate(dateInputValue());
    setReason('');
    setRefundMethod('cash');
    selectReceipt(eligibleReceipts[0]?.Invoice_no ?? '');
    setNotice(null);
    setShowForm(true);
  };

  const updateLine = (detailId: number, field: 'qty' | 'serial_numbers', value: string) => {
    setLines((current) => current.map((line) =>
      line.purchase_detail_id === detailId ? { ...line, [field]: value } : line
    ));
  };

  const submitReturn = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const selectedLines = lines
        .filter((line) => numeric(line.qty) > 0)
        .map((line) => {
          const detail = selectedReceipt?.details.find((item) => item.id === line.purchase_detail_id);
          return {
            purchase_detail_id: line.purchase_detail_id,
            qty: Number(line.qty),
            serial_numbers: detail?.item?.is_serialized
              ? parseSerialNumbers(line.serial_numbers)
              : [],
          };
        });
      await api.post('/v1/purchase-returns', {
        return_date: returnDate,
        grn_no: grnNo,
        reason: reason.trim() || null,
        refund_method: refundAmount > 0 ? refundMethod : null,
        items: selectedLines,
      });
      setShowForm(false);
      await loadData();
      setNotice({ type: 'success', message: 'Purchase return posted and stock reduced successfully.' });
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to post the purchase return.') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Purchases"
        title="Purchase Returns"
        description="Send received GRN items back to the supplier. Stock is reduced from the original store and batch, and the supplier payable is lowered."
        icon={RotateCcw}
        actions={canCreate ? (
          <button type="button" onClick={openCreate} disabled={eligibleReceipts.length === 0} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 disabled:bg-slate-300">
            <Plus className="h-4 w-4" /> New Purchase Return
          </button>
        ) : undefined}
      />
      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Returns" value={metrics.returns.toLocaleString()} tone="indigo" />
        <OperationMetric label="Returned Value" value={formatCurrency(metrics.value)} />
        <OperationMetric label="Payable Reduced" value={formatCurrency(metrics.payable)} tone="emerald" />
        <OperationMetric label="Supplier Refunds" value={formatCurrency(metrics.refunds)} tone="amber" />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex gap-2 border-b border-slate-200 p-4">
          <div className="relative flex-1 max-w-md"><Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search return, GRN, or supplier" className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none" /></div>
          <button type="button" onClick={loadData} className="rounded-xl border border-slate-200 p-2.5 text-slate-500"><RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[950px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3.5">Return</th><th className="px-5 py-3.5">GRN</th><th className="px-5 py-3.5">Reason</th><th className="px-5 py-3.5 text-right">Items</th><th className="px-5 py-3.5 text-right">Payable</th><th className="px-5 py-3.5 text-right">Refund</th><th className="px-5 py-3.5 text-right">Total</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <LoadingTableRow columns={7} label="Loading purchase returns..." /> : filteredReturns.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-14 text-center text-slate-400">No purchase returns found.</td></tr>
              ) : filteredReturns.map((purchaseReturn) => (
                <tr key={purchaseReturn.id} className="hover:bg-slate-50">
                  <td className="px-5 py-4"><div className="font-mono text-xs font-bold text-indigo-700">{purchaseReturn.return_no}</div><div className="mt-1 text-xs text-slate-500">{displayDate(purchaseReturn.return_date)}</div></td>
                  <td className="px-5 py-4"><div className="font-mono text-xs font-semibold">{purchaseReturn.grn_no}</div><div className="mt-1 text-xs text-slate-400">{purchaseReturn.supplier?.name || purchaseReturn.supplier_code}</div></td>
                  <td className="px-5 py-4 text-slate-700">{purchaseReturn.reason || '-'}</td>
                  <td className="px-5 py-4 text-right font-bold">{purchaseReturn.details.reduce((sum, line) => sum + line.qty, 0)}</td>
                  <td className="px-5 py-4 text-right text-emerald-700">{formatCurrency(numeric(purchaseReturn.payable_adjustment))}</td>
                  <td className="px-5 py-4 text-right text-amber-700">{formatCurrency(numeric(purchaseReturn.refund_amount))}</td>
                  <td className="px-5 py-4 text-right font-bold">{formatCurrency(numeric(purchaseReturn.total_amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {showForm && (
        <OperationModal title="New Purchase Return" description="Only quantities not previously returned remain selectable." onClose={() => !saving && setShowForm(false)} width="max-w-5xl">
          <form onSubmit={submitReturn} className="space-y-6 p-6">
            {notice?.type === 'error' && <OperationNotice type="error">{notice.message}</OperationNotice>}
            <div className="grid gap-4 md:grid-cols-4">
              <OperationField label="Return Date" required><input type="date" value={returnDate} onChange={(event) => setReturnDate(event.target.value)} className={inputClass} required /></OperationField>
              <OperationField label="GRN" required className="md:col-span-2"><SearchSelect value={grnNo} onChange={selectReceipt} options={eligibleReceipts.map((receipt) => ({ value: receipt.Invoice_no, label: receipt.Invoice_no, description: receipt.supplier?.name }))} placeholder="Select GRN" searchPlaceholder="Search by GRN no or supplier..." className={inputClass} required /></OperationField>
              <OperationField label="Reason"><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Damaged on arrival" className={inputClass} maxLength={500} /></OperationField>
            </div>

            <section className="overflow-hidden rounded-2xl border border-slate-200">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3"><h3 className="text-sm font-bold">Return Lines</h3></div>
              <div className="space-y-3 p-4">
                {selectedReceipt?.details.map((detail) => {
                  const line = lines.find((candidate) => candidate.purchase_detail_id === detail.id);
                  const returnable = returnableQty(detail);
                  return (
                    <div key={detail.id} className="grid gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-[1fr_140px_180px]">
                      <div><div className="font-mono text-xs font-bold text-indigo-700">{detail.Item_code}</div><div className="mt-1 font-semibold">{detail.Item_description}</div><div className="mt-1 text-xs text-slate-400">{detail.batch_no ? `Batch ${detail.batch_no} · ` : ''}{returnable} of {receivedQty(detail)} returnable · {formatCurrency(unitCost(selectedReceipt, detail))} each</div></div>
                      <OperationField label="Return Qty"><input type="number" min="0" max={returnable} value={line?.qty ?? '0'} onChange={(event) => updateLine(detail.id, 'qty', event.target.value)} className={inputClass} disabled={returnable === 0} /></OperationField>
                      {detail.item?.is_serialized ? <OperationField label="Serial Numbers"><textarea value={line?.serial_numbers ?? ''} onChange={(event) => updateLine(detail.id, 'serial_numbers', event.target.value)} className={inputClass} rows={2} /></OperationField> : <div className="flex items-center justify-end font-bold">{formatCurrency(unitCost(selectedReceipt, detail) * numeric(line?.qty))}</div>}
                    </div>
                  );
                })}
              </div>
            </section>

            <div className="grid gap-4 md:grid-cols-4">
              <OperationField label="Refund Method"><select value={refundMethod} onChange={(event) => setRefundMethod(event.target.value)} className={inputClass} disabled={refundAmount <= 0}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></OperationField>
              <OperationMetric label="Return Total" value={formatCurrency(returnTotal)} />
              <OperationMetric label="Payable Adjustment" value={formatCurrency(payableAdjustment)} tone="emerald" />
              <OperationMetric label="Supplier Refund" value={formatCurrency(refundAmount)} tone="amber" />
            </div>

            <OperationActions saving={saving} submitLabel="Post Purchase Return" onCancel={() => setShowForm(false)} disabled={!grnNo || returnTotal <= 0} />
          </form>
        </OperationModal>
      )}
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100';
