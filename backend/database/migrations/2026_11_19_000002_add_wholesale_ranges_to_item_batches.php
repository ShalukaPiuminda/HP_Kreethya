<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('item_batches', function (Blueprint $table) {
            $table->integer('retail_min_qty')->nullable()->after('wholesale_price');
            $table->integer('retail_max_qty')->nullable()->after('retail_min_qty');
            $table->decimal('retail_min_price', 15, 2)->nullable()->after('retail_max_qty');
            $table->decimal('retail_max_price', 15, 2)->nullable()->after('retail_min_price');
            $table->integer('wholesale_min_qty')->nullable()->after('retail_max_price');
            $table->integer('wholesale_max_qty')->nullable()->after('wholesale_min_qty');
            $table->decimal('wholesale_min_price', 15, 2)->nullable()->after('wholesale_max_qty');
            $table->decimal('wholesale_max_price', 15, 2)->nullable()->after('wholesale_min_price');
        });

        foreach (DB::table('items')->where('wholesale_enabled', true)->get() as $item) {
            DB::table('item_batches')
                ->where('item_code', $item->item_code)
                ->update([
                    'retail_min_qty' => $item->retail_min_qty,
                    'retail_max_qty' => $item->retail_max_qty,
                    'retail_min_price' => $item->retail_min_price,
                    'retail_max_price' => $item->retail_max_price,
                    'wholesale_min_qty' => $item->wholesale_min_qty,
                    'wholesale_max_qty' => $item->wholesale_max_qty,
                    'wholesale_min_price' => $item->wholesale_min_price,
                    'wholesale_max_price' => $item->wholesale_max_price,
                ]);
        }
    }

    public function down(): void
    {
        Schema::table('item_batches', function (Blueprint $table) {
            $table->dropColumn([
                'retail_min_qty', 'retail_max_qty', 'retail_min_price', 'retail_max_price',
                'wholesale_min_qty', 'wholesale_max_qty', 'wholesale_min_price', 'wholesale_max_price',
            ]);
        });
    }
};
