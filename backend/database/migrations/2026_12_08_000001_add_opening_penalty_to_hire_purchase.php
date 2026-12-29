<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Penalty still owed from the previous system when an agreement is brought in as an opening HP.
 * It is collected (or waived) before installments; the payment rows record how much of their
 * penalty came from it so a cancelled or returned receipt can put it back.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->decimal('opening_penalty', 15, 2)->default(0)->after('opening_note');
            $table->decimal('opening_penalty_balance', 15, 2)->default(0)->after('opening_penalty');
        });

        Schema::table('t_hp_installment_payments', function (Blueprint $table) {
            $table->decimal('opening_penalty_amount', 15, 2)->default(0)->after('penalty_amount');
            $table->decimal('opening_penalty_waived', 15, 2)->default(0)->after('opening_penalty_amount');
        });
    }

    public function down(): void
    {
        Schema::table('t_hp_installment_payments', function (Blueprint $table) {
            $table->dropColumn(['opening_penalty_amount', 'opening_penalty_waived']);
        });

        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->dropColumn(['opening_penalty', 'opening_penalty_balance']);
        });
    }
};
