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

        return [
            'bc' => $bc,
            'year' => $year,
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
}
