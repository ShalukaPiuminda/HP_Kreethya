<?php

namespace App\Services\Recovery;

use App\Models\Collector;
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
 *
 * The departing collector's own target history is left exactly as it was —
 * CollectorTargetRecalculationService refuses to touch a collector once
 * is_active is false, so their past figures stay as a historical record
 * instead of being recalculated down to zero once nothing is attributed to
 * them anymore.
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

            $old->update([
                'is_active' => false,
                'left_at' => now(),
                'left_reason' => $reason,
                'replaced_by_collector_id' => $replacement->id,
            ]);

            $old->user?->tokens()->delete();
        });

        $this->recalculation->recalculateYear($bc, $replacement->id, today()->year);

        return [
            'exception_agreements_transferred' => $exceptionAgreementsTransferred,
        ];
    }
}
