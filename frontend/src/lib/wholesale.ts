import type { StockBatch, StockItem } from '@/lib/inventory';

/** Which price a sales / hire purchase line is sold at. */
export type PriceType = 'retail' | 'wholesale';

export const PRICE_TYPE_LABELS: Record<PriceType, string> = {
  retail: 'Retail',
  wholesale: 'Wholesale',
};

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Mirrors the backend: wholesale only applies to items that have it enabled. */
export function effectivePriceType(item: StockItem | undefined, type: PriceType): PriceType {
  return item?.wholesale_enabled && type === 'wholesale' ? 'wholesale' : 'retail';
}

export function batchPrice(batch: StockBatch | undefined, type: PriceType): number {
  if (!batch) return 0;
  if (type === 'wholesale' && batch.wholesale_price !== null && batch.wholesale_price !== undefined) {
    return num(batch.wholesale_price);
  }
  return num(batch.sales_price);
}

export function standardPrice(item: StockItem, type: PriceType): number {
  if (
    effectivePriceType(item, type) === 'wholesale' &&
    item.standard_wholesale_price !== null &&
    item.standard_wholesale_price !== undefined
  ) {
    return num(item.standard_wholesale_price);
  }
  return num(item.standard_sales_price);
}

interface TierRange {
  minQty: number | null;
  maxQty: number | null;
  minPrice: number | null;
  maxPrice: number | null;
}

export function tierRange(item: StockItem, type: PriceType, batch?: StockBatch): TierRange {
  const tier = effectivePriceType(item, type);
  const pick = (value: number | null | undefined) =>
    value === null || value === undefined ? null : num(value);
  const owner = item.is_batch ? batch : item;

  return {
    minQty: pick(owner?.[`${tier}_min_qty`]),
    maxQty: pick(owner?.[`${tier}_max_qty`]),
    minPrice: pick(owner?.[`${tier}_min_price`]),
    maxPrice: pick(owner?.[`${tier}_max_price`]),
  };
}

const rangeText = (min: number | null, max: number | null, format: (value: number) => string) => {
  if (min !== null && max !== null) return `${format(min)}–${format(max)}`;
  if (min !== null) return `${format(min)}+`;
  if (max !== null) return `up to ${format(max)}`;
  return null;
};

/** Short hint such as "Qty 10+ · Price 80.00–90.00", or null when the tier has no limits. */
export function tierHint(item: StockItem, type: PriceType, batch?: StockBatch): string | null {
  const range = tierRange(item, type, batch);
  const qty = rangeText(range.minQty, range.maxQty, (value) => String(value));
  const price = rangeText(range.minPrice, range.maxPrice, (value) => value.toFixed(2));
  const parts = [qty && `Qty ${qty}`, price && `Price ${price}`].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** First rule the line breaks for its selected tier, or null. */
export function tierIssue(item: StockItem, type: PriceType, qty: number, unitPrice: number, batch?: StockBatch): string | null {
  if (!item.wholesale_enabled) return null;

  const label = PRICE_TYPE_LABELS[effectivePriceType(item, type)].toLowerCase();
  const range = tierRange(item, type, batch);

  if (range.minQty !== null && qty < range.minQty) return `Minimum ${label} quantity is ${range.minQty}.`;
  if (range.maxQty !== null && qty > range.maxQty) return `Maximum ${label} quantity is ${range.maxQty}.`;
  if (range.minPrice !== null && unitPrice < range.minPrice) return `Minimum ${label} price is ${range.minPrice.toFixed(2)}.`;
  if (range.maxPrice !== null && unitPrice > range.maxPrice) return `Maximum ${label} price is ${range.maxPrice.toFixed(2)}.`;
  return null;
}
