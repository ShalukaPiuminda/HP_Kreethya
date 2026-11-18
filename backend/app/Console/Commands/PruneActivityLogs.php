<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Keeps activity_logs small: deletes rows older than --days in small chunks
 * so the table is never locked for long.
 *
 *   php artisan activity-logs:prune             # keep ACTIVITY_LOG_DAYS (default 365)
 *   php artisan activity-logs:prune --days=180
 */
class PruneActivityLogs extends Command
{
    protected $signature = 'activity-logs:prune {--days= : Keep this many days (default ACTIVITY_LOG_DAYS or 365)}';

    protected $description = 'Delete old activity / audit log rows';

    public function handle(): int
    {
        $days = max(1, (int) ($this->option('days') ?: config('logging.activity_days', 365)));
        $cutoff = now()->subDays($days);
        $total = 0;

        do {
            $ids = DB::table('activity_logs')->where('created_at', '<', $cutoff)->orderBy('id')->limit(5000)->pluck('id');
            if ($ids->isEmpty()) {
                break;
            }
            $total += DB::table('activity_logs')->whereIn('id', $ids)->delete();
        } while ($ids->count() === 5000);

        $this->info("Deleted {$total} activity log row(s) older than {$days} day(s).");

        return self::SUCCESS;
    }
}
