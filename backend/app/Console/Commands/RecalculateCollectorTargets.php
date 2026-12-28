<?php

namespace App\Console\Commands;

use App\Services\Recovery\CollectorTargetRecalculationService;
use Illuminate\Console\Command;

/**
 * Refreshes every tracked collector target from their currently assigned
 * agreements (see CollectorTargetCalculator). Scheduled every 30 minutes
 * (see routes/console.php); this command also exists for manual testing/backfill.
 */
class RecalculateCollectorTargets extends Command
{
    protected $signature = 'recovery:recalculate-targets';
    protected $description = 'Recalculate tracked collector targets from their assigned agreements and notify on change.';

    public function __construct(private readonly CollectorTargetRecalculationService $recalculation)
    {
        parent::__construct();
    }

    public function handle(): int
    {
        $changed = $this->recalculation->run();

        if (empty($changed)) {
            $this->line('No collector targets needed adjustment.');
            return self::SUCCESS;
        }

        foreach ($changed as $period => $monthsChanged) {
            $this->line("{$period}: {$monthsChanged} month(s) adjusted.");
        }

        return self::SUCCESS;
    }
}
