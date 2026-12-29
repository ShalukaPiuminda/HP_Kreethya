<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Opening cheques in hand (trans_type OPENING_CHEQUE) carry the customer directly, since
 * there is no receipt document behind them. Opening advances are flagged so they are not
 * reported as money received in this system.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_cus_cheques', function (Blueprint $table) {
            $table->string('customer_code', 50)->nullable();
            $table->string('opening_reference_no', 100)->nullable();
        });

        Schema::table('t_advanc_cus_payments', function (Blueprint $table) {
            $table->boolean('is_opening')->default(false);
            $table->string('opening_reference_no', 100)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('t_cus_cheques', function (Blueprint $table) {
            $table->dropColumn(['customer_code', 'opening_reference_no']);
        });

        Schema::table('t_advanc_cus_payments', function (Blueprint $table) {
            $table->dropColumn(['is_opening', 'opening_reference_no']);
        });
    }
};
