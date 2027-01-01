<?php

namespace App\Services\Notifications;

use App\Models\AppNotification;
use App\Models\CollectorAssignment;
use App\Models\CollectorDayEndRemittance;
use App\Models\DeviceToken;
use App\Models\MRoute;
use App\Models\RecoveryPaymentSubmission;
use App\Models\User;
use Illuminate\Support\Facades\DB;

class RecoveryNotifier
{
    public function __construct(private readonly ExpoPushService $push)
    {
    }

    public function payment(RecoveryPaymentSubmission $submission): void
    {
        $reference = $submission->reference_number;
        [$type, $title, $body, $pushBody] = match ($submission->status) {
            'approved' => [
                'payment_approved', 'Payment approved',
                "Collection {$reference} was posted to hire purchase.",
                "Collection {$reference} was approved.",
            ],
            'reversed' => [
                'payment_reversed', 'Collection reversed',
                "Collection {$reference} was reversed. Reason: {$submission->reversal_reason}",
                "Collection {$reference} was reversed.",
            ],
            default => [
                'payment_rejected', 'Payment rejected',
                "Collection {$reference} was rejected. Reason: {$submission->rejection_reason}",
                "Collection {$reference} was rejected.",
            ],
        };

        $this->record($submission->user_id, $title, $body, [
            'type' => $type,
            'collectionId' => $submission->id,
        ], $pushBody, [
            'type' => $type,
            'collectionReference' => $reference,
            'amount' => (float) $submission->amount,
            'customerName' => $submission->customer?->name,
        ]);
    }

    public function customersAssigned(MRoute $route): void
    {
        if (! $route->collector_id) {
            return;
        }

        $users = User::where('collector_id', $route->collector_id)->where('BC', $route->BC)->pluck('id');
        foreach ($users as $id) {
            $this->record($id, 'Customers assigned', 'Review the updated customers on your assigned route.',
                ['type' => 'customers_assigned'], 'Your customer assignments have changed.', ['type' => 'customers_assigned']);
        }
    }

    public function assignmentCreated(CollectorAssignment $assignment): void
    {
        $user = $this->userFor($assignment->collector_id, $assignment->BC);
        if (! $user) {
            return;
        }

        $where = $assignment->scope === 'area' ? $assignment->area?->name : $assignment->route?->name;

        $this->record($user->id, 'New Collection Assignment', "You have been assigned to {$where}.",
            ['type' => 'assignment_created', 'assignmentId' => $assignment->id],
            "You have been assigned to {$where} from {$assignment->start_date->toDateString()}.",
            ['type' => 'assignment_created', 'assignmentId' => $assignment->id]);
    }

    /** Notifies the replacement collector, and the original collector if they're still active elsewhere. */
    public function assignmentReplaced(CollectorAssignment $replacement): void
    {
        $where = $replacement->scope === 'area' ? $replacement->area?->name : $replacement->route?->name;
        $period = $replacement->end_date && ! $replacement->end_date->equalTo($replacement->start_date)
            ? "{$replacement->start_date->toDateString()} to {$replacement->end_date->toDateString()}"
            : $replacement->start_date->toDateString();

        $replacementUser = $this->userFor($replacement->collector_id, $replacement->BC);
        if ($replacementUser) {
            $this->record($replacementUser->id, 'Temporary Route Assignment',
                "You have been assigned to cover {$where} on {$period}.",
                ['type' => 'assignment_replacement', 'assignmentId' => $replacement->id],
                "You have been assigned to cover {$where} on {$period}.",
                ['type' => 'assignment_replacement', 'assignmentId' => $replacement->id]);
        }

        $original = $replacement->replaces;
        $originalUser = $original ? $this->userFor($original->collector_id, $original->BC) : null;
        if ($originalUser) {
            $this->record($originalUser->id, 'Assignment Updated',
                "{$where} is covered by a temporary replacement on {$period}.",
                ['type' => 'assignment_updated', 'assignmentId' => $original->id],
                'Your collection assignment has been updated. Please check your assigned areas.',
                ['type' => 'assignment_updated', 'assignmentId' => $original->id]);
        }
    }

    public function assignmentCancelled(CollectorAssignment $assignment): void
    {
        $user = $this->userFor($assignment->collector_id, $assignment->BC);
        if (! $user) {
            return;
        }

        $where = $assignment->scope === 'area' ? $assignment->area?->name : $assignment->route?->name;

        $this->record($user->id, 'Assignment Cancelled', "Your assignment for {$where} has been cancelled.",
            ['type' => 'assignment_cancelled', 'assignmentId' => $assignment->id],
            "Your assignment for {$where} has been cancelled.",
            ['type' => 'assignment_cancelled', 'assignmentId' => $assignment->id]);
    }

    public function targetUpdated(int $collectorId, string $bc, int $year, float $totalTarget): void
    {
        $user = $this->userFor($collectorId, $bc);
        if (! $user) {
            return;
        }

        $amount = number_format($totalTarget, 2);
        $body = "Your {$year} collection target is now Rs. {$amount} total.";

        $this->record($user->id, 'Target Updated', $body,
            ['type' => 'target_updated', 'year' => $year],
            $body,
            ['type' => 'target_updated', 'year' => $year]);
    }

