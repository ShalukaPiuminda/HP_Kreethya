<?php

namespace App\Console\Commands;

use App\Models\DeviceToken;
use App\Services\Notifications\DailySummaryNotifier;
use Illuminate\Console\Command;

/**
 * Manually push today's sales/purchases/expenses/stock snapshot to every
 * branch with a registered device. Not scheduled — in normal operation this
 * fires from ReportingController::closeDay when a branch closes its day;
 * this command exists for manual testing/backfill.
 */
class SendDailySummaryNotification extends Command
{
    protected $signature = 'notify:daily-summary';
    protected $description = "Manually send today's sales/purchases/expenses/stock summary push notification to each branch.";

    public function __construct(private readonly DailySummaryNotifier $notifier)
    {
        parent::__construct();
    }

    public function handle(): int
    {
        $today = today()->toDateString();

        $branches = DeviceToken::query()
            ->join('users', 'users.id', '=', 'device_tokens.user_id')
            ->distinct()
            ->pluck('users.BC');

        foreach ($branches as $bc) {
            $this->notifier->notifyBranch($bc, $today);
            $this->line("Branch {$bc}: summary sent.");
        }

        return self::SUCCESS;
    }
}
