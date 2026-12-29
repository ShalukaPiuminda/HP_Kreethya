<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Manual journal vouchers (JV). A JV is a header with balanced Dr/Cr lines.
 *  - draft: lines can change freely, nothing in the ledger;
 *  - posted: lines are in t_account_trans as trance_type JOURNAL / trance_no {jv_no}[-E{n}];
 *    an edit reverses the current posting and re-posts, a delete reverses it and keeps the row as void.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('t_journal_entries', function (Blueprint $table) {
            $table->id();
            $table->string('jv_no', 50);
            $table->date('date');
            $table->string('narration', 1000);
            $table->string('reference', 100)->nullable();
            $table->string('status', 20)->default('draft');
            $table->decimal('total', 15, 2)->default(0);
            $table->unsignedInteger('edit_count')->default(0);
            $table->string('posted_by', 50)->nullable();
            $table->dateTime('posted_at')->nullable();
            $table->text('last_edit_reason')->nullable();
            $table->text('void_reason')->nullable();
            $table->string('voided_by', 50)->nullable();
            $table->dateTime('voided_at')->nullable();
            $table->string('BC', 20);
            $table->string('UID', 50)->nullable();
            $table->timestamps();

            $table->unique(['BC', 'jv_no']);
            $table->index(['BC', 'status', 'date']);
        });

        Schema::create('t_journal_entry_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('journal_entry_id')->constrained('t_journal_entries')->cascadeOnDelete();
            $table->unsignedInteger('line_no');
            $table->string('account_code', 20);
            $table->decimal('debit', 15, 2)->default(0);
            $table->decimal('credit', 15, 2)->default(0);
            $table->string('memo', 255)->nullable();

            $table->foreign('account_code')->references('code')->on('m_chartof_accounts');
            $table->index('account_code');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('t_journal_entry_lines');
        Schema::dropIfExists('t_journal_entries');
    }
};
