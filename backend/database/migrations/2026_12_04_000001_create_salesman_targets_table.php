<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Per-salesman monthly collection targets, set from the Field Collections
        // area (not Super-Admin-only, unlike the branch-wide sales_targets table).
        // Drives the mobile app's personal daily-target progress bar when set,
        // falling back to the branch-wide target otherwise.
        Schema::create('salesman_targets', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('salesman_id');
            $table->string('BC', 20);
            $table->unsignedSmallInteger('target_year');
            $table->unsignedTinyInteger('target_month');
            $table->decimal('collection_target', 15, 2)->default(0);
            $table->unsignedBigInteger('created_by')->nullable();
            $table->unsignedBigInteger('updated_by')->nullable();
            $table->timestamps();
            $table->unique(['BC', 'salesman_id', 'target_year', 'target_month'], 'idx_salesman_targets_period');
            $table->foreign('salesman_id')->references('id')->on('m_salesmen')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('salesman_targets');
    }
};
