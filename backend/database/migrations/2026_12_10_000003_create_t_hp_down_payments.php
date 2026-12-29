<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * HP down payment receipts with the bank account that received card / transfer money,
 * so they appear in the bank books (GL 1002 was debited with no bank account).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('t_hp_down_payments', function (Blueprint $table) {
            $table->id();
            $table->string('receipt_no', 60);
            $table->string('invoice_no', 50);
            $table->date('payment_date');
            $table->decimal('amount', 15, 2);
            $table->string('payment_method', 20);
            $table->unsignedBigInteger('bank_detail_id')->nullable();
            $table->string('status', 20)->default('posted');
            $table->string('BC', 20);
            $table->string('UID', 50)->nullable();
            $table->timestamps();

            $table->index('receipt_no');
            $table->index('invoice_no');
            $table->index(['BC', 'bank_detail_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('t_hp_down_payments');
    }
};
