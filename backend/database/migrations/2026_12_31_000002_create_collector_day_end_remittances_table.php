<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One row per collector per day, declaring how that day's cash collections
 * are being handed back to the office (cash in, or a bank transfer to one
 * of the branch's own bank accounts) — replaces the old per-collection
 * "Received/Un-received" checkbox with a single end-of-day confirmation.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('collector_day_end_remittances', function (Blueprint $table) {
            $table->id();
            $table->string('BC', 10);
            $table->foreignId('collector_id')->constrained('collectors')->restrictOnDelete();
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->date('remittance_date');
            $table->string('reference_number', 30)->unique();
            $table->decimal('total_amount', 15, 2);
            $table->string('method', 20); // cash_in | bank_transfer
            $table->foreignId('bank_id')->nullable()->constrained('bank_details')->restrictOnDelete();
            $table->foreignId('received_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('received_at')->nullable();
            $table->timestamps();

            $table->unique(['BC', 'collector_id', 'remittance_date'], 'uniq_day_end_per_collector_per_day');
        });

        Schema::table('recovery_payment_submissions', function (Blueprint $table) {
            $table->foreignId('day_end_remittance_id')->nullable()
                ->after('cash_received_by')
                ->constrained('collector_day_end_remittances')
                ->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('recovery_payment_submissions', function (Blueprint $table) {
            $table->dropConstrainedForeignId('day_end_remittance_id');
        });

        Schema::dropIfExists('collector_day_end_remittances');
    }
};
