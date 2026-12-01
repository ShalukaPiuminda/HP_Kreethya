<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_purchases_sums', function (Blueprint $table) {
            $table->decimal('returned_amount', 15, 2)->default(0)->after('paid_amount');
        });

        Schema::create('t_purchase_return_sums', function (Blueprint $table) {
            $table->id();
            $table->string('return_no', 50)->unique();
            $table->date('return_date');
            $table->string('grn_no', 50)->index();
            $table->string('supplier_code', 50)->index();
            $table->foreignId('store_id')->nullable()->constrained('stores');
            $table->text('reason')->nullable();
            $table->decimal('total_amount', 15, 2)->default(0);
            $table->decimal('payable_adjustment', 15, 2)->default(0);
            $table->decimal('refund_amount', 15, 2)->default(0);
            $table->string('refund_method', 20)->nullable();
            $table->string('BC', 10)->index();
            $table->string('UID', 50)->nullable();
            $table->timestamps();
        });

        Schema::create('t_purchase_return_details', function (Blueprint $table) {
            $table->id();
            $table->string('return_no', 50);
            $table->foreign('return_no')->references('return_no')->on('t_purchase_return_sums')->cascadeOnDelete();
            $table->foreignId('purchase_detail_id')->constrained('t_purchases_details');
            $table->string('item_code', 50);
            $table->string('batch_no', 50)->nullable();
            $table->foreignId('store_id')->nullable()->constrained('stores');
            $table->integer('qty');
            $table->decimal('unit_cost', 15, 2)->default(0);
            $table->decimal('amount', 15, 2)->default(0);
            $table->json('serial_numbers')->nullable();
            $table->string('BC', 10);
            $table->string('UID', 50)->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('t_purchase_return_details');
        Schema::dropIfExists('t_purchase_return_sums');

        Schema::table('t_purchases_sums', function (Blueprint $table) {
            $table->dropColumn('returned_amount');
        });
    }
};
