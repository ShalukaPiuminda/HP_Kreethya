<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * HP seizures: a seizing order is issued for an agreement in arrears (status "ordered"),
 * then the goods are collected back into stock at a re-entered value ("collected"),
 * or the order is cancelled when the customer settles ("cancelled").
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('t_hp_seizures', function (Blueprint $table) {
            $table->id();
            $table->string('seizure_no', 50)->unique();
            $table->string('invoice_no', 50)->index();
            $table->string('agreement_no', 50)->nullable();
            $table->string('customer_code', 50)->nullable()->index();
            $table->string('customer_name')->nullable();
            $table->date('order_date');
            $table->text('reason')->nullable();
            $table->string('collector_name', 100)->nullable();
            $table->string('status', 20)->default('ordered')->index();
            $table->decimal('outstanding_at_order', 15, 2)->default(0);
            $table->date('collected_date')->nullable();
            $table->foreignId('store_id')->nullable()->constrained('stores');
            $table->decimal('outstanding_at_seizure', 15, 2)->default(0);
            $table->decimal('purchase_value_total', 15, 2)->default(0);
            $table->decimal('resale_value_total', 15, 2)->default(0);
            $table->decimal('written_off_amount', 15, 2)->default(0);
            $table->text('collection_note')->nullable();
            $table->date('cancelled_date')->nullable();
            $table->text('cancel_reason')->nullable();
            $table->unsignedInteger('print_count')->default(0);
            $table->string('BC', 10)->index();
            $table->string('UID', 50)->nullable();
            $table->timestamps();
        });

        Schema::create('t_hp_seizure_details', function (Blueprint $table) {
            $table->id();
            $table->string('seizure_no', 50);
            $table->foreign('seizure_no')->references('seizure_no')->on('t_hp_seizures')->cascadeOnDelete();
            $table->unsignedBigInteger('hp_detail_id')->nullable();
            $table->string('item_code', 50);
            $table->string('item_description')->nullable();
            $table->string('original_batch_no', 50)->nullable();
            $table->string('new_batch_no', 50)->nullable();
            $table->json('serial_numbers')->nullable();
            $table->integer('qty');
            $table->decimal('original_unit_price', 15, 2)->default(0);
            $table->decimal('purchase_value', 15, 2)->default(0);
            $table->decimal('resale_price', 15, 2)->default(0);
            $table->text('condition_note')->nullable();
            $table->string('BC', 10);
            $table->string('UID', 50)->nullable();
        });

        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->string('rescheduled_from_invoice_no', 50)->nullable()->index();
            $table->string('rescheduled_to_invoice_no', 50)->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->dropIndex(['rescheduled_from_invoice_no']);
            $table->dropIndex(['rescheduled_to_invoice_no']);
            $table->dropColumn(['rescheduled_from_invoice_no', 'rescheduled_to_invoice_no']);
        });
        Schema::dropIfExists('t_hp_seizure_details');
        Schema::dropIfExists('t_hp_seizures');
    }
};
