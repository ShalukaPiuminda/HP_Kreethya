<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A customer can also be a guarantor. The guarantor row created from the
 * customer form keeps the customer's code here, so the two stay linked.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('m_guarantors', function (Blueprint $table) {
            $table->string('customer_code', 50)->nullable()->unique()->after('Code');
        });
    }

    public function down(): void
    {
        Schema::table('m_guarantors', function (Blueprint $table) {
            $table->dropUnique(['customer_code']);
            $table->dropColumn('customer_code');
        });
    }
};
