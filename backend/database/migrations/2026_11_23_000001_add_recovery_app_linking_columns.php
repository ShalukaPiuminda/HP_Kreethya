<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Wires the existing master data together so the HP Recovering mobile app can
 * resolve "which salesman am I" and "which customers are on my route" without
 * any new route/area/salesman tables: users -> m_salesmen -> m_routes -> customers.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->foreignId('salesman_id')->nullable()->after('role_id')->constrained('m_salesmen')->nullOnDelete();
        });

        Schema::table('m_routes', function (Blueprint $table) {
            $table->foreignId('salesman_id')->nullable()->after('area_id')->constrained('m_salesmen')->nullOnDelete();
        });

        Schema::table('customers', function (Blueprint $table) {
            $table->foreignId('route_id')->nullable()->after('location_note')->constrained('m_routes')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('customers', fn (Blueprint $table) => $table->dropConstrainedForeignId('route_id'));
        Schema::table('m_routes', fn (Blueprint $table) => $table->dropConstrainedForeignId('salesman_id'));
        Schema::table('users', fn (Blueprint $table) => $table->dropConstrainedForeignId('salesman_id'));
    }
};
