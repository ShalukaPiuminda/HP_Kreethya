<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\Collector;
use App\Models\CollectorTarget;
use App\Models\RecoveryPaymentSubmission;
use App\Models\User;
use App\Services\Notifications\RecoveryNotifier;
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

    public function __construct(private readonly RecoveryNotifier $notifier)
    {
    }

    /** One row per (collector, year) target set — for the admin list table. */
    public function list(Request $request)
    {
        $bc = $request->user()->BC;

        $rows = CollectorTarget::query()
            ->where('BC', $bc)
            ->select('collector_id', 'target_year')
            ->selectRaw('SUM(collection_target) as total, MAX(updated_at) as updated_at')
            ->groupBy('collector_id', 'target_year')
            ->with('collector:id,name')
            ->orderByDesc('target_year')
            ->orderBy('collector_id')
            ->get();

        return $this->successResponse($rows);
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
                ])
                ->values(),
            'updated_at' => $rows->max('updated_at'),
        ];
    }
}
