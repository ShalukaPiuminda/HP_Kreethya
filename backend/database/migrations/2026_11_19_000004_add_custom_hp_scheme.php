<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Built-in "Custom" HP scheme: its values are only defaults, and the HP form
 * can change them per agreement. Agreements now keep their own penalty rate
 * and grace days, so later penalty calculations do not depend on the scheme's
 * current values. NULL on older agreements = use the scheme's values.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('m_schemas', function (Blueprint $table) {
            $table->boolean('is_custom')->default(false);
        });

        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->decimal('penalty_rate', 5, 2)->nullable();
            $table->integer('grace_period_days')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_sums', fn (Blueprint $table) => $table->dropColumn(['penalty_rate', 'grace_period_days']));
        Schema::table('m_schemas', fn (Blueprint $table) => $table->dropColumn('is_custom'));
    }
};
