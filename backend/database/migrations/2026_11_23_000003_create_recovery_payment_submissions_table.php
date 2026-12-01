<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Cash collections submitted by salesmen in the field. These stay fully
 * separate from the official HP payment records (t_hp_installment_payments)
 * until an admin approves one, at which point HPService::payInstallment()
 * is called and hp_payment_reference records the resulting collection_no.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('recovery_payment_submissions', function (Blueprint $table) {
            $table->id();
            $table->string('reference_number', 30)->unique();
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->foreignId('customer_id')->constrained('customers')->restrictOnDelete();
            $table->foreignId('hp_agreement_id')->constrained('t_hire_purchase_sums')->restrictOnDelete();
            $table->foreignId('instalment_id')->constrained('t_instalments')->restrictOnDelete();
            $table->foreignId('visit_id')->nullable()->constrained('recovery_visits')->nullOnDelete();
            $table->decimal('amount', 15, 2);
            $table->string('payment_method', 20)->default('cash');
            $table->timestamp('submitted_at');
            $table->string('status', 20)->default('pending'); // pending | approved | rejected | reversed
            $table->foreignId('approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('approved_at')->nullable();
            $table->foreignId('rejected_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('rejected_at')->nullable();
            $table->string('rejection_reason', 500)->nullable();
            $table->string('hp_payment_reference', 50)->nullable();
            $table->string('idempotency_key', 80)->unique();
            $table->string('BC', 10);
            $table->string('UID', 50);
            $table->timestamps();
            $table->index(['user_id', 'status'], 'idx_recovery_payments_user_status');
            $table->index(['hp_agreement_id'], 'idx_recovery_payments_agreement');
            $table->index(['status', 'submitted_at'], 'idx_recovery_payments_status_date');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('recovery_payment_submissions');
    }
};
