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
        if (! $route->salesman_id) {
            return;
        }

        $users = User::where('salesman_id', $route->salesman_id)->where('BC', $route->BC)->pluck('id');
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

    private function record(int $userId, string $title, string $body, array $data, string $pushBody, array $pushData, ?string $pushTitle = null): void
    {
        AppNotification::create(['user_id' => $userId, 'title' => $title, 'body' => $body, 'data' => $data]);

        DB::afterCommit(function () use ($userId, $title, $pushTitle, $pushBody, $pushData) {
            $tokens = DeviceToken::where('user_id', $userId)->where('app', 'recovery')->get();
            $this->push->sendToTokens($tokens, $pushTitle ?? $title, $pushBody, $pushData, 'collections');
        });
    }
}
