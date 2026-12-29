'use client';

import { useEffect, useState } from 'react';
import { api, getApiErrorMessage } from '@/lib/api';
import type { OtherBranchStock as BranchRow } from '@/lib/branch-transfers';

/**
 * Where else an item is in stock: other branches' quantity, what is on its way to them, and
 * their phone number, so staff can send the customer there or ask that branch for a transfer.
 */
export function OtherBranchStock({ itemCode, compact = false }: { itemCode: string; compact?: boolean }) {
  const [rows, setRows] = useState<BranchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<BranchRow[]>(`/v1/stock/${encodeURIComponent(itemCode)}/branches`)
      .then((response) => {
        if (active) setRows(response.data ?? []);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, 'Unable to load other branches.'));
      });
    return () => {
      active = false;
    };
  }, [itemCode]);

  if (error) return <p className="text-xs text-rose-600">{error}</p>;
  if (rows === null) return <p className="text-xs text-slate-400">Checking other branches...</p>;
  if (rows.length === 0) return <p className="text-xs text-slate-400">There are no other branches.</p>;

  const withStock = rows.filter((row) => row.qty_in_hand > 0 || row.in_transit_qty > 0);
  const shown = compact ? withStock : rows;
  if (shown.length === 0) return <p className="text-xs text-slate-500">No other branch has this item in stock.</p>;

  return (
    <div className="space-y-2">
      {shown.map((row) => (
        <div key={row.bccode} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-700">
              <span className="font-mono text-xs text-slate-500">{row.bccode}</span> {row.branch_name}
            </div>
            <div className="truncate text-xs text-slate-400">
              {[row.phone, row.address].filter(Boolean).join(' · ') || 'No contact details'}
              {row.in_transit_qty > 0 && <span className="text-amber-600"> · {row.in_transit_qty} on the way</span>}
            </div>
          </div>
          <div className={`text-lg font-bold ${row.qty_in_hand > 0 ? 'text-emerald-700' : 'text-slate-300'}`}>{row.qty_in_hand}</div>
        </div>
      ))}
    </div>
  );
}
