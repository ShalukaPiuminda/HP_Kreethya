<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** How many times a sales invoice / HP agreement was edited, and by whom last. */
    public function up(): void
    {
        foreach (['t_invoice_sums', 't_hire_purchase_sums'] as $tableName) {
            if (Schema::hasColumn($tableName, 'edit_count')) {
                continue;
            }

            Schema::table($tableName, function (Blueprint $table) {
                $table->unsignedInteger('edit_count')->default(0);
                $table->timestamp('last_edited_at')->nullable();
                $table->string('last_edited_by', 50)->nullable();
            });
        }
    }

    public function down(): void
    {
        foreach (['t_invoice_sums', 't_hire_purchase_sums'] as $tableName) {
            if (Schema::hasColumn($tableName, 'edit_count')) {
                Schema::table($tableName, function (Blueprint $table) {
                    $table->dropColumn(['edit_count', 'last_edited_at', 'last_edited_by']);
                });
            }
        }
    }
};
