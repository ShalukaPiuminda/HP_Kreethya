<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Date-based collector-to-area/route assignment, replacing the permanent
 * 1:1 m_routes.collector_id link. A collector can hold a standing
 * (end_date null) assignment plus short-term overrides and replacements —
 * see App\Services\Recovery\CollectorAssignmentResolver for how "who covers
 * what today" is actually resolved from these rows.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('collector_assignments', function (Blueprint $table) {
            $table->id();
            $table->string('BC', 20);
            $table->foreignId('collector_id')->constrained('collectors')->cascadeOnDelete();
            $table->enum('scope', ['area', 'route']);
            $table->foreignId('area_id')->constrained('m_areas')->cascadeOnDelete();
            $table->foreignId('route_id')->nullable()->constrained('m_routes')->cascadeOnDelete();
            $table->date('start_date');
            $table->date('end_date')->nullable();
            $table->json('weekdays')->nullable();
            $table->enum('source', ['normal', 'replacement'])->default('normal');
            $table->foreignId('replaces_assignment_id')->nullable()->constrained('collector_assignments')->nullOnDelete();
            $table->string('reason', 255)->nullable();
            $table->text('notes')->nullable();
            $table->enum('status', ['active', 'cancelled'])->default('active');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->unsignedBigInteger('updated_by')->nullable();
            $table->timestamps();

            $table->index(['BC', 'collector_id', 'status']);
            $table->index(['BC', 'area_id', 'status']);
            $table->index(['BC', 'route_id', 'status']);
            $table->index(['start_date', 'end_date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('collector_assignments');
    }
};
