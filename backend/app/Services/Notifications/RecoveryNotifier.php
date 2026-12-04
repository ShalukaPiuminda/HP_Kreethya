<?php

namespace App\Services\Notifications;

use App\Models\AppNotification;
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
        $approved = $submission->status === 'approved';
        $type = $approved ? 'payment_approved' : 'payment_rejected';
        $title = $approved ? 'Payment approved' : 'Payment rejected';
        $reference = $submission->reference_number;
        $body = $approved
            ? "Collection {$reference} was posted to hire purchase."
            : "Collection {$reference} was rejected. Reason: {$submission->rejection_reason}";

        $this->record($submission->user_id, $title, $body, [
            'type' => $type,
            'collectionId' => $submission->id,
        ], $approved ? "Collection {$reference} was approved." : "Collection {$reference} was rejected.", [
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

    private function record(int $userId, string $title, string $body, array $data, string $pushBody, array $pushData, ?string $pushTitle = null): void
    {
        AppNotification::create(['user_id' => $userId, 'title' => $title, 'body' => $body, 'data' => $data]);

        DB::afterCommit(function () use ($userId, $title, $pushTitle, $pushBody, $pushData) {
            $tokens = DeviceToken::where('user_id', $userId)->where('app', 'recovery')->get();
            $this->push->sendToTokens($tokens, $pushTitle ?? $title, $pushBody, $pushData, 'collections');
        });
    }
}
