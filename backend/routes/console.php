<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;
use App\Services\Sms\InstallmentReminderService;
use Database\Seeders\DeveloperUserSeeder;
use App\Models\CustomReport;
use App\Models\Customer;
use App\Services\CustomerSnapshotService;
use App\Services\OpeningImportDraftStore;
use App\Services\ReportDemoDataService;
use App\Services\WarrantyService;
use App\Services\Reports\CustomReportFileStore;

Artisan::command('warranty:backfill {--branch=}', function (WarrantyService $service) {
    $units = $service->backfill($this->option('branch') ? (string) $this->option('branch') : null);

    $this->info("Serial warranties rebuilt from {$units} purchase/sale movement(s).");
})->purpose('Rebuild per-serial warranty records for items that include warranty.');

Artisan::command('customers:sync-snapshots {--apply : Write the changes (default is a dry run)} {--branch= : Only this branch code} {--customer= : Only this customer code}', function (CustomerSnapshotService $service) {
    $apply = (bool) $this->option('apply');

    $customers = Customer::query()
        ->when($this->option('branch'), fn ($query, $branch) => $query->where('BC', $branch))
        ->when($this->option('customer'), fn ($query, $code) => $query->where('Code', $code))
        ->orderBy('BC')
        ->orderBy('Code')
        ->get();

    $this->line($apply
        ? '<fg=yellow>APPLY mode: records will be updated and logged in customer_change_logs.</>'
        : '<fg=cyan>DRY RUN: nothing will be changed. Re-run with --apply to write.</>');

    $rows = [];
    $customersAffected = 0;

    foreach ($customers as $customer) {
        $changes = $service->sync(
            $customer,
            null,
            apply: $apply,
            source: CustomerSnapshotService::SOURCE_SYNC_COMMAND,
            uid: 'artisan',
        );

        if ($changes !== []) {
            $customersAffected++;
        }

        foreach ($changes as $change) {
            foreach ($change['new'] as $column => $value) {
                $rows[] = [$customer->Code, $change['table'], $change['id'], $column, (string) ($change['old'][$column] ?? ''), (string) ($value ?? '')];
            }
        }
    }

    if ($rows === []) {
        $this->info('All copied customer details already match the customer records. Nothing to do.');

        return;
    }

    $this->table(['Customer', 'Table', 'Record id', 'Column', 'Old value', 'New value'], $rows);
    $records = collect($rows)->map(fn ($row) => $row[1].'#'.$row[2])->unique()->count();

    $this->info($apply
        ? "Updated {$records} record(s) for {$customersAffected} customer(s)."
        : "{$records} record(s) for {$customersAffected} customer(s) would be updated. Back up the database, then run with --apply.");
})->purpose('Copy current customer name/NIC/phone/address onto their invoices, HP agreements, payments, etc.');

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('erp:seed-report-demo {--branch=HQ} {--user=} {--fresh}', function (ReportDemoDataService $service) {
    if ($this->option('fresh')) {
        $this->line('Clearing existing demo data first...');
        $service->clear((string) $this->option('branch'));
    }

    $summary = $service->seed(
        (string) $this->option('branch'),
        $this->option('user') ? (string) $this->option('user') : null
    );

    $this->info('Report demo data seeded successfully.');
    $this->table(
        ['Metric', 'Value'],
        collect($summary['verification'] ?? [])
            ->map(fn ($value, $key) => [$key, (string) $value])
            ->values()
            ->all()
    );
})->purpose('Seed reversible sample data for reports, stock movement, sales, purchases, HP, and cash flow.');

Artisan::command('erp:clear-report-demo {--branch=HQ}', function (ReportDemoDataService $service) {
    $summary = $service->clear((string) $this->option('branch'));

    $this->info('Report demo data cleared successfully.');
    $this->table(
        ['Resource', 'Deleted'],
        collect($summary['deleted'] ?? [])
            ->map(fn ($value, $key) => [$key, (string) $value])
            ->values()
            ->all()
    );
})->purpose('Remove report demo data created by erp:seed-report-demo in one shot.');

Artisan::command('reports:export', function (CustomReportFileStore $files) {
    $reports = CustomReport::query()->orderBy('name')->get();
    foreach ($reports as $report) {
        $this->line('  ' . $files->write($report));
    }
    $this->info("Wrote {$reports->count()} report file(s) to " . $files->directory());
})->purpose('Save every Report Builder report as a file in resources/reports (to deploy them with the code).');

