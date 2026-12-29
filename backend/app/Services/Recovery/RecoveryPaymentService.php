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
 * A field collection posts straight to the official HP payment records
 * (t_hp_installment_payments) the moment it's submitted — there's no manual
 * approval gate. approve()/reject() stay in place only to let any submission
 * still sitting as 'pending' from before this change be processed the old way.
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

    public function submit(THirePurchaseSum $agreement, RecoveryVisit $visit, array $data, User $user, ?int $assignmentId = null): RecoveryPaymentSubmission
    {
        if ($agreement->status !== 'active') {
            throw ValidationException::withMessages([
                'hp_agreement_id' => 'Only active agreements can receive installment payments.',
            ]);
        }

        // A visit recorded too far from the customer's registered location
        // can't be used to collect money — the collector needs to be
        // physically there. 'location_unavailable' (no registered location
        // to check against) is let through, since that's a data gap, not
        // something the collector can fix by moving.
        if ($visit->visit_status === 'location_mismatch') {
            throw ValidationException::withMessages([
                'visit_id' => 'You were too far from the registered location when you arrived. Go back and record your arrival again from the right spot before collecting.',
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

        return DB::transaction(function () use ($agreement, $visit, $data, $user, $assignmentId, $instalment, $amount) {
            $reference = $this->nextReference($user->BC);

            // Posts straight to the HP ledger — same write HPService::payInstallment()
            // does for a manual admin approval, just triggered by the collector's
            // own submission instead of a separate review step.
            $paidAgreement = $this->hpService->payInstallment($instalment->id, [
                'amount' => $amount,
                'payment_method' => 'cash',
                'payment_date' => now()->toDateString(),
                'note' => "Recovery collection {$reference}",
            ], $user);

            $paymentRow = THpInstallmentPayment::query()
                ->where('invoice_no', $paidAgreement->invoice_no)
                ->where('BC', $user->BC)
                ->latest('id')
                ->first();

            $submission = RecoveryPaymentSubmission::create([
                'reference_number' => $reference,
                'user_id' => $user->id,
                'assignment_id' => $assignmentId,
                'customer_id' => $data['customer_id'],
                'hp_agreement_id' => $agreement->id,
                'instalment_id' => $instalment->id,
                'visit_id' => $visit->id,
                'amount' => $amount,
                'payment_method' => 'cash',
                'submitted_at' => now(),
                'status' => 'approved',
                'approved_at' => now(),
                'hp_payment_reference' => $paymentRow?->collection_no,
                'idempotency_key' => $data['idempotency_key'],
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $paymentRow?->update(['recovery_payment_submission_id' => $submission->id]);

            $this->notifier->collectionSubmitted($submission);
            $this->sms->notifyRecoveryPayment($paidAgreement, $amount, $user);

            return $submission;
        });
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

            $paymentRow = THpInstallmentPayment::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->where('BC', $admin->BC)
                ->latest('id')
                ->first();

            $locked->update([
                'status' => 'approved',
                'approved_by' => $admin->id,
                'approved_at' => now(),
                'hp_payment_reference' => $paymentRow?->collection_no,
            ]);

            $paymentRow?->update(['recovery_payment_submission_id' => $locked->id]);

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

    /** Undoes an already-posted collection after the fact — the only way to correct a mistaken or fraudulent submission now that nothing is held for review. */
    public function reverse(RecoveryPaymentSubmission $submission, string $reason, User $admin): RecoveryPaymentSubmission
    {
        return DB::transaction(function () use ($submission, $reason, $admin) {
            $locked = RecoveryPaymentSubmission::query()
                ->whereKey($submission->id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($locked->status !== 'approved') {
                throw ValidationException::withMessages([
                    'status' => 'Only an approved, posted collection can be reversed.',
                ]);
            }

            $this->hpService->reverseInstallmentPayments($locked->hp_payment_reference, $reason, $admin);

            $locked->update([
                'status' => 'reversed',
                'reversed_by' => $admin->id,
                'reversed_at' => now(),
                'reversal_reason' => $reason,
                'cash_received_at' => null,
                'cash_received_by' => null,
            ]);

            $this->notifier->payment($locked);

            return $locked;
        });
    }

    /** Marks (or clears) whether the collector has physically handed this collection's cash to the office — independent of the HP ledger posting, which already happened at submit time. */
    public function markCashReceived(RecoveryPaymentSubmission $submission, bool $received, User $admin): RecoveryPaymentSubmission
    {
        if ($submission->status !== 'approved') {
            throw ValidationException::withMessages([
                'status' => 'Only an approved collection can be marked received.',
            ]);
        }

        $submission->update($received
            ? ['cash_received_at' => now(), 'cash_received_by' => $admin->id]
            : ['cash_received_at' => null, 'cash_received_by' => null]);

        return $submission;
    }

    /**
     * Based on the highest sequence number actually in use today, not a row
     * count — a count drifts out of sync (and collides with an existing
     * reference_number) the moment any one of today's submissions is
     * deleted or its insert is rolled back, since the count drops but the
     * earlier numbers already handed out don't shift back down.
     */
    private function nextReference(string $bc): string
    {
        $prefix = 'RCOL-'.$bc.'-'.now()->format('Ymd').'-';
        $lastSequence = (int) RecoveryPaymentSubmission::query()
            ->where('BC', $bc)
            ->where('reference_number', 'like', $prefix.'%')
            ->selectRaw('MAX(CAST(SUBSTRING(reference_number, ?) AS UNSIGNED)) as max_seq', [strlen($prefix) + 1])
            ->value('max_seq');

        return $prefix.str_pad((string) ($lastSequence + 1), 4, '0', STR_PAD_LEFT);
    }
}
