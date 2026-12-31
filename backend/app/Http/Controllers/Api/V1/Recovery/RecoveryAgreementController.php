<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Http\Controllers\Api\V1\Recovery\Concerns\ResolvesCollectorAssignments;
use App\Models\RecoveryPaymentSubmission;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use App\Services\HPService;
use Illuminate\Http\Request;

/**
 * Read-only recovery view of an agreement's schedule. All figures and penalty
 * math are delegated to HPService — this controller only shapes the response
 * for the mobile app, the same way HPController::installmentStatement() does.
 */
class RecoveryAgreementController extends BaseController
{
    use ResolvesCollectorAssignments;

    private const UNPAID_STATUSES = ['pending', 'partial'];

    public function __construct(private readonly HPService $hpService)
    {
    }

    public function statement(Request $request, int $id)
    {
        $today = today();
        $agreement = THirePurchaseSum::query()
            ->whereKey($id)
            ->where('BC', $request->user()->BC)
            ->with([
                'schema:id,SchemaType,PanaltyCharage,GracePeriodDays,NoOfInstallment',
                'customer:id,Code,name,phone,address,latitude,longitude,location_note',
                'details:id,invoice_no,item_description',
                'instalments' => fn ($query) => $query->orderBy('instalment_no'),
                'instalments.payments.submission.visit',
            ])
            ->firstOrFail();

        $this->authorizedAgreement($agreement->id, $request->user());

        $agreement->setAttribute('item', $agreement->details->pluck('item_description')->filter()->implode(', '));

        $agreement->instalments->each(function (TInstalment $row) use ($agreement, $today) {
            $isOverdue = in_array($row->status, self::UNPAID_STATUSES, true) && $row->instalment_date->lt($today);
            $row->setAttribute('days_overdue', $isOverdue ? (int) $row->instalment_date->diffInDays($today) : 0);
            $row->setAttribute('estimated_penalty', $isOverdue
                ? $this->hpService->calculatePenalty(
                    (float) $row->balance_amount,
                    $row->instalment_date->format('Y-m-d'),
                    (float) $agreement->schema->PanaltyCharage,
                    (int) $agreement->schema->GracePeriodDays,
                    $today->toDateString()
                )['penalty_amount']
                : 0.0);
            $row->setAttribute('display_status', match (true) {
                in_array($row->status, ['paid', 'converted'], true) => 'paid',
                $row->status === 'partial' => 'partial',
                $isOverdue => 'overdue',
                $row->instalment_date->isSameDay($today) => 'due_today',
                default => 'upcoming',
            });
        });

        $schedule = $agreement->instalments;
        $open = $schedule->whereIn('status', self::UNPAID_STATUSES);
        $overdue = $open->filter(fn (TInstalment $row) => $row->instalment_date->lt($today));
        $dueToday = $open->filter(fn (TInstalment $row) => $row->instalment_date->isSameDay($today));
        $next = $open->sortBy(fn (TInstalment $row) => $row->instalment_date->format('Y-m-d').sprintf('%05d', $row->instalment_no))->first();
        $arrears = round((float) $overdue->sum('balance_amount'), 2);
        $dueTodayAmount = round((float) $dueToday->sum('balance_amount'), 2);
        $penalty = round((float) $schedule->sum('estimated_penalty'), 2);

        $pending = RecoveryPaymentSubmission::where('hp_agreement_id', $agreement->id)
            ->where('status', 'pending')
            ->latest('submitted_at')
            ->first();

        $totals = [
            'instalment_count' => $schedule->count(),
            'paid_count' => $schedule->where('status', 'paid')->count(),
            'outstanding' => round((float) $open->sum('balance_amount'), 2),
            'arrears_amount' => $arrears,
            'arrears_count' => $overdue->count(),
            'due_today_amount' => $dueTodayAmount,
            'estimated_penalty' => $penalty,
            'payable_now' => round($arrears + $dueTodayAmount + $penalty, 2),
            'next_instalment_id' => $next?->id,
            'next_due_date' => $next?->instalment_date->format('Y-m-d'),
            'next_due_amount' => $next ? round((float) $next->balance_amount, 2) : 0.0,
            // HPService::payInstallment() accepts any amount up to the outstanding
            // balance today — there is no per-schema "partial allowed" toggle.
            'allow_partial' => true,
            'pending_submission' => $pending ? [
                'reference' => $pending->reference_number,
                'amount' => round((float) $pending->amount, 2),
                'submitted_at' => $pending->submitted_at?->toIso8601String(),
            ] : null,
        ];

        return $this->successResponse(compact('agreement', 'totals'));
    }
}
