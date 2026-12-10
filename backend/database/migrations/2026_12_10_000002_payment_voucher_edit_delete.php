<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Payment vouchers can be edited and deleted.
 *  - drafts / cancelled drafts never touched the ledger: edited in place, deleted outright;
 *  - posted vouchers: an edit reverses the current GL posting and re-posts under "{no}-E{n}";
 *    a delete reverses it and keeps the row as "void" for the audit trail.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_payment_vouchers', function (Blueprint $table) {
            $table->unsignedInteger('edit_count')->default(0);
            $table->text('void_reason')->nullable();
            $table->string('voided_by', 50)->nullable();
            $table->dateTime('voided_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('t_payment_vouchers', function (Blueprint $table) {
            $table->dropColumn(['edit_count', 'void_reason', 'voided_by', 'voided_at']);
        });
    }
};
