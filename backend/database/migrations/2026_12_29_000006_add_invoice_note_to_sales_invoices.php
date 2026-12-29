<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Typed on the sales invoice form; printed on the invoice.
        Schema::table('t_invoice_sums', function (Blueprint $table) {
            $table->string('invoice_note', 500)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('t_invoice_sums', fn (Blueprint $table) => $table->dropColumn('invoice_note'));
    }
};
