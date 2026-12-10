<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Resale tracking for seized goods: the agreement's figures frozen at collection, how many
 * units of each seized line were sold again (and on which invoices), and the link from a
 * sale / HP line back to the seized unit it sold.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_hp_seizures', function (Blueprint $table) {
            $table->json('agreement_snapshot')->nullable()->after('written_off_amount');
        });

        Schema::table('t_hp_seizure_details', function (Blueprint $table) {
            $table->integer('sold_qty')->default(0)->after('qty');
            $table->json('sold_invoices')->nullable()->after('sold_qty');
        });

        Schema::table('t_invoice_deils', function (Blueprint $table) {
            $table->unsignedBigInteger('seizure_detail_id')->nullable()->index();
        });

        Schema::table('t_hire_purchase_details', function (Blueprint $table) {
            $table->unsignedBigInteger('seizure_detail_id')->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_details', function (Blueprint $table) {
            $table->dropIndex(['seizure_detail_id']);
            $table->dropColumn('seizure_detail_id');
        });
        Schema::table('t_invoice_deils', function (Blueprint $table) {
            $table->dropIndex(['seizure_detail_id']);
            $table->dropColumn('seizure_detail_id');
        });
        Schema::table('t_hp_seizure_details', function (Blueprint $table) {
            $table->dropColumn(['sold_qty', 'sold_invoices']);
        });
        Schema::table('t_hp_seizures', function (Blueprint $table) {
            $table->dropColumn('agreement_snapshot');
        });
    }
};
