<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\Collector;
use App\Models\CollectorTarget;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Monthly collection targets set per collector (not Super-Admin-only, unlike
 * the branch-wide TargetController) — drives the "your target" figure on
 * that collector's mobile dashboard once set.
 */
class RecoveryCollectorTargetController extends BaseController
{
    private const AMOUNT_RULE = ['required', 'numeric', 'min:0', 'max:9999999999999'];

    public function index(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['required', 'integer'],
            'year' => ['required', 'integer', 'between:2000,2100'],
        ]);

        $user = $request->user();
        $collector = Collector::where('BC', $user->BC)->findOrFail($validated['collector_id']);

        return $this->successResponse($this->payload($user->BC, $collector, (int) $validated['year']));
    }

    public function update(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['required', 'integer'],
            'year' => ['required', 'integer', 'between:2000,2100'],
            'months' => ['required', 'array', 'size:12'],
            'months.*.month' => ['required', 'integer', 'between:1,12', 'distinct'],
            'months.*.collection' => self::AMOUNT_RULE,
        ]);

        $user = $request->user();
        $collector = Collector::where('BC', $user->BC)->findOrFail($validated['collector_id']);

        DB::transaction(function () use ($validated, $user, $collector) {
            foreach ($validated['months'] as $period) {
                $target = CollectorTarget::query()->firstOrNew([
                    'BC' => $user->BC,
                    'collector_id' => $collector->id,
                    'target_year' => (int) $validated['year'],
                    'target_month' => (int) $period['month'],
                ]);
                if (! $target->exists) {
                    $target->created_by = $user->id;
                }
                $target->fill([
                    'collection_target' => round((float) $period['collection'], 2),
                    'updated_by' => $user->id,
                ])->save();
            }
        });

        return $this->successResponse(
            $this->payload($user->BC, $collector, (int) $validated['year']),
            'Targets saved.'
        );
    }

    private function payload(string $bc, Collector $collector, int $year): array
    {
        $rows = CollectorTarget::query()
            ->where('BC', $bc)
            ->where('collector_id', $collector->id)
            ->where('target_year', $year)
            ->get()
            ->keyBy('target_month');

        return [
            'collector_id' => $collector->id,
            'collector_name' => $collector->name,
            'year' => $year,
            'months' => collect(range(1, 12))
                ->map(fn (int $month) => [
                    'month' => $month,
                    'collection' => round((float) ($rows->get($month)?->collection_target ?? 0), 2),
                ])
                ->values(),
            'updated_at' => $rows->max('updated_at'),
        ];
    }
}
