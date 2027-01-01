<?php

namespace App\Services\Recovery;

use App\Models\BankDetail;
use App\Models\Collector;
use App\Models\CollectorDayEndRemittance;
use App\Models\RecoveryPaymentSubmission;
use App\Models\User;
use App\Services\Notifications\RecoveryNotifier;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * One end-of-day declaration per collector — rolls up every one of today's
 * approved-but-unsettled collections into a single "here's how this cash is
 * coming back to the office" record (cash in, or a bank transfer to one of
 * the branch's bank accounts), which the admin then confirms Received/Not
 * received as a whole. Replaces the old per-collection cash_received toggle.
 */
class CollectorDayEndService
{
    public function __construct(private readonly RecoveryNotifier $notifier)
    {
    }

    /** @return array{total: float, count: int} */
    public function todaysUnsettledTotal(Collector $collector, string $bc): array
    {
        $query = RecoveryPaymentSubmission::where('BC', $bc)
            ->whereIn('user_id', User::where('collector_id', $collector->id)->where('BC', $bc)->pluck('id'))
            ->where('status', 'approved')
            ->whereNull('day_end_remittance_id')
            ->whereDate('submitted_at', today());

        return [
            'total' => round((float) $query->sum('amount'), 2),
            'count' => $query->count(),
        ];
    }

    public function submit(Collector $collector, User $user, string $method, ?int $bankId): CollectorDayEndRemittance
    {
        $bc = $collector->BC;
        $today = today();

        $existing = CollectorDayEndRemittance::where('BC', $bc)
            ->where('collector_id', $collector->id)
            ->where('remittance_date', $today->toDateString())
            ->exists();
        if ($existing) {
            throw ValidationException::withMessages([
                'remittance_date' => 'Today has already been ended.',
            ]);
        }

        ['total' => $total] = $this->todaysUnsettledTotal($collector, $bc);
        if ($total <= 0) {
            throw ValidationException::withMessages([
                'total_amount' => 'Nothing to end — no collections recorded today.',
            ]);
        }

        if ($method === 'bank_transfer') {
            if (! $bankId || ! BankDetail::where('BC', $bc)->where('id', $bankId)->exists()) {
                throw ValidationException::withMessages([
                    'bank_id' => 'Pick a valid bank for a bank transfer.',
                ]);
            }
        } else {
            $bankId = null;
        }

        return DB::transaction(function () use ($collector, $user, $method, $bankId, $bc, $today, $total) {
            $submissionIds = RecoveryPaymentSubmission::where('BC', $bc)
                ->whereIn('user_id', User::where('collector_id', $collector->id)->where('BC', $bc)->pluck('id'))
                ->where('status', 'approved')
                ->whereNull('day_end_remittance_id')
                ->whereDate('submitted_at', $today)
                ->pluck('id');

            $remittance = CollectorDayEndRemittance::create([
                'BC' => $bc,
                'collector_id' => $collector->id,
                'user_id' => $user->id,
                'remittance_date' => $today,
                'reference_number' => $this->nextReference($bc),
                'total_amount' => $total,
                'method' => $method,
                'bank_id' => $bankId,
            ]);

            RecoveryPaymentSubmission::whereIn('id', $submissionIds)
                ->update(['day_end_remittance_id' => $remittance->id]);

            $this->notifier->dayEndSubmitted($remittance, $collector->name);

            return $remittance;
        });
    }

    public function markReceived(CollectorDayEndRemittance $remittance, bool $received, User $admin): CollectorDayEndRemittance
    {
        $remittance->update($received
            ? ['received_at' => now(), 'received_by' => $admin->id]
            : ['received_at' => null, 'received_by' => null]);

        return $remittance;
    }

    /** Max-based sequence — a count drifts out of sync the moment any one of today's rows is deleted or its insert is rolled back. */
    private function nextReference(string $bc): string
    {
        $prefix = 'RDAY-'.$bc.'-'.now()->format('Ymd').'-';
        $lastSequence = (int) CollectorDayEndRemittance::query()
            ->where('BC', $bc)
            ->where('reference_number', 'like', $prefix.'%')
            ->selectRaw('MAX(CAST(SUBSTRING(reference_number, ?) AS UNSIGNED)) as max_seq', [strlen($prefix) + 1])
            ->value('max_seq');

        return $prefix.str_pad((string) ($lastSequence + 1), 4, '0', STR_PAD_LEFT);
    }
}
