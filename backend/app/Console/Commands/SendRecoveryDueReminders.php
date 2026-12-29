<?php

namespace App\Console\Commands;

use App\Services\Recovery\DueReminderService;
use Illuminate\Console\Command;

/**
 * Pushes one batched "collections due soon" notification per salesman who has
 * customers with an installment due in `recovery.due_reminder_days_before`
 * days. Scheduled daily (see routes/console.php); this command also exists
 * for manual testing/backfill.
 */
class SendRecoveryDueReminders extends Command
{
    protected $signature = 'recovery:due-reminders';
    protected $description = 'Notify salesmen of customers with an installment due soon.';

    public function __construct(private readonly DueReminderService $reminders)
    {
        parent::__construct();
    }

    public function handle(): int
    {
        $counts = $this->reminders->runDaily();

        if (empty($counts)) {
            $this->line('No due-soon collections to notify anyone about.');
            return self::SUCCESS;
        }

        foreach ($counts as $userId => $customerCount) {
            $this->line("User {$userId}: notified about {$customerCount} customer(s).");
        }

        return self::SUCCESS;
    }
}
