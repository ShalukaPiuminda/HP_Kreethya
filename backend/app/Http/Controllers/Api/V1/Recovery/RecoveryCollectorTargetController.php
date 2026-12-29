<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\Collector;
use App\Models\CollectorTarget;
use App\Models\RecoveryPaymentSubmission;
use App\Models\User;
use App\Services\Notifications\RecoveryNotifier;
use App\Services\Recovery\CollectorTargetCalculator;
use App\Services\Recovery\CollectorTargetRecalculationService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Monthly collection targets set per collector (not Super-Admin-only, unlike
 * the branch-wide TargetController) — drives the "your target" figure on
 * that collector's mobile dashboard once set. Values are suggested by
 * CollectorTargetCalculator (on demand here, and every 30 minutes via
 * CollectorTargetRecalculationService) rather than freely typed, unless an
 * admin manually overrides a specific month via update().
 */
class RecoveryCollectorTargetController extends BaseController
{
    private const AMOUNT_RULE = ['required', 'numeric', 'min:0', 'max:9999999999999'];

    public function __construct(
        private readonly RecoveryNotifier $notifier,
        private readonly CollectorTargetCalculator $calculator,
        private readonly CollectorTargetRecalculationService $recalculation,
    ) {
    }

    /**
     * One row per collector in the branch — every collector appears even if
     * they have no target rows yet (amount 0), so the full roster is always
     * visible. `month` narrows the amount shown to that one month instead of
     * the year's total, and `locked` flags whether the shown figure (that
     * month, or any month when no filter is given) was manually overridden.
     */
    public function list(Request $request)
    {
        $validated = $request->validate([
            'year' => ['required', 'integer', 'between:2000,2100'],
            'month' => ['nullable', 'integer', 'between:1,12'],
        ]);

        $bc = $request->user()->BC;
        $month = $validated['month'] ?? null;

        $targets = CollectorTarget::where('BC', $bc)
            ->where('target_year', $validated['year'])
            ->get()
            ->groupBy('collector_id');

        $rows = Collector::where('BC', $bc)
            ->orderBy('name')
            ->get(['id', 'name', 'is_active'])
            ->map(function (Collector $collector) use ($targets, $month, $validated) {
                $rowsForCollector = $targets->get($collector->id, collect());
                $relevant = $month ? $rowsForCollector->where('target_month', $month) : $rowsForCollector;

                return [
                    'collector_id' => $collector->id,
                    'collector_name' => $collector->name,
                    'is_active' => $collector->is_active,
                    'target_year' => (int) $validated['year'],
                    'amount' => round((float) $relevant->sum('collection_target'), 2),
                    // Whole-year view: flag if ANY month has been manually overridden,
                    // so the admin knows to check before trusting it's fully live.
                    'locked' => $relevant->contains(fn (CollectorTarget $t) => $t->updated_by !== null),
                    'updated_at' => $rowsForCollector->max('updated_at'),
                ];
            });

        return $this->successResponse($rows->values());
    }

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

        $payload = $this->payload($user->BC, $collector, (int) $validated['year']);
        $totalTarget = collect($payload['months'])->sum('collection');
        $this->notifier->targetUpdated($collector->id, $user->BC, (int) $validated['year'], $totalTarget);

        return $this->successResponse($payload, 'Targets saved.');
    }

    /**
     * Recalculates and immediately saves this collector's whole year from
     * their currently assigned agreements (skipping any manually-locked
     * month) — the "refresh now" action, same engine as the scheduled job.
     */
    public function calculate(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['required', 'integer'],
            'year' => ['required', 'integer', 'between:2000,2100'],
        ]);

        $bc = $request->user()->BC;
        $collector = Collector::where('BC', $bc)->findOrFail($validated['collector_id']);

        $this->recalculation->recalculateYear($bc, $collector->id, (int) $validated['year']);

        return $this->successResponse($this->payload($bc, $collector, (int) $validated['year']), 'Recalculated.');
    }

    /** Sets up (or refreshes) every collector in the branch for one year in a single action. */
    public function bulkCalculate(Request $request)
    {
        $validated = $request->validate([
            'year' => ['required', 'integer', 'between:2000,2100'],
        ]);

        $bc = $request->user()->BC;
        $collectorIds = Collector::where('BC', $bc)->pluck('id');

        foreach ($collectorIds as $collectorId) {
            $this->recalculation->recalculateYear($bc, $collectorId, (int) $validated['year']);
        }

        return $this->successResponse(['collectors' => $collectorIds->count()], 'Targets calculated for every collector.');
    }

    /** Clears a manual override on one month so it rejoins live auto-calculation. */
    public function resumeAuto(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['required', 'integer'],
            'year' => ['required', 'integer', 'between:2000,2100'],
            'month' => ['required', 'integer', 'between:1,12'],
        ]);

        $bc = $request->user()->BC;
        $collector = Collector::where('BC', $bc)->findOrFail($validated['collector_id']);

        $this->recalculation->resumeMonth($bc, $collector->id, (int) $validated['year'], (int) $validated['month']);

        return $this->successResponse($this->payload($bc, $collector, (int) $validated['year']), 'Resumed auto-calculation.');
    }

    /** Per-agreement breakdown behind one month's calculated figure — powers the admin's "view agreements" popup. */
    public function breakdown(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['required', 'integer'],
            'year' => ['required', 'integer', 'between:2000,2100'],
            'month' => ['required', 'integer', 'between:1,12'],
        ]);

        $bc = $request->user()->BC;
        $collector = Collector::where('BC', $bc)->findOrFail($validated['collector_id']);

        return $this->successResponse(
            $this->calculator->monthBreakdown($bc, $collector->id, (int) $validated['year'], (int) $validated['month'])
        );
    }

    public function destroy(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['required', 'integer'],
            'year' => ['required', 'integer', 'between:2000,2100'],
        ]);

        $bc = $request->user()->BC;

        CollectorTarget::where('BC', $bc)
            ->where('collector_id', $validated['collector_id'])
            ->where('target_year', $validated['year'])
            ->delete();

        return $this->successResponse(null, 'Target deleted successfully.');
    }

    private function payload(string $bc, Collector $collector, int $year): array
    {
        $rows = CollectorTarget::query()
            ->where('BC', $bc)
            ->where('collector_id', $collector->id)
            ->where('target_year', $year)
            ->get()
            ->keyBy('target_month');

        $userId = User::where('BC', $bc)->where('collector_id', $collector->id)->value('id');

        // Approved collections grouped by calendar month, for the achieved-vs-target
        // progress bar in the detail view — not computed when editing/saving.
        $achieved = $userId ? RecoveryPaymentSubmission::where('BC', $bc)
            ->where('user_id', $userId)
            ->where('status', 'approved')
            ->whereYear('submitted_at', $year)
            ->selectRaw('MONTH(submitted_at) as m, SUM(amount) as total')
            ->groupBy('m')
            ->pluck('total', 'm') : collect();

        return [
            'collector_id' => $collector->id,
            'collector_name' => $collector->name,
            'year' => $year,
            'months' => collect(range(1, 12))
                ->map(fn (int $month) => [
                    'month' => $month,
                    'collection' => round((float) ($rows->get($month)?->collection_target ?? 0), 2),
                    'achieved' => round((float) ($achieved->get($month) ?? 0), 2),
                    'locked' => $rows->get($month)?->updated_by !== null,
                ])
                ->values(),
            'updated_at' => $rows->max('updated_at'),
        ];
    }
}