Artisan::command('reports:sync', function (CustomReportFileStore $files) {
    $result = $files->sync();
    $this->info("Report files synced: {$result['created']} created, {$result['updated']} updated, {$result['removed']} removed, {$result['exported']} written to files.");
    foreach ($result['skipped'] as $slug => $reason) {
        $this->warn("  Skipped {$slug}.json: {$reason}");
    }
})->purpose('Load resources/reports/*.json into the database now (this also happens automatically when reports are opened).');

Artisan::command('erp:developer-user', function () {
    $this->call('db:seed', ['--class' => DeveloperUserSeeder::class, '--force' => true]);
    $this->info('Developer account is ready (username: developer, password from DEVELOPER_PASSWORD).');
})->purpose('Create or reset the hidden developer account that enables paid features.');

Artisan::command('sms:installment-reminders', function (InstallmentReminderService $reminders) {
    $result = $reminders->runDaily();
    foreach (['arrears' => 'Arrears SMS', 'reminders' => 'Due-date reminders'] as $key => $label) {
        $counts = collect($result[$key] ?? [])->map(fn ($count, $status) => "{$status}: {$count}")->implode(', ');
        $this->line("{$label}: ".($counts ?: 'nothing to send'));
    }
})->purpose('Send arrears and upcoming-installment SMS reminders (SMS feature must be enabled).');

Artisan::command('snapshot:monthly {--bc= : Only this branch code} {--period= : Month as YYYY-MM (default: current month)}', function (\App\Services\MonthlySnapshotService $service) {
    $period = \App\Services\MonthlySnapshotService::periodStart($this->option('period') ?: null);
    $branches = $this->option('bc') ? [(string) $this->option('bc')] : $service->branches();

    foreach ($branches as $bc) {
        $snapshot = $service->snapshot($bc, $period);
        $this->line(sprintf(
            '%s %s  cash %s  bank %s  stock %s  HP due %s  credit %s',
            $bc,
            $period->format('Y-m'),
            number_format($snapshot->cash_in_hand, 2),
            number_format($snapshot->bank_total, 2),
            number_format($snapshot->stock_value, 2),
            number_format($snapshot->hp_due_month, 2),
            number_format($snapshot->credit_outstanding, 2),
        ));
    }

    $this->info('Monthly opening snapshot saved for '.count($branches).' branch(es).');
})->purpose('Freeze the opening cash, bank, stock, collections and expense position for the month.');

Artisan::command('opening-imports:prune {--days=7}', function (OpeningImportDraftStore $drafts) {
    $this->info('Deleted '.$drafts->prune(max(1, (int) $this->option('days'))).' abandoned import draft(s).');
})->purpose('Delete bulk import drafts that were never published (they hold NIC and phone numbers).');

// Opening position is frozen just after midnight on the 1st of every month.
Schedule::command('snapshot:monthly')->monthlyOn(1, '00:05')->withoutOverlapping();

// Needs the OS scheduler to run `php artisan schedule:run` every minute (cron / Windows Task Scheduler).
Schedule::command('sms:installment-reminders')->dailyAt(config('services.notifylk.reminder_time', '09:00'))->withoutOverlapping();
Schedule::command('recovery:due-reminders')->dailyAt(config('recovery.due_reminder_time', '08:00'))->withoutOverlapping();
// Runs every 30 minutes rather than once a day so a collector's target stays
// close to real-time as agreements/payments change throughout the day.
Schedule::command('recovery:recalculate-targets')->everyThirtyMinutes()->withoutOverlapping();
Schedule::command('opening-imports:prune')->dailyAt('02:15')->withoutOverlapping();
Schedule::command('activity-logs:prune')->dailyAt('02:30')->withoutOverlapping();
// Delete API tokens that expired more than a day ago (see sanctum.expiration).
Schedule::command('sanctum:prune-expired --hours=24')->dailyAt('02:45')->withoutOverlapping();

// notify:daily-summary is no longer scheduled — it now fires from
// ReportingController::closeDay when a branch actually closes its business
// day, instead of a fixed clock time. The command still exists for manual
// testing/backfill (`php artisan notify:daily-summary`).
