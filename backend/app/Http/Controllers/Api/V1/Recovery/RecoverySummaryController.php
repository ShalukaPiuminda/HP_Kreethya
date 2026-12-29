<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\Collector;
use App\Models\CollectorTarget;
use App\Models\RecoveryPaymentSubmission;
use App\Models\RecoveryVisit;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Per-collector activity summary for a date range: visits (with a verification
 * breakdown), collections, and target achievement. Admin-facing counterpart
 * to RecoveryDashboardController, which is the same arithmetic scoped to one
 * collector viewing their own app.
 */
class RecoverySummaryController extends BaseController
{
    public function index(Request $request)
    {
        $validated = $request->validate([
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
            'collector_id' => ['nullable', 'integer'],
        ]);

        $bc = $request->user()->BC;
        $from = isset($validated['from']) ? Carbon::parse($validated['from'])->startOfDay() : today()->startOfMonth();
        $to = isset($validated['to']) ? Carbon::parse($validated['to'])->endOfDay() : today()->endOfDay();

        $collectors = Collector::where('BC', $bc)
            ->when($validated['collector_id'] ?? null, fn ($q, $id) => $q->whereKey($id))
            ->orderBy('name')
            ->get();

        $rows = $collectors
            ->map(fn (Collector $collector) => $this->summariseCollector($collector, $bc, $from, $to))
            ->filter()
            ->values();

        return $this->successResponse([
            'from' => $from->toDateString(),
            'to' => $to->toDateString(),
            'rows' => $rows,
        ]);
    }

    private function summariseCollector(Collector $collector, string $bc, Carbon $from, Carbon $to): ?array
    {
        $user = User::where('BC', $bc)->where('collector_id', $collector->id)->first();
        if (! $user) {
            return null;
        }

        $visits = RecoveryVisit::where('user_id', $user->id)
            ->where('BC', $bc)
            ->whereBetween('created_at', [$from, $to])
            ->with(['customer:id,name', 'hpAgreement:id,agreement_no', 'paymentSubmission.hpAgreement:id,agreement_no'])
            ->orderByDesc('created_at')
            ->get();

        // A visit only counts as "collected" if it led to an actually-approved
        // submission — a visit with a still-pending or rejected submission is
        // the same as one with no submission at all: no money has landed yet.
        $visitsDetail = $visits->map(function (RecoveryVisit $visit) {
            $submission = $visit->paymentSubmission;
            $collected = $submission && $submission->status === 'approved';

            // The visit's own hp_agreement_id is optional (a collector can mark
            // arrival without picking one) and is very often blank, but a
            // payment submission always has one — fall back to that so a
            // "visited & collected" row still shows which agreement it was.
            $agreementNo = $visit->hpAgreement?->agreement_no ?? $submission?->hpAgreement?->agreement_no;

            return [
                'visit_id' => $visit->id,
                'customer_name' => $visit->customer?->name,
                'agreement_no' => $agreementNo,
                'visit_status' => $visit->visit_status,
                'visited_at' => $visit->created_at?->toIso8601String(),
                'collected' => $collected,
                'collected_amount' => $collected ? round((float) $submission->amount, 2) : null,
            ];
        })->values();

        $visitsWithCollection = $visitsDetail->where('collected', true)->count();

        $collectionsQuery = RecoveryPaymentSubmission::where('user_id', $user->id)
            ->where('BC', $bc)
            ->whereBetween('submitted_at', [$from, $to]);
        $collectionsCount = (clone $collectionsQuery)->count();
        $approvedAmount = round((float) (clone $collectionsQuery)->where('status', 'approved')->sum('amount'), 2);

        $targetAmount = round(
            CollectorTarget::where('BC', $bc)
                ->where('collector_id', $collector->id)
                ->get()
                ->filter(function (CollectorTarget $row) use ($from, $to) {
                    $periodStart = Carbon::create($row->target_year, $row->target_month, 1)->startOfMonth();
                    $periodEnd = $periodStart->copy()->endOfMonth();
                    return $periodStart->lte($to) && $periodEnd->gte($from);
                })
                ->sum('collection_target'),
            2
        );

        $visitTotal = $visits->count();

        return [
            'collector_id' => $collector->id,
            'name' => $collector->name,
            'visits' => [
                'total' => $visitTotal,
                'arrived' => $visits->where('visit_status', 'arrived')->count(),
                'location_mismatch' => $visits->where('visit_status', 'location_mismatch')->count(),
                'location_unavailable' => $visits->where('visit_status', 'location_unavailable')->count(),
                // Of the visits above, how many actually ended in money collected
                // vs. the salesman went there but came back empty-handed.
                'with_collection' => $visitsWithCollection,
                'without_collection' => $visitTotal - $visitsWithCollection,
            ],
            'visits_detail' => $visitsDetail,
            'collections' => [
                'count' => $collectionsCount,
                'approved_amount' => $approvedAmount,
            ],
            'target_amount' => $targetAmount,
            'achieved_percent' => $targetAmount > 0 ? round($approvedAmount / $targetAmount * 100, 1) : null,
        ];
    }
}
