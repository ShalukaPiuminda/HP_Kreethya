<?php

namespace App\Services\Recovery;

use App\Models\Collector;
use App\Models\CollectorAssignment;
use App\Models\CollectorTarget;
use App\Models\THirePurchaseSum;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Hands everything a departing collector currently owns — route/area
 * assignments, exception-assigned agreements, and their collection target —
 * over to a replacement collector in one action, then marks the original
 * inactive. Route/area handover reuses the exact same mechanism as the
 * existing single-assignment "Replace" action
 * (RecoveryAssignmentController::replace()) rather than a raw collector_id
 * swap, so it stays conflict-checked and keeps the normal replacement audit
 * trail (replaces_assignment_id).
 */
class CollectorOffboardingService
{
    public function __construct(
        private readonly CollectorAssignmentResolver $resolver,
        private readonly CollectorTargetRecalculationService $recalculation,
    ) {
    }

    /** @return array{assignments_transferred:int, assignments_skipped:array<int,string>, exception_agreements_transferred:int} */
    public function offboard(Collector $old, Collector $replacement, ?string $reason, User $admin): array
    {
        $bc = $old->BC;
        $reason ??= 'Collector left the company';

        $assignmentsTransferred = 0;
        $assignmentsSkipped = [];
        $exceptionAgreementsTransferred = 0;

        DB::transaction(function () use (
            $old, $replacement, $bc, $reason, $admin,
            &$assignmentsTransferred, &$assignmentsSkipped, &$exceptionAgreementsTransferred
        ) {
            $activeAssignments = CollectorAssignment::active()
                ->where('BC', $bc)
                ->where('collector_id', $old->id)
                ->get();

            foreach ($activeAssignments as $original) {
                $conflict = $this->resolver->findConflict(
                    $bc,
                    $replacement->id,
                    $original->scope,
                    $original->area_id,
                    $original->route_id,
                    today(),
                    $original->end_date,
                    $original->weekdays,
                    $original->id,
                );

                if ($conflict) {
                    $assignmentsSkipped[] = $original->scope === 'area' ? $original->area?->name : $original->route?->name;
                    continue;
                }

                CollectorAssignment::create([
                    'BC' => $bc,
                    'collector_id' => $replacement->id,
                    'scope' => $original->scope,
                    'area_id' => $original->area_id,
                    'route_id' => $original->route_id,
                    'start_date' => today(),
                    'end_date' => $original->end_date,
                    'weekdays' => $original->weekdays,
                    'source' => 'replacement',
                    'replaces_assignment_id' => $original->id,
                    'reason' => $reason,
                    'notes' => "Transferred from {$old->name}, who left the company.",
                    'status' => 'active',
                    'created_by' => $admin->id,
                ]);
                $assignmentsTransferred++;
            }

            $exceptionAgreementsTransferred = THirePurchaseSum::where('BC', $bc)
                ->where('collector_id', $old->id)
                ->update(['collector_id' => $replacement->id]);

            $this->unlockCurrentYearTargets($old);

            $old->update([
                'is_active' => false,
                'left_at' => now(),
                'replaced_by_collector_id' => $replacement->id,
            ]);

            $old->user?->tokens()->delete();
        });

        $year = today()->year;
        $this->recalculation->recalculateYear($bc, $old->id, $year);
        $this->recalculation->recalculateYear($bc, $replacement->id, $year);

        return [
            'assignments_transferred' => $assignmentsTransferred,
            'assignments_skipped' => array_values(array_filter($assignmentsSkipped)),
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
