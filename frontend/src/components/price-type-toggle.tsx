'use client';

import type { StockBatch, StockItem } from '@/lib/inventory';
import { PRICE_TYPE_LABELS, tierHint, type PriceType } from '@/lib/wholesale';

/**
 * Retail / Wholesale switch for one invoice line. Renders nothing for items
 * without wholesale pricing, so those lines look exactly as before.
 */
export function PriceTypeToggle({
  item,
  value,
  onChange,
  issue,
  batch,
}: {
  item: StockItem | undefined;
  value: PriceType;
  onChange: (value: PriceType) => void;
  /** Rule the line currently breaks, shown in red. */
  issue?: string | null;
  batch?: StockBatch;
}) {
  if (!item?.wholesale_enabled) return null;

  const hint = tierHint(item, value, batch);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span
        role="radiogroup"
        aria-label="Price type"
        className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm"
      >
        {(['retail', 'wholesale'] as const).map((type) => (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={value === type}
            onClick={() => onChange(type)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
              value === type
                ? type === 'wholesale'
                  ? 'bg-amber-500 text-white'
                  : 'bg-slate-900 text-white'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            {PRICE_TYPE_LABELS[type]}
          </button>
        ))}
      </span>
      {issue ? (
        <span className="text-[11px] font-semibold text-rose-600">{issue}</span>
      ) : (
        hint && <span className="text-[11px] text-slate-500">{hint}</span>
      )}
    </span>
  );
}
