<?php

namespace App\Services\Recovery;

use App\Models\Collector;
use App\Models\CollectorTarget;
use App\Services\Notifications\RecoveryNotifier;

/**
 * Keeps saved collector targets in sync with reality by re-running
 * CollectorTargetCalculator — on a schedule (every 30 minutes — see
 * routes/console.php — rather than once a day, so targets stay close to
 * real-time) and on demand (single-collector or bulk recalculation from the
 * admin page). Only ever touches the current month and months after it — a
 * month that's already finished stays exactly as it was targeted, even if
 * more arrears turn up for it later.
 *
 * A month an admin has manually corrected (collector_targets.updated_by is
 * not null — the same column RecoveryCollectorTargetController::update()
 * already stamps on a manual save) is skipped entirely until the admin
 * explicitly resumes auto-calculation for it via resumeMonth().
 *
 * A collector who has left (collectors.is_active = false) is skipped
 * entirely, in every month — once their coverage is handed over to a
 * replacement, CollectorTargetCalculator would otherwise attribute nothing
 * to them and recalculation would overwrite their whole history (including
 * already-finished months) down to zero. Their last saved figures stay as a
 * historical record instead.
 */
class CollectorTargetRecalculationService
{
    public function __construct(
        private readonly CollectorTargetCalculator $calculator,
        private readonly RecoveryNotifier $notifier,
    ) {
    }

    /**
     * Scheduled sweep: every (BC, collector_id, target_year) that already has
     * at least one saved row gets recalculated — nothing is auto-provisioned
     * for a collector who's never had a target set up (see bulkCalculate()
     * for setting up the whole roster at once).
     *
     * @return array<string,int> "BC:collector_id:year" => number of months changed, for tracked periods that actually changed
     */
    public function run(): array
    {
        $today = today();
        $tracked = CollectorTarget::query()
            ->select('BC', 'collector_id', 'target_year')
            ->distinct()
            ->where('target_year', '>=', $today->year)
            ->get();

        $changedSummary = [];

        foreach ($tracked as $period) {
            $bc = $period->BC;
            $collectorId = $period->collector_id;
            $year = (int) $period->target_year;
            $fromMonth = $year === $today->year ? $today->month : 1;

            $changedMonths = $this->recalculateYear($bc, $collectorId, $year, $fromMonth);
            if (empty($changedMonths)) {
                continue;
            }

            $collector = Collector::find($collectorId);
            $this->notifier->targetAutoAdjusted($bc, $collectorId, $collector?->name ?? 'Collector', $year, max($changedMonths), count($changedMonths));
            $changedSummary["{$bc}:{$collectorId}:{$year}"] = count($changedMonths);
        }

        return $changedSummary;
    }

    /**
     * Recalculates one collector's (BC, year) from $fromMonth onward, skipping
     * any manually-locked month, and saves whatever actually changed with
     * updated_by = null (still eligible for future auto-recalculation). Used
     * directly (no notification) by the on-demand single/bulk admin actions,
     * and by run() above (which notifies when something changed).
     *
     * @return array<int,int> month numbers that were updated
     */
    public function recalculateYear(string $bc, int $collectorId, int $year, int $fromMonth = 1): array
    {
        if (Collector::where('BC', $bc)->where('id', $collectorId)->value('is_active') === false) {
            return [];
        }

        $freshTotals = collect($this->calculator->monthlyTotals($bc, $collectorId, $year))->keyBy('month');

        $existingRows = CollectorTarget::where('BC', $bc)
            ->where('collector_id', $collectorId)
            ->where('target_year', $year)
            ->where('target_month', '>=', $fromMonth)
            ->get()
            ->keyBy('target_month');

        $changedMonths = [];

        for ($month = $fromMonth; $month <= 12; $month++) {
            $row = $existingRows->get($month);
            if ($row?->updated_by !== null) {
                continue; // manually locked — leave it exactly as the admin set it
            }

            $fresh = round((float) ($freshTotals->get($month)['collection'] ?? 0), 2);
            $existing = round((float) ($row?->collection_target ?? 0), 2);

            if ($row && abs($fresh - $existing) < 0.01) {
                continue;
            }

            $target = $row ?? CollectorTarget::query()->firstOrNew([
                'BC' => $bc,
                'collector_id' => $collectorId,
                'target_year' => $year,
                'target_month' => $month,
            ]);
            $target->collection_target = $fresh;
            $target->updated_by = null; // system-driven change, not a specific admin
            $target->save();

            $changedMonths[] = $month;
        }

        return $changedMonths;
    }

    /**
     * Clears a manual override on one specific month and immediately
     * recalculates just that month, so it rejoins live tracking right away
     * instead of sitting frozen until the next scheduled sweep happens to
     * revisit it (which it wouldn't, since the lock is what's being cleared).
     */
    public function resumeMonth(string $bc, int $collectorId, int $year, int $month): void
    {
        if (Collector::where('BC', $bc)->where('id', $collectorId)->value('is_active') === false) {
            return;
        }

        $fresh = round(
            (float) (collect($this->calculator->monthlyTotals($bc, $collectorId, $year))->firstWhere('month', $month)['collection'] ?? 0),
            2
        );

        $target = CollectorTarget::query()->firstOrNew([
            'BC' => $bc,
            'collector_id' => $collectorId,
            'target_year' => $year,
            'target_month' => $month,
        ]);
        $target->collection_target = $fresh;
        $target->updated_by = null;
        $target->save();
    }
}
