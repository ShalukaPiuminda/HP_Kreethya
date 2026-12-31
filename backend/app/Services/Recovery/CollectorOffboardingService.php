<?php

namespace App\Services\Recovery;

use App\Models\Collector;
use App\Models\CollectorTarget;
use App\Models\THirePurchaseSum;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Hands a departing collector's still-open exception-assigned agreements
 * and collection target over to a replacement collector in one action, then
 * marks the original inactive. Route/area coverage is deliberately NOT
 * touched here — that still goes through the existing per-assignment
 * "Replace" action on the Assigned Areas & Routes page
 * (RecoveryAssignmentController::replace()), since it's already
 * conflict-checked and keeps its own replacement audit trail
 * (replaces_assignment_id); duplicating that logic here could silently skip
 * a handover the admin never finds out about.
 */
class CollectorOffboardingService
{
    /** Agreements in these statuses are no longer actively collected, so they aren't handed over. */
    private const CLOSED_AGREEMENT_STATUSES = ['completed', 'returned'];

    public function __construct(
        private readonly CollectorTargetRecalculationService $recalculation,
    ) {
    }

    /** @return array{exception_agreements_transferred:int} */
    public function offboard(Collector $old, Collector $replacement, ?string $reason, User $admin): array
    {
        $bc = $old->BC;
        $exceptionAgreementsTransferred = 0;

        DB::transaction(function () use ($old, $replacement, $bc, $reason, &$exceptionAgreementsTransferred) {
            $exceptionAgreementsTransferred = THirePurchaseSum::where('BC', $bc)
                ->where('collector_id', $old->id)
                ->whereNotIn('status', self::CLOSED_AGREEMENT_STATUSES)
                ->update(['collector_id' => $replacement->id]);

            $this->unlockCurrentYearTargets($old);

            $old->update([
                'is_active' => false,
                'left_at' => now(),
                'left_reason' => $reason,
                'replaced_by_collector_id' => $replacement->id,
            ]);

            $old->user?->tokens()->delete();
        });

        $year = today()->year;
        $this->recalculation->recalculateYear($bc, $old->id, $year);
        $this->recalculation->recalculateYear($bc, $replacement->id, $year);

        return [
            'exception_agreements_transferred' => $exceptionAgreementsTransferred,
        ];
    }

    /** A manually-locked month won't be touched by recalculateYear() below — unlock each one first so it doesn't sit frozen on an inactive collector forever. */
    private function unlockCurrentYearTargets(Collector $old): void
    {
        $lockedMonths = CollectorTarget::where('BC', $old->BC)
            ->where('collector_id', $old->id)
            ->where('target_year', today()->year)
            ->whereNotNull('updated_by')
            ->pluck('target_month');

        foreach ($lockedMonths as $month) {
            $this->recalculation->resumeMonth($old->BC, $old->id, today()->year, $month);
        }
    }
}
