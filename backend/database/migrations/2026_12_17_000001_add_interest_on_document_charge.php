<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // ON: interest is charged on the balance after down payment plus the document charge.
        Schema::table('m_schemas', function (Blueprint $table) {
            $table->boolean('InterestOnDocumentCharge')->default(false);
        });
        // The built-in Custom scheme starts with it on (only used while the developer feature is on).
        DB::table('m_schemas')->where('is_custom', true)->update(['InterestOnDocumentCharge' => true]);
        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->boolean('interest_on_document_charge')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_sums', fn (Blueprint $table) => $table->dropColumn('interest_on_document_charge'));
        Schema::table('m_schemas', fn (Blueprint $table) => $table->dropColumn('InterestOnDocumentCharge'));
    }
};
