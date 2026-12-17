<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Typed on the HP form; printed on the agreement and the invoice.
        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->string('agreement_note', 500)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_sums', fn (Blueprint $table) => $table->dropColumn('agreement_note'));
    }
};
