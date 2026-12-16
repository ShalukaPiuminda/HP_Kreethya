<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Converts the old permanent m_routes.collector_id links into standing
 * (open-ended) collector_assignments rows, so existing route assignments
 * keep working under the new date-based resolver. m_routes.collector_id
 * itself is left in place but no longer read/written by any new code.
 */
return new class extends Migration
{
    public function up(): void
    {
        $routes = DB::table('m_routes')->whereNotNull('collector_id')->get();
        $today = now()->toDateString();

        foreach ($routes as $route) {
            $exists = DB::table('collector_assignments')
                ->where('collector_id', $route->collector_id)
                ->where('route_id', $route->id)
                ->exists();

            if ($exists) {
                continue;
            }

            DB::table('collector_assignments')->insert([
                'BC' => $route->BC,
                'collector_id' => $route->collector_id,
                'scope' => 'route',
                'area_id' => $route->area_id,
                'route_id' => $route->id,
                'start_date' => $today,
                'end_date' => null,
                'source' => 'normal',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        // Backfilled rows are indistinguishable from normal admin-created
        // assignments once created; nothing to safely reverse here.
    }
};
