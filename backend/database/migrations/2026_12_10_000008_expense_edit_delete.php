<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Expenses can be edited and deleted. Expenses are posted on save, so:
 *  - an edit reverses the current GL posting and re-posts under "{no}-E{n}";
 *  - a delete reverses it and keeps the row as "void" for the audit trail.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_expenses', function (Blueprint $table) {
            $table->unsignedInteger('edit_count')->default(0);
            $table->text('last_edit_reason')->nullable();
            $table->text('void_reason')->nullable();
            $table->string('voided_by', 50)->nullable();
            $table->dateTime('voided_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('t_expenses', function (Blueprint $table) {
            $table->dropColumn(['edit_count', 'last_edit_reason', 'void_reason', 'voided_by', 'voided_at']);
        });
    }
};
