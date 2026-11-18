'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { api } from '@/lib/api';
import type { StockItem } from '@/lib/inventory';

type ReorderAlert = StockItem & { current_stock: number; deficit: number };

/** Low-stock alerts (items below reorder level), most urgent first. */
export function AlertsCard() {
  const [alerts, setAlerts] = useState<ReorderAlert[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get<ReorderAlert[]>('/v1/stock/reorder-alerts')
      .then((response) => {
        if (cancelled) return;
        const rows = [...(response.data ?? [])].sort(
          (a, b) => a.current_stock - b.current_stock || b.deficit - a.deficit
        );
        setAlerts(rows);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Alerts</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {alerts ? `${alerts.length} item${alerts.length === 1 ? '' : 's'} below reorder level` : 'Stock levels'}
          </p>
        </div>
        <Link
          href="/dashboard/reorder-alerts"
          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50"
        >
          View all
        </Link>
      </div>

      {failed && <p className="text-sm text-rose-700">Could not load stock alerts.</p>}

      {!alerts && !failed && (
        <div className="space-y-2">
          {[0, 1, 2].map((index) => <div key={index} className="h-16 animate-pulse rounded-xl bg-slate-50" />)}
        </div>
      )}

      {alerts && alerts.length === 0 && (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-4 text-sm font-medium text-emerald-800">
          <CircleCheck className="h-4 w-4" /> All stock levels healthy
        </p>
      )}

      {alerts && alerts.length > 0 && (
        <ul className="space-y-2">
          {alerts.slice(0, 5).map((alert) => {
            const out = alert.current_stock <= 0;
            return (
              <li key={alert.item_code} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${
                    out ? 'bg-rose-50 text-rose-600 ring-rose-100' : 'bg-amber-50 text-amber-600 ring-amber-100'
                  }`}
                >
                  <TriangleAlert className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-900">{alert.item_description}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {out ? 'Out of stock' : `${alert.current_stock} left`} · reorder at {alert.reorder_level}
                  </span>
                </span>
                <Link
                  href="/dashboard/reorder-alerts"
                  aria-label={`View ${alert.item_description} in reorder alerts`}
                  className="shrink-0 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                >
                  View
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
