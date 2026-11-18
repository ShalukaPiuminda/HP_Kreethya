<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Branch targets set by the Super Admin. target_month 0 is the yearly
        // target; 1-12 are the monthly targets (0 instead of NULL so the unique
        // index holds on MySQL).
        Schema::create('sales_targets', function (Blueprint $table) {
            $table->id();
            $table->string('BC', 20);
            $table->unsignedSmallInteger('target_year');
            $table->unsignedTinyInteger('target_month')->default(0);
            $table->decimal('sales_target', 15, 2)->default(0);
            $table->decimal('hp_target', 15, 2)->default(0);
            $table->decimal('collection_target', 15, 2)->default(0);
            $table->unsignedBigInteger('created_by')->nullable();
            $table->unsignedBigInteger('updated_by')->nullable();
            $table->timestamps();
            $table->unique(['BC', 'target_year', 'target_month'], 'idx_sales_targets_bc_period');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('sales_targets');
    }
};
