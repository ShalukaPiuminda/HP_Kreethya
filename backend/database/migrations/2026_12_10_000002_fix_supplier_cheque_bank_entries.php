<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Artisan;

/**
 * Data fix for the banking redesign: cleared supplier cheques were stored as deposits, and
 * pending supplier cheques now take money out of the bank on their cheque date.
 * See App\Console\Commands\MigrateChequeBankEntries (can be re-run safely).
 */
return new class extends Migration
{
    public function up(): void
    {
        Artisan::call('banking:migrate-cheques');
    }

    public function down(): void
    {
        // Data fix only; the corrected entry types are kept.
    }
};
