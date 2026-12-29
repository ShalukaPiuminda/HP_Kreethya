<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Banking redesign:
 *  - bank entries can be edited (reversed and re-posted) or voided (reversed, record kept),
 *    with a revision trail;
 *  - bank-to-bank transfers (to_bank_detail_id);
 *  - per bank account opening balance;
 *  - bank reconciliation against the bank statement.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_bank_entries', function (Blueprint $table) {
            $table->string('source_type', 30)->default('manual')->after('entry_type');
            $table->string('source_ref', 50)->nullable()->after('source_type');
            $table->unsignedBigInteger('to_bank_detail_id')->nullable()->after('bank_detail_id');
            $table->unsignedInteger('edit_count')->default(0);
            $table->text('void_reason')->nullable();
            $table->string('voided_by', 50)->nullable();
            $table->dateTime('voided_at')->nullable();
            $table->date('cleared_date')->nullable();
            $table->unsignedBigInteger('reconciliation_id')->nullable()->index();
            $table->index(['BC', 'bank_detail_id', 'date'], 'idx_bank_entry_account_date');
            $table->index(['BC', 'to_bank_detail_id', 'date'], 'idx_bank_entry_to_account_date');
        });

        Schema::table('bank_details', function (Blueprint $table) {
            $table->decimal('opening_balance', 15, 2)->default(0);
            $table->date('opening_date')->nullable();
        });

        Schema::create('t_bank_entry_revisions', function (Blueprint $table) {
            $table->id();
            $table->string('invoice_no', 50)->index();
            $table->unsignedInteger('revision_no')->default(0);
            $table->string('action', 20);
            $table->text('reason')->nullable();
            $table->json('snapshot')->nullable();
            $table->string('BC', 10)->index();
            $table->string('UID', 50)->nullable();
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('bank_reconciliations', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('bank_detail_id')->index();
            $table->date('statement_date');
            $table->decimal('statement_balance', 15, 2)->default(0);
            $table->decimal('book_balance', 15, 2)->default(0);
            $table->decimal('difference', 15, 2)->default(0);
            $table->string('status', 20)->default('draft');
            $table->text('notes')->nullable();
            $table->string('finalized_by', 50)->nullable();
            $table->dateTime('finalized_at')->nullable();
            $table->string('BC', 10)->index();
            $table->string('UID', 50)->nullable();
            $table->timestamp('created_at')->nullable();
            $table->timestamp('updated_at')->nullable();
        });

        Schema::create('bank_reconciliation_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('reconciliation_id')->index();
            $table->unsignedBigInteger('bank_detail_id');
            $table->string('source_type', 30);
            $table->string('source_ref', 80);
            $table->decimal('amount', 15, 2)->default(0);
            $table->date('cleared_date')->nullable();
            $table->string('BC', 10);
            $table->timestamp('created_at')->nullable();
            $table->unique(['BC', 'bank_detail_id', 'source_type', 'source_ref'], 'uq_bank_recon_item');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('bank_reconciliation_items');
        Schema::dropIfExists('bank_reconciliations');
        Schema::dropIfExists('t_bank_entry_revisions');
        Schema::table('bank_details', function (Blueprint $table) {
            $table->dropColumn(['opening_balance', 'opening_date']);
        });
        Schema::table('t_bank_entries', function (Blueprint $table) {
            $table->dropIndex('idx_bank_entry_account_date');
            $table->dropIndex('idx_bank_entry_to_account_date');
            $table->dropIndex(['reconciliation_id']);
            $table->dropColumn([
                'source_type', 'source_ref', 'to_bank_detail_id', 'edit_count', 'void_reason',
                'voided_by', 'voided_at', 'cleared_date', 'reconciliation_id',
            ]);
        });
    }
};
