<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Per-agreement collector "exception" assignment — hands a single HP
 * agreement to a specific collector regardless of their route/area coverage.
 * Independent of, and layered on top of, the route/area-based
 * collector_assignments system: null here means "resolve via route as usual."
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->foreignId('collector_id')->nullable()->after('status')->constrained('collectors')->nullOnDelete();
            $table->index(['BC', 'collector_id']);
        });
    }

    public function down(): void
    {
        Schema::table('t_hire_purchase_sums', function (Blueprint $table) {
            $table->dropConstrainedForeignId('collector_id');
        });
    }
};
