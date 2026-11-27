<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Frozen opening position of a branch on the 1st of each month.
 * Stock, HP and credit balances are stored as current values only in the
 * live tables, so the opening figures must be captured when the month starts.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('monthly_snapshots', function (Blueprint $table) {
            $table->id();
            $table->string('BC', 20);
            $table->date('period');
            $table->decimal('cash_in_hand', 15, 2)->default(0);
            $table->decimal('bank_total', 15, 2)->default(0);
            $table->decimal('cheques_in_hand', 15, 2)->default(0);
            $table->decimal('stock_value', 15, 2)->default(0);
            $table->decimal('hp_due_month', 15, 2)->default(0);
            $table->decimal('hp_overdue_carried', 15, 2)->default(0);
            $table->decimal('credit_outstanding', 15, 2)->default(0);
            $table->decimal('last_month_expenses', 15, 2)->default(0);
            $table->decimal('last_month_supplier_cheques', 15, 2)->default(0);
            $table->json('payload')->nullable();
            $table->timestamp('generated_at')->nullable();
            $table->foreignId('generated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->unique(['BC', 'period'], 'uq_monthly_snapshot_bc_period');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('monthly_snapshots');
    }
};
