<?php

namespace App\Services\Recovery;

use App\Models\TInstalment;
use App\Models\User;
use App\Services\Notifications\RecoveryNotifier;

/**
 * Push-notification analog of Sms\InstallmentReminderService::sendDueReminders() —
 * same "due in N days, unpaid, active agreement" query, but aimed at the
 * collector responsible for the customer instead of texting the customer.
 * One batched push per collector per day, not one per installment.
 */
class DueReminderService
{
    private const UNPAID_STATUSES = ['pending', 'partial'];

    public function __construct(private readonly RecoveryNotifier $notifier)
    {
    }

    /** @return array<int,int> collector user_id => count of due-soon customers notified */
    public function runDaily(): array
    {
        $days = (int) config('recovery.due_reminder_days_before');
        $dueDate = today()->addDays($days);

        $byCollector = TInstalment::query()
            ->whereIn('status', self::UNPAID_STATUSES)
            ->whereDate('instalment_date', $dueDate)
            ->where('balance_amount', '>', 0)
            ->with('sum.customer.route')
            ->get()
            ->filter(fn (TInstalment $instalment) => $instalment->sum?->status === 'active' && $instalment->sum->customer?->route?->collector_id)
            ->groupBy(fn (TInstalment $instalment) => $instalment->sum->customer->route->collector_id);

        $counts = [];
        foreach ($byCollector as $collectorId => $instalments) {
            $user = User::where('collector_id', $collectorId)->first();
            if (! $user) {
                continue;
            }

            $customerCount = $instalments->pluck('sum.customer_code')->unique()->count();
            $this->notifier->dueSoon($user->id, $customerCount, $days);
            $counts[$user->id] = $customerCount;
        }

        return $counts;
    }
}
