<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Optional collection area and route of each customer. */
    public function up(): void
    {
        if (! Schema::hasColumn('customers', 'area_id')) {
            Schema::table('customers', function (Blueprint $table) {
                $table->foreignId('area_id')->nullable()->after('address')
                    ->constrained('m_areas')->restrictOnDelete();
            });
        }

        if (! Schema::hasColumn('customers', 'route_id')) {
            Schema::table('customers', function (Blueprint $table) {
                $table->foreignId('route_id')->nullable()->after('area_id')
                    ->constrained('m_routes')->restrictOnDelete();
            });
        }
    }

    public function down(): void
    {
        foreach (['route_id', 'area_id'] as $column) {
            if (Schema::hasColumn('customers', $column)) {
                Schema::table('customers', function (Blueprint $table) use ($column) {
                    $table->dropConstrainedForeignId($column);
                });
            }
        }
    }
};
