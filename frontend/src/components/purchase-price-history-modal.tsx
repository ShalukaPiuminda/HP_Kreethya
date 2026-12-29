'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { History, LoaderCircle, TrendingDown, TrendingUp } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { OperationModal } from '@/components/operation-ui';
import { ChartTooltip } from '@/components/dashboard/chart-tooltip';
import { AXIS_TICK, CURSOR_COLOR, DOT_RING, GRID_COLOR, SERIES_PRIMARY, compactNumber } from '@/components/dashboard/chart-theme';
import { getApiErrorMessage } from '@/lib/api';
import { formatCurrency } from '@/lib/inventory';
import { displayDate } from '@/lib/purchases';
import {
  getPurchasePriceHistory,
  getPurchasePriceSummary,
  type PurchasePriceRow,
  type PurchasePriceSummary,
} from '@/lib/purchasePriceHistory';

const PER_PAGE = 25;

function money(value: string | number | null | undefined) {
  return value === null || value === undefined || value === '' ? '—' : formatCurrency(Number(value));
}

export function PurchasePriceHistoryModal({
  itemCode,
  itemName,
  onClose,
}: {
  itemCode: string;
  itemName?: string;
  onClose: () => void;
}) {
  const [summary, setSummary] = useState<PurchasePriceSummary | null>(null);
  const [rows, setRows] = useState<PurchasePriceRow[]>([]);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [supplier, setSupplier] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filters = useMemo(
    () => ({ supplier_code: supplier, date_from: dateFrom, date_to: dateTo }),
    [supplier, dateFrom, dateTo]
  );
  const requestKey = JSON.stringify([itemCode, filters, page]);
  const loading = loadedKey !== requestKey;

  // Summary (and its supplier list) follows the date filter only, so the
  // supplier dropdown keeps every supplier for the period.
  useEffect(() => {
    let cancelled = false;
    getPurchasePriceSummary(itemCode, { date_from: dateFrom, date_to: dateTo })
      .then((response) => !cancelled && setSummary(response.data ?? null))
      .catch((err) => !cancelled && setError(getApiErrorMessage(err, 'Could not load the price summary.')));
    return () => {
      cancelled = true;
    };
  }, [itemCode, dateFrom, dateTo]);

  useEffect(() => {
    let cancelled = false;
    getPurchasePriceHistory(itemCode, { ...filters, page, per_page: PER_PAGE })
      .then((response) => {
        if (cancelled) return;
        setRows(response.data ?? []);
        setLastPage(response.meta?.last_page ?? 1);
        setTotal(response.meta?.total ?? 0);
        setError(null);
      })
      .catch((err) => !cancelled && setError(getApiErrorMessage(err, 'Could not load the purchase history.')))
      .finally(() => !cancelled && setLoadedKey(requestKey));
    return () => {
      cancelled = true;
    };
  }, [itemCode, filters, page, requestKey]);

  // Chart: the rows on this page, oldest first.
  const chartRows = useMemo(
    () =>
      [...rows].reverse().map((row) => ({
        label: `${displayDate(row.date)} · ${row.grn_no}`,
        date: displayDate(row.date),
        price: Number(row.unit_price),
      })),
    [rows]
  );

  const change = summary?.change_pct ?? null;

  return (
    <OperationModal
      title="Purchase price history"
      description={`${itemCode}${itemName ? ` · ${itemName}` : ''} — every GRN line for this item in your branch`}
      icon={History}
      onClose={onClose}
      width="max-w-6xl"
    >
      <div className="space-y-5 px-6 py-5">
        {error && <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Tile label="Last price" value={money(summary?.last_price)} hint={summary?.last_date ? `${displayDate(summary.last_date)} · ${summary.last_supplier_name ?? summary.last_supplier_code ?? ''}` : 'No purchases yet'} />
          <Tile
            label="Change vs previous"
            value={change === null ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`}
            hint={summary?.previous_price != null ? `Previous ${money(summary.previous_price)}` : undefined}
            tone={change === null || change === 0 ? undefined : change > 0 ? 'up' : 'down'}
          />
          <Tile label="Average (by qty)" value={money(summary?.avg_price)} hint={summary?.avg_effective_cost != null ? `Net of discounts & free qty ${money(summary.avg_effective_cost)}` : undefined} />
          <Tile label="Lowest / highest" value={`${money(summary?.min_price)}`} hint={`Highest ${money(summary?.max_price)}`} />
          <Tile label="Purchases" value={String(summary?.purchase_count ?? 0)} hint={`${summary?.total_qty ?? 0} units bought`} />
        </div>

        {summary && summary.by_supplier.length > 1 && (
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">By supplier (cheapest average first)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-4">Supplier</th>
                    <th className="py-1.5 pr-4 text-right">Purchases</th>
                    <th className="py-1.5 pr-4 text-right">Average</th>
                    <th className="py-1.5 pr-4 text-right">Lowest</th>
                    <th className="py-1.5 pr-4 text-right">Highest</th>
                    <th className="py-1.5 text-right">Last bought</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.by_supplier.map((row) => (
                    <tr key={row.supplier_code ?? 'none'}>
                      <td className="py-1.5 pr-4 text-slate-800">{row.supplier_name ?? row.supplier_code ?? '—'}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{row.purchase_count}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums font-medium">{money(row.avg_price)}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{money(row.min_price)}</td>
                      <td className="py-1.5 pr-4 text-right tabular-nums">{money(row.max_price)}</td>
                      <td className="py-1.5 text-right">{displayDate(row.last_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-medium text-slate-600">
            Supplier
            <select
              value={supplier}
              onChange={(event) => {
                setSupplier(event.target.value);
                setPage(1);
              }}
              className="mt-1 block w-56 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              <option value="">All suppliers</option>
              {summary?.by_supplier.map((row) => (
                <option key={row.supplier_code ?? 'none'} value={row.supplier_code ?? ''}>
                  {row.supplier_name ?? row.supplier_code}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            From
            <input type="date" value={dateFrom} onChange={(event) => {
                setDateFrom(event.target.value);
                setPage(1);
              }} className="mt-1 block rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <label className="text-xs font-medium text-slate-600">
            To
            <input type="date" value={dateTo} onChange={(event) => {
                setDateTo(event.target.value);
                setPage(1);
              }} className="mt-1 block rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          {(supplier || dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setSupplier('');
                setDateFrom('');
                setDateTo('');
                setPage(1);
              }}
              className="rounded-xl px-3 py-2 text-sm text-indigo-600 hover:bg-indigo-50"
            >
              Clear filters
            </button>
          )}
        </div>

        {chartRows.length > 1 && (
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Unit price over time</h3>
            <p className="mb-3 text-xs text-slate-500">Purchases shown in the table below, oldest to newest</p>
            <div className="h-56" role="img" aria-label="Unit purchase price over time">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartRows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID_COLOR} vertical={false} />
                  <XAxis dataKey="date" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={56} tickFormatter={compactNumber} domain={['auto', 'auto']} />
                  <Tooltip
                    cursor={{ stroke: CURSOR_COLOR }}
                    content={(props) => (
                      <ChartTooltip
                        active={props.active}
                        payload={props.payload as never}
                        label={(props.payload?.[0]?.payload as { label?: string } | undefined)?.label}
                      />
                    )}
                  />
                  <Line
                    type="monotone"
                    dataKey="price"
                    name="Unit price"
                    stroke={SERIES_PRIMARY}
                    strokeWidth={2}
                    dot={{ r: 3.5, fill: SERIES_PRIMARY, stroke: DOT_RING, strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        <div className="overflow-x-auto rounded-2xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">GRN</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Batch / store</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3 text-right">Unit price</th>
                <th className="px-4 py-3 text-right">Discount</th>
                <th className="px-4 py-3 text-right" title="Net value ÷ (qty + free qty)">Net unit cost</th>
                <th className="px-4 py-3 text-right">Sales price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    <LoaderCircle className="mx-auto h-5 w-5 animate-spin" />
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No purchases found for this item{supplier || dateFrom || dateTo ? ' with these filters' : ''}.
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => {
                  const older = rows[index + 1];
                  const price = Number(row.unit_price);
                  const diff = older ? price - Number(older.unit_price) : 0;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/80">
                      <td className="whitespace-nowrap px-4 py-2.5">{displayDate(row.date)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <div className="font-medium text-slate-800">{row.grn_no}</div>
                        {(row.ref_no || row.po_no) && (
                          <div className="text-xs text-slate-500">{[row.ref_no && `Ref ${row.ref_no}`, row.po_no].filter(Boolean).join(' · ')}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">{row.supplier_name ?? row.supplier_code ?? '—'}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        {[row.batch_no, row.store_name].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {row.qty}
                        {Number(row.free_qty) > 0 && <span className="text-xs text-emerald-600"> +{row.free_qty}</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums font-medium">
                        {money(row.unit_price)}
                        {older && diff !== 0 && (
                          <span className={`ml-1 text-xs ${diff > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                            {diff > 0 ? '▲' : '▼'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{Number(row.discount) > 0 ? money(row.discount) : '—'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{money(row.effective_unit_cost)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{money(row.sales_price)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {lastPage > 1 && (
          <div className="flex items-center justify-between text-sm text-slate-600">
            <span>
              Page {page} of {lastPage} · {total} purchases
            </span>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-xl border border-slate-200 px-3 py-1.5 disabled:opacity-40">
                Previous
              </button>
              <button type="button" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)} className="rounded-xl border border-slate-200 px-3 py-1.5 disabled:opacity-40">
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </OperationModal>
  );
}

// One summary request per item code for the lifetime of the page.
const summaryCache = new Map<string, Promise<PurchasePriceSummary | null>>();

function loadSummary(itemCode: string) {
  if (!summaryCache.has(itemCode)) {
    summaryCache.set(
      itemCode,
      getPurchasePriceSummary(itemCode)
        .then((response) => response.data ?? null)
        .catch(() => {
          summaryCache.delete(itemCode);
          return null;
        })
    );
  }
  return summaryCache.get(itemCode)!;
}

/** Call after saving a GRN so the next hint shows the new last price. */
export function clearPurchasePriceHintCache() {
  summaryCache.clear();
}

/**
 * Compact "last bought at" line for GRN entry. Shows the last price, its
 * supplier/date and the weighted average; flags the entered cost when it is
 * above the last price. Click opens the full history.
 */
export function LastPurchaseCostHint({ itemCode, itemName, enteredPrice }: { itemCode: string; itemName?: string; enteredPrice?: string }) {
  const [summary, setSummary] = useState<PurchasePriceSummary | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!itemCode) return;
    loadSummary(itemCode).then((data) => !cancelled && setSummary(data));
    return () => {
      cancelled = true;
    };
  }, [itemCode]);

  if (!itemCode || !summary || summary.last_price === null || summary.item_code !== itemCode) return null;

  const entered = Number(enteredPrice);
  const higher = enteredPrice !== '' && Number.isFinite(entered) && entered > summary.last_price;

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        className="mt-1 block w-full truncate text-left text-[11px] text-slate-500 hover:text-indigo-600"
        title={`Last ${money(summary.last_price)} on ${displayDate(summary.last_date)} from ${summary.last_supplier_name ?? summary.last_supplier_code ?? '—'} · Avg ${money(summary.avg_price)} · click for full history`}
      >
        Last {money(summary.last_price)}
        {summary.avg_price !== null && <> · Avg {money(summary.avg_price)}</>}
        {higher && <span className="ml-1 font-semibold text-rose-600">▲ above last</span>}
      </button>
      {/* Portal: the hint sits inside a <label>, which would otherwise swallow clicks in the modal. */}
      {open &&
        createPortal(
          <PurchasePriceHistoryModal itemCode={itemCode} itemName={itemName} onClose={() => setOpen(false)} />,
          document.body
        )}
    </>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'up' | 'down' }) {
  const Icon = tone === 'up' ? TrendingUp : tone === 'down' ? TrendingDown : null;
  const toneClass = tone === 'up' ? 'text-rose-600' : tone === 'down' ? 'text-emerald-600' : 'text-slate-900';
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1 flex items-center gap-1.5 text-lg font-bold tabular-nums ${toneClass}`}>
        {Icon && <Icon className="h-4 w-4" />}
        {value}
      </div>
      {hint && <div className="mt-0.5 truncate text-xs text-slate-500" title={hint}>{hint}</div>}
    </div>
  );
}
