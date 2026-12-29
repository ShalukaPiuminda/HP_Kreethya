<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('items', function (Blueprint $table) {
            $table->boolean('wholesale_enabled')->default(false)->after('max_sales_price');
            $table->decimal('standard_wholesale_price', 15, 2)->nullable()->after('wholesale_enabled');
            $table->integer('retail_min_qty')->nullable()->after('standard_wholesale_price');
            $table->integer('retail_max_qty')->nullable()->after('retail_min_qty');
            $table->decimal('retail_min_price', 15, 2)->nullable()->after('retail_max_qty');
            $table->decimal('retail_max_price', 15, 2)->nullable()->after('retail_min_price');
            $table->integer('wholesale_min_qty')->nullable()->after('retail_max_price');
            $table->integer('wholesale_max_qty')->nullable()->after('wholesale_min_qty');
            $table->decimal('wholesale_min_price', 15, 2)->nullable()->after('wholesale_max_qty');
            $table->decimal('wholesale_max_price', 15, 2)->nullable()->after('wholesale_min_price');
        });

        Schema::table('item_batches', function (Blueprint $table) {
            $table->decimal('wholesale_price', 15, 2)->nullable()->after('sales_price');
        });

        Schema::table('t_invoice_deils', function (Blueprint $table) {
            $table->string('price_type', 10)->default('retail')->after('Unit_price');
        });

        Schema::table('t_hire_purchase_details', function (Blueprint $table) {
            $table->string('price_type', 10)->default('retail')->after('unit_price');
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_details', function (Blueprint $table) {
            $table->dropColumn('price_type');
        });

        Schema::table('t_invoice_deils', function (Blueprint $table) {
            $table->dropColumn('price_type');
        });

        Schema::table('item_batches', function (Blueprint $table) {
            $table->dropColumn('wholesale_price');
        });

        Schema::table('items', function (Blueprint $table) {
            $table->dropColumn([
                'wholesale_enabled', 'standard_wholesale_price',
                'retail_min_qty', 'retail_max_qty', 'retail_min_price', 'retail_max_price',
                'wholesale_min_qty', 'wholesale_max_qty', 'wholesale_min_price', 'wholesale_max_price',
            ]);
        });
    }
};
