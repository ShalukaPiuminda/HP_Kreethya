<?php

namespace App\Services\Recovery;

use App\Models\RecoveryPaymentSubmission;
use App\Models\RecoveryVisit;
use App\Models\THirePurchaseSum;
use App\Models\THpInstallmentPayment;
use App\Models\TInstalment;
use App\Models\User;
use App\Services\HPService;
use App\Services\Notifications\RecoveryNotifier;
use App\Services\Sms\SmsService;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Keeps field cash collections separate from the official HP payment records
 * (t_hp_installment_payments) until an admin approves them. Approval is the
 * only path into HPService::payInstallment() — the mobile app never calls it.
 */
class RecoveryPaymentService
{
    private const UNPAID_STATUSES = ['pending', 'partial'];

    public function __construct(
        private readonly HPService $hpService,
        private readonly RecoveryNotifier $notifier,
        private readonly SmsService $sms,
    ) {
    }

    public function submit(THirePurchaseSum $agreement, RecoveryVisit $visit, array $data, User $user): RecoveryPaymentSubmission
    {
        if ($agreement->status !== 'active') {
            throw ValidationException::withMessages([
                'hp_agreement_id' => 'Only active agreements can receive installment payments.',
            ]);
        }

        $pending = RecoveryPaymentSubmission::where('hp_agreement_id', $agreement->id)
            ->where('status', 'pending')
            ->first();
        if ($pending) {
            throw ValidationException::withMessages([
                'hp_agreement_id' => "A collection ({$pending->reference_number}) is already pending approval for this agreement.",
            ]);
        }

        $instalment = TInstalment::query()
            ->where('invoice_no', $agreement->invoice_no)
            ->whereIn('status', self::UNPAID_STATUSES)
            ->orderBy('instalment_date')
            ->orderBy('instalment_no')
            ->first();
        if (! $instalment) {
            throw ValidationException::withMessages([
                'hp_agreement_id' => 'This agreement has no open installments to collect against.',
            ]);
        }

        $amount = round((float) $data['amount'], 2);
        if ($amount <= 0) {
            throw ValidationException::withMessages(['amount' => 'Amount must be greater than zero.']);
        }

        $outstanding = round((float) $agreement->outstanding_amount, 2);
        if ($amount > $outstanding) {
            throw ValidationException::withMessages([
                'amount' => "Amount is more than the outstanding balance of {$outstanding}.",
            ]);
        }

        $submission = RecoveryPaymentSubmission::create([
            'reference_number' => $this->nextReference($user->BC),
            'user_id' => $user->id,
            'customer_id' => $data['customer_id'],
            'hp_agreement_id' => $agreement->id,
            'instalment_id' => $instalment->id,
            'visit_id' => $visit->id,
            'amount' => $amount,
            'payment_method' => 'cash',
            'submitted_at' => now(),
            'status' => 'pending',
            'idempotency_key' => $data['idempotency_key'],
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);

        if (config('recovery.auto_approve_verified_visits') && $visit->visit_status === 'arrived') {
            $submission = $this->approve($submission, $user);
        }

        $this->notifier->collectionSubmitted($submission);

        return $submission;
    }

    public function approve(RecoveryPaymentSubmission $submission, User $admin): RecoveryPaymentSubmission
    {
        return DB::transaction(function () use ($submission, $admin) {
            $locked = RecoveryPaymentSubmission::query()
                ->whereKey($submission->id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($locked->status !== 'pending') {
                throw ValidationException::withMessages([
                    'status' => 'This submission has already been processed.',
                ]);
            }

            $instalment = TInstalment::query()
                ->whereKey($locked->instalment_id)
                ->where('BC', $locked->BC)
                ->firstOrFail();

            // The salesman's submitted instalment may already have moved on by the
            // time admin reviews it; HPService re-validates against live balances.
            $agreement = $this->hpService->payInstallment($instalment->id, [
                'amount' => (float) $locked->amount,
                'payment_method' => 'cash',
                'payment_date' => now()->toDateString(),
                'note' => "Recovery collection {$locked->reference_number}",
            ], $admin);

            $paymentReference = THpInstallmentPayment::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->where('BC', $admin->BC)
                ->latest('id')
                ->value('collection_no');

            $locked->update([
                'status' => 'approved',
                'approved_by' => $admin->id,
                'approved_at' => now(),
                'hp_payment_reference' => $paymentReference,
            ]);

            $this->notifier->payment($locked);
            $this->sms->notifyRecoveryPayment($agreement, (float) $locked->amount, $admin);

            return $locked;
        });
    }

    public function reject(RecoveryPaymentSubmission $submission, string $reason, User $admin): RecoveryPaymentSubmission
    {
        return DB::transaction(function () use ($submission, $reason, $admin) {
            $locked = RecoveryPaymentSubmission::query()
                ->whereKey($submission->id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($locked->status !== 'pending') {
                throw ValidationException::withMessages([
                    'status' => 'This submission has already been processed.',
                ]);
            }

            $locked->update([
                'status' => 'rejected',
                'rejected_by' => $admin->id,
                'rejected_at' => now(),
                'rejection_reason' => $reason,
            ]);

            $this->notifier->payment($locked);
            return $locked;
        });
    }

    private function nextReference(string $bc): string
    {
        $sequence = RecoveryPaymentSubmission::query()
            ->where('BC', $bc)
            ->whereBetween('created_at', [today(), today()->endOfDay()])
            ->count() + 1;

        return 'RCOL-'.$bc.'-'.now()->format('Ymd').'-'.str_pad((string) $sequence, 4, '0', STR_PAD_LEFT);
    }
}
