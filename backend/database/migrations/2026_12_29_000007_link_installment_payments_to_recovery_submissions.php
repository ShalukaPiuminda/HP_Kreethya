<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_hp_installment_payments', function (Blueprint $table) {
            $table->foreignId('recovery_payment_submission_id')->nullable()->after('instalment_id')
                ->constrained('recovery_payment_submissions')->nullOnDelete();
        });

        // Backfill payments already posted by a field collection: the ledger row's
        // collection_no was copied onto the submission as hp_payment_reference at
        // the time, so that's the only thread connecting the two historically.
        // SQLite (tests) has no UPDATE ... JOIN, and its tables are always empty here.
        if (DB::getDriverName() !== 'sqlite') {
            DB::statement(
                'UPDATE t_hp_installment_payments p '
                .'JOIN recovery_payment_submissions s ON s.hp_payment_reference = p.collection_no AND s.BC = p.BC '
                .'SET p.recovery_payment_submission_id = s.id '
                .'WHERE p.recovery_payment_submission_id IS NULL AND p.collection_no IS NOT NULL'
            );
        }
    }

    public function down(): void
    {
        Schema::table('t_hp_installment_payments', function (Blueprint $table) {
            $table->dropConstrainedForeignId('recovery_payment_submission_id');
        });
    }
};
