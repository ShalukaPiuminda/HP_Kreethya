<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('recovery_payment_submissions', function (Blueprint $table) {
            $table->timestamp('cash_received_at')->nullable()->after('hp_payment_reference');
            $table->unsignedBigInteger('cash_received_by')->nullable()->after('cash_received_at');
            $table->unsignedBigInteger('reversed_by')->nullable()->after('cash_received_by');
            $table->timestamp('reversed_at')->nullable()->after('reversed_by');
            $table->string('reversal_reason')->nullable()->after('reversed_at');

            $table->foreign('cash_received_by')->references('id')->on('users')->nullOnDelete();
            $table->foreign('reversed_by')->references('id')->on('users')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('recovery_payment_submissions', function (Blueprint $table) {
            $table->dropForeign(['cash_received_by']);
            $table->dropForeign(['reversed_by']);
            $table->dropColumn(['cash_received_at', 'cash_received_by', 'reversed_by', 'reversed_at', 'reversal_reason']);
        });
    }
};
