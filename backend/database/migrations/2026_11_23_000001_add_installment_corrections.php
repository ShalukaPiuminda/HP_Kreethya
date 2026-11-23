<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Installment receipt corrections (edit = reverse + re-post, delete = cancel).
 * Rows are never removed; cancelled receipts keep their numbers and audit data.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_hp_installment_payments', function (Blueprint $table) {
            // 'collection' = installment counter, 'agreement' = 1st installment collected at sale.
            $table->string('source', 20)->default('collection')->after('status');
            // Schedule row state before this payment was applied (exact restore on cancel).
            $table->json('instalment_before')->nullable()->after('source');
            $table->timestamp('cancelled_at')->nullable()->after('return_reason');
            $table->string('cancelled_by', 100)->nullable()->after('cancelled_at');
            $table->text('cancel_reason')->nullable()->after('cancelled_by');
            $table->string('replaced_by_receipt', 50)->nullable()->after('cancel_reason');
            $table->string('replaces_receipt', 50)->nullable()->after('replaced_by_receipt');
            $table->boolean('closed_day_override')->default(false)->after('replaces_receipt');
        });

        DB::table('t_hp_installment_payments')
            ->where('note', '1st installment collected at sale.')
            ->update(['source' => 'agreement']);

        Schema::table('t_cus_cheques', function (Blueprint $table) {
            $table->enum('status', ['pending', 'passed', 'returned', 'cancelled'])->default('pending')->change();
        });
    }

    public function down(): void
    {
        DB::table('t_cus_cheques')->where('status', 'cancelled')->update(['status' => 'returned']);

        Schema::table('t_cus_cheques', function (Blueprint $table) {
            $table->enum('status', ['pending', 'passed', 'returned'])->default('pending')->change();
        });

        Schema::table('t_hp_installment_payments', function (Blueprint $table) {
            $table->dropColumn([
                'source', 'instalment_before', 'cancelled_at', 'cancelled_by', 'cancel_reason',
                'replaced_by_receipt', 'replaces_receipt', 'closed_day_override',
            ]);
        });
    }
};