    /**
     * Fired by the daily auto-recalculation job (CollectorTargetRecalculationService)
     * when a collector's live-calculated target actually changed — goes to every
     * admin user in the branch, web-bell only (no device push): targets are
     * admin-managed from the web app, not something that should buzz a phone.
     */
    public function targetAutoAdjusted(string $bc, int $collectorId, string $collectorName, int $year, int $latestChangedMonth, int $monthsChanged): void
    {
        $userIds = User::where('BC', $bc)->pluck('id');
        if ($userIds->isEmpty()) {
            return;
        }

        $title = 'Target adjusted';
        $body = $monthsChanged === 1
            ? "{$collectorName}'s {$year} target was recalculated from their assigned agreements."
            : "{$collectorName}'s {$year} target was recalculated — {$monthsChanged} months adjusted.";
        $data = [
            'screen' => 'targets',
            'type' => 'target_auto_adjusted',
            'collector_id' => $collectorId,
            'year' => $year,
            'month' => $latestChangedMonth,
        ];

        foreach ($userIds as $userId) {
            AppNotification::create(['user_id' => $userId, 'title' => $title, 'body' => $body, 'data' => $data]);
        }
    }

    private function userFor(int $collectorId, string $bc): ?User
    {
        return User::where('collector_id', $collectorId)->where('BC', $bc)->first();
    }

    public function instruction(User $user, string $title, string $body): void
    {
        $this->record($user->id, $title, $body, ['type' => 'instruction'], 'Open CollectFlow to read the instruction.',
            ['type' => 'instruction'], 'New instruction');
    }

    public function dueSoon(int $userId, int $count, int $days): void
    {
        $title = 'Collections due soon';
        $body = $count === 1
            ? "1 customer has an installment due in {$days} days."
            : "{$count} customers have installments due in {$days} days.";

        $this->record($userId, $title, $body, ['type' => 'installment_due_soon', 'count' => $count, 'days' => $days],
            $body, ['type' => 'installment_due_soon', 'count' => $count, 'days' => $days], $title);
    }

    public function collectionSubmitted(RecoveryPaymentSubmission $submission): void
    {
        $userIds = User::where('BC', $submission->BC)->pluck('id');
        if ($userIds->isEmpty()) {
            return;
        }

        $customerName = $submission->customer?->name ?? 'a customer';
        $amount = number_format((float) $submission->amount, 2);
        $title = 'Collection submitted';
        $body = "{$submission->reference_number} · Rs. {$amount} from {$customerName}"
            .($submission->status === 'approved' ? ' · posted automatically.' : ' · awaiting review.');
        $data = ['screen' => 'collections', 'submissionId' => $submission->id, 'agreementId' => $submission->hp_agreement_id];

        // The notification row is created for every admin-branch user regardless
        // of whether they have a registered push token — the web dashboard has
        // no push at all and relies purely on polling this feed, so gating the
        // row on token presence (like DailySummaryNotifier does) would silently
        // hide it from web-only users. Push is still only attempted for whoever
        // actually has a device registered.
        foreach ($userIds as $userId) {
            AppNotification::create(['user_id' => $userId, 'title' => $title, 'body' => $body, 'data' => $data]);
        }

        $tokens = DeviceToken::whereIn('user_id', $userIds)->where('app', 'admin')->get();
        if ($tokens->isNotEmpty()) {
            $this->push->sendToTokens($tokens, $title, $body, $data);
        }
    }

    public function dayEndSubmitted(CollectorDayEndRemittance $remittance, string $collectorName): void
    {
        $userIds = User::where('BC', $remittance->BC)->pluck('id');
        if ($userIds->isEmpty()) {
            return;
        }

        $amount = number_format((float) $remittance->total_amount, 2);
        $methodLabel = $remittance->method === 'bank_transfer' ? 'bank transfer' : 'cash in';
        $title = 'Day End Collection Submitted';
        $body = "{$collectorName} ended the day · {$remittance->reference_number} · Rs. {$amount} via {$methodLabel}.";
        $data = ['type' => 'day_end_submitted', 'screen' => 'day-end', 'remittanceId' => $remittance->id, 'collectorId' => $remittance->collector_id];

        foreach ($userIds as $userId) {
            AppNotification::create(['user_id' => $userId, 'title' => $title, 'body' => $body, 'data' => $data]);
        }

        $tokens = DeviceToken::whereIn('user_id', $userIds)->where('app', 'admin')->get();
        if ($tokens->isNotEmpty()) {
            $this->push->sendToTokens($tokens, $title, $body, $data);
        }
    }

    private function record(int $userId, string $title, string $body, array $data, string $pushBody, array $pushData, ?string $pushTitle = null): void
    {
        AppNotification::create(['user_id' => $userId, 'title' => $title, 'body' => $body, 'data' => $data]);

        DB::afterCommit(function () use ($userId, $title, $pushTitle, $pushBody, $pushData) {
            $tokens = DeviceToken::where('user_id', $userId)->where('app', 'recovery')->get();
            $this->push->sendToTokens($tokens, $pushTitle ?? $title, $pushBody, $pushData, 'collections');
        });
    }
}
