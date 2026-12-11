<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BranchDel;
use App\Models\SalesTarget;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Target setup (Super Admin only): yearly and monthly Sales / HP / Collection
 * targets per branch.
 */
class TargetController extends BaseController
{
    private const AMOUNT_RULE = ['required', 'numeric', 'min:0', 'max:9999999999999'];

    public function index(Request $request)
    {
        $validated = $request->validate([
            'year' => ['nullable', 'integer', 'between:2000,2100'],
            'bc' => ['nullable', 'string', 'max:20'],
        ]);

        return $this->successResponse($this->payload(
            $validated['bc'] ?? $request->user()->BC,
            (int) ($validated['year'] ?? now()->year)
        ));
    }

    public function update(Request $request)
    {
        $validated = $request->validate([
            'bc' => ['required', 'string', 'max:20'],
            'year' => ['required', 'integer', 'between:2000,2100'],
            'yearly' => ['required', 'array'],
            'yearly.sales' => self::AMOUNT_RULE,
            'yearly.hp' => self::AMOUNT_RULE,
            'yearly.collection' => self::AMOUNT_RULE,
            'months' => ['required', 'array', 'size:12'],
            'months.*.month' => ['required', 'integer', 'between:1,12', 'distinct'],
            'months.*.sales' => self::AMOUNT_RULE,
            'months.*.hp' => self::AMOUNT_RULE,
            'months.*.collection' => self::AMOUNT_RULE,
        ]);

        $userId = $request->user()->id;
        $periods = collect($validated['months'])
            ->prepend(['month' => SalesTarget::YEARLY] + $validated['yearly']);

        DB::transaction(function () use ($periods, $validated, $userId) {
            foreach ($periods as $period) {
                $target = SalesTarget::query()->firstOrNew([
                    'BC' => $validated['bc'],
                    'target_year' => (int) $validated['year'],
                    'target_month' => (int) $period['month'],
                ]);
                if (! $target->exists) {
                    $target->created_by = $userId;
                }
                $target->fill([
                    'sales_target' => round((float) $period['sales'], 2),
                    'hp_target' => round((float) $period['hp'], 2),
                    'collection_target' => round((float) $period['collection'], 2),
                    'updated_by' => $userId,
                ])->save();
            }
        });

        return $this->successResponse(
            $this->payload($validated['bc'], (int) $validated['year']),
            'Targets saved.'
        );
    }

    private function payload(string $bc, int $year): array
    {
        $rows = SalesTarget::query()
            ->where('BC', $bc)
            ->where('target_year', $year)
            ->get()
            ->keyBy('target_month');

        $amounts = fn (?SalesTarget $row) => [
            'sales' => round((float) ($row?->sales_target ?? 0), 2),
            'hp' => round((float) ($row?->hp_target ?? 0), 2),
            'collection' => round((float) ($row?->collection_target ?? 0), 2),
        ];

        $due = $this->instalmentsDue($bc, $year);

        return [
            'bc' => $bc,
            'year' => $year,
            'collection_receivable' => $this->receivable($bc),
            'collection_due' => [
                'yearly' => round(array_sum($due), 2),
                'months' => collect(range(1, 12))
                    ->map(fn (int $month) => ['month' => $month, 'amount' => round($due[$month] ?? 0, 2)])
                    ->values(),
            ],
            'yearly' => $amounts($rows->get(SalesTarget::YEARLY)),
            'months' => collect(range(1, 12))
                ->map(fn (int $month) => ['month' => $month] + $amounts($rows->get($month)))
                ->values(),
            'branches' => BranchDel::query()
                ->where('is_active', true)
                ->orderBy('bccode')
                ->get(['bccode', 'name']),
            'updated_at' => $rows->max('updated_at'),
        ];
    }

    /**
     * All money still to be collected from the branch's customers: unpaid
     * credit-sale invoices plus HP agreement outstanding (incl. down payment),
     * matching SalesService::customerOutstanding().
     *
     * @return array{sales: float, hp: float, total: float}
     */
    private function receivable(string $bc): array
    {
        $sales = (float) DB::table('t_invoice_sums')
            ->where('is_opening', false)
            ->where('BC', $bc)
            ->whereIn('status', ['posted', 'partially_returned'])
            ->selectRaw('COALESCE(SUM(CASE WHEN Net_Amount - COALESCE(returned_amount, 0) - COALESCE(paid_amount, 0) > 0 THEN Net_Amount - COALESCE(returned_amount, 0) - COALESCE(paid_amount, 0) ELSE 0 END), 0) as total')
            ->value('total');

        $hp = (float) DB::table('t_hire_purchase_sums')
            ->where('BC', $bc)
            ->whereIn('status', ['active', 'completed'])
            ->selectRaw('COALESCE(SUM(COALESCE(outstanding_amount, 0) + COALESCE(down_payment_outstanding, 0)), 0) as total')
            ->value('total');

        return [
            'sales' => round($sales, 2),
            'hp' => round($hp, 2),
            'total' => round($sales + $hp, 2),
        ];
    }

    /**
     * HP instalments falling due per month for the branch (returned agreements
     * excluded), used to pre-fill empty Collection targets.
     *
     * @return array<int, float> month => amount
     */
    private function instalmentsDue(string $bc, int $year): array
    {
        $totals = [];
        DB::table('t_instalments as i')
            ->join('t_hire_purchase_sums as h', 'h.invoice_no', '=', 'i.invoice_no')
            ->where('i.BC', $bc)
            ->whereNotIn('h.status', ['returned', 'seized', 'rescheduled'])
            ->whereDateIndexed('i.instalment_date', '>=', sprintf('%04d-01-01', $year))
            ->whereDateIndexed('i.instalment_date', '<=', sprintf('%04d-12-31', $year))
            ->get(['i.instalment_date', 'i.instalment_amount'])
            ->each(function ($row) use (&$totals) {
                $month = (int) substr((string) $row->instalment_date, 5, 2);
                $totals[$month] = ($totals[$month] ?? 0) + (float) $row->instalment_amount;
            });

        return $totals;
    }
}
