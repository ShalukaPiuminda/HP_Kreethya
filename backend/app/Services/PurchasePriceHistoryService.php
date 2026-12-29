<?php

namespace App\Services;

use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Item purchase price history, read straight from GRN lines.
 *
 * GRNs are never edited or deleted (corrections go through purchase returns),
 * so t_purchases_details is already an immutable price log and no separate
 * history table is needed. Served by idx_purchase_detail_item_date.
 */
class PurchasePriceHistoryService
{
    /**
     * @param  array{supplier_code?: ?string, store_id?: ?int, date_from?: ?string, date_to?: ?string}  $filters
     */
    public function history(string $itemCode, string $BC, array $filters = [], int $perPage = 25): LengthAwarePaginator
    {
        return $this->baseQuery($itemCode, $BC, $filters)
            ->select([
                'd.id',
                'd.Invoice_date as date',
                'd.Invoice_no as grn_no',
                's.Ref_no as ref_no',
                's.supplier_code',
                DB::raw('COALESCE(sup.name, s.Customer_Name) as supplier_name'),
                's.purchase_order_no as po_no',
                'd.batch_no',
                'd.store_id',
                'st.name as store_name',
                'd.QTY as qty',
                'd.free_qty',
                'd.Unit_price as unit_price',
                'd.Discount as discount',
                'd.Net_value as net_value',
                'd.Sales_price as sales_price',
            ])
            ->leftJoin('stores as st', 'st.id', '=', 'd.store_id')
            ->orderByDesc('d.Invoice_date')
            ->orderByDesc('d.id')
            ->paginate($perPage)
            ->through(function ($row) {
                $units = (int) $row->qty + (int) ($row->free_qty ?? 0);
                $row->effective_unit_cost = $units > 0 ? round((float) $row->net_value / $units, 2) : null;

                return $row;
            });
    }

    /**
     * @param  array{supplier_code?: ?string, store_id?: ?int, date_from?: ?string, date_to?: ?string}  $filters
     */
    public function summary(string $itemCode, string $BC, array $filters = []): array
    {
        $totals = $this->baseQuery($itemCode, $BC, $filters)
            ->selectRaw('COUNT(*) as purchase_count')
            ->selectRaw('MIN(d.Unit_price) as min_price')
            ->selectRaw('MAX(d.Unit_price) as max_price')
            ->selectRaw('SUM(d.QTY) as total_qty')
            ->selectRaw('SUM(COALESCE(d.free_qty, 0)) as total_free_qty')
            ->selectRaw('SUM(d.Net_value) as total_value')
            ->selectRaw('SUM(d.Unit_price * d.QTY) as total_gross')
            ->first();

        $lastTwo = $this->baseQuery($itemCode, $BC, $filters)
            ->select([
                'd.Invoice_date as date',
                'd.Invoice_no as grn_no',
                'd.Unit_price as unit_price',
                's.supplier_code',
                DB::raw('COALESCE(sup.name, s.Customer_Name) as supplier_name'),
            ])
            ->orderByDesc('d.Invoice_date')
            ->orderByDesc('d.id')
            ->limit(2)
            ->get();

        $bySupplier = $this->baseQuery($itemCode, $BC, $filters)
            ->select([
                's.supplier_code',
                DB::raw('MAX(COALESCE(sup.name, s.Customer_Name)) as supplier_name'),
            ])
            ->selectRaw('COUNT(*) as purchase_count')
            ->selectRaw('MIN(d.Unit_price) as min_price')
            ->selectRaw('MAX(d.Unit_price) as max_price')
            ->selectRaw('SUM(d.Unit_price * d.QTY) as total_gross')
            ->selectRaw('SUM(d.QTY) as total_qty')
            ->selectRaw('MAX(d.Invoice_date) as last_date')
            ->groupBy('s.supplier_code')
            ->get()
            ->map(function ($row) {
                $qty = (int) $row->total_qty;

                return [
                    'supplier_code' => $row->supplier_code,
                    'supplier_name' => $row->supplier_name,
                    'purchase_count' => (int) $row->purchase_count,
                    'min_price' => $this->money($row->min_price),
                    'max_price' => $this->money($row->max_price),
                    'avg_price' => $qty > 0 ? round((float) $row->total_gross / $qty, 2) : null,
                    'last_date' => $row->last_date,
                ];
            })
            ->sortBy('avg_price')
            ->values();

        $last = $lastTwo->get(0);
        $previous = $lastTwo->get(1);
        $qty = (int) ($totals->total_qty ?? 0);
        $units = $qty + (int) ($totals->total_free_qty ?? 0);

        $changePct = null;
        if ($last && $previous && (float) $previous->unit_price > 0) {
            $changePct = round(((float) $last->unit_price - (float) $previous->unit_price) / (float) $previous->unit_price * 100, 2);
        }

        return [
            'item_code' => $itemCode,
            'purchase_count' => (int) ($totals->purchase_count ?? 0),
            'total_qty' => $qty,
            'last_price' => $last ? $this->money($last->unit_price) : null,
            'last_date' => $last?->date,
            'last_grn_no' => $last?->grn_no,
            'last_supplier_code' => $last?->supplier_code,
            'last_supplier_name' => $last?->supplier_name,
            'previous_price' => $previous ? $this->money($previous->unit_price) : null,
            'change_pct' => $changePct,
            'min_price' => $this->money($totals->min_price ?? null),
            'max_price' => $this->money($totals->max_price ?? null),
            // Weighted by paid quantity, before discounts.
            'avg_price' => $qty > 0 ? round((float) $totals->total_gross / $qty, 2) : null,
            // Net of line discounts, spread over paid + free units.
            'avg_effective_cost' => $units > 0 ? round((float) $totals->total_value / $units, 2) : null,
            'by_supplier' => $bySupplier,
        ];
    }

    private function baseQuery(string $itemCode, string $BC, array $filters): Builder
    {
        return DB::table('t_purchases_details as d')
            ->join('t_purchases_sums as s', 's.Invoice_no', '=', 'd.Invoice_no')
            ->leftJoin('suppliers as sup', 'sup.Code', '=', 's.supplier_code')
            ->where('d.Item_code', $itemCode)
            ->where('d.BC', $BC)
            ->when($filters['supplier_code'] ?? null, fn (Builder $q, $code) => $q->where('s.supplier_code', $code))
            ->when($filters['store_id'] ?? null, fn (Builder $q, $storeId) => $q->where('d.store_id', $storeId))
            ->when($filters['date_from'] ?? null, fn (Builder $q, $date) => $q->whereDateIndexed('d.Invoice_date', '>=', $date))
            ->when($filters['date_to'] ?? null, fn (Builder $q, $date) => $q->whereDateIndexed('d.Invoice_date', '<=', $date));
    }

    private function money($value): ?float
    {
        return $value === null ? null : round((float) $value, 2);
    }
}
