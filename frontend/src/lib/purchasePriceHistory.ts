import { api } from '@/lib/api';

export interface PurchasePriceRow {
  id: number;
  date: string;
  grn_no: string;
  ref_no: string | null;
  supplier_code: string | null;
  supplier_name: string | null;
  po_no: string | null;
  batch_no: string | null;
  store_id: number | null;
  store_name: string | null;
  qty: number;
  free_qty: number | null;
  unit_price: string | number;
  discount: string | number | null;
  net_value: string | number;
  sales_price: string | number | null;
  effective_unit_cost: number | null;
}

export interface SupplierPriceSummary {
  supplier_code: string | null;
  supplier_name: string | null;
  purchase_count: number;
  min_price: number | null;
  max_price: number | null;
  avg_price: number | null;
  last_date: string | null;
}

export interface PurchasePriceSummary {
  item_code: string;
  purchase_count: number;
  total_qty: number;
  last_price: number | null;
  last_date: string | null;
  last_grn_no: string | null;
  last_supplier_code: string | null;
  last_supplier_name: string | null;
  previous_price: number | null;
  change_pct: number | null;
  min_price: number | null;
  max_price: number | null;
  avg_price: number | null;
  avg_effective_cost: number | null;
  by_supplier: SupplierPriceSummary[];
}

export interface PriceHistoryFilters {
  supplier_code?: string;
  store_id?: number | string;
  date_from?: string;
  date_to?: string;
  page?: number;
  per_page?: number;
}

function query(filters: PriceHistoryFilters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  });
  const text = params.toString();
  return text ? `?${text}` : '';
}

export function getPurchasePriceHistory(itemCode: string, filters: PriceHistoryFilters = {}) {
  return api.get<PurchasePriceRow[]>(
    `/v1/items/${encodeURIComponent(itemCode)}/purchase-price-history${query(filters)}`
  );
}

export function getPurchasePriceSummary(itemCode: string, filters: PriceHistoryFilters = {}) {
  return api.get<PurchasePriceSummary>(
    `/v1/items/${encodeURIComponent(itemCode)}/purchase-price-summary${query(filters)}`
  );
}
