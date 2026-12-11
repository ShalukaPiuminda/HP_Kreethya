<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Goods already seized in the old system, brought in at go-live. They are stored as collected
 * seizures (so Seized Items, resale pricing and resale tracking work as usual) but have no
 * agreement in this system: invoice_no holds the opening seizure number and agreement_no the
 * old agreement number.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_hp_seizures', function (Blueprint $table) {
            $table->boolean('is_opening')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('t_hp_seizures', function (Blueprint $table) {
            $table->dropColumn('is_opening');
        });
    }
};
