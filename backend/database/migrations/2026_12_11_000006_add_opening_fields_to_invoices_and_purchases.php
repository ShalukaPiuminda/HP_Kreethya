<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Opening (go-live) receivables and payables are stored as detail-less invoice / purchase
 * headers flagged is_opening, so the existing outstanding, payment and statement code
 * settles them like any other document. They never move stock and are excluded from sales
 * and purchase totals.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['t_invoice_sums', 't_purchases_sums'] as $tableName) {
            Schema::table($tableName, function (Blueprint $table) {
                $table->boolean('is_opening')->default(false);
                $table->string('opening_reference_no', 100)->nullable();
                $table->date('due_date')->nullable();
                $table->text('opening_note')->nullable();
            });
        }
    }

    public function down(): void
    {
        foreach (['t_invoice_sums', 't_purchases_sums'] as $tableName) {
            Schema::table($tableName, function (Blueprint $table) {
                $table->dropColumn(['is_opening', 'opening_reference_no', 'due_date', 'opening_note']);
            });
        }
    }
};
