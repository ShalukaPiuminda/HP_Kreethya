<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\CollectorAssignment;
use App\Models\MRoute;
use App\Services\Recovery\CollectorAssignmentResolver;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

class RecoveryRouteController extends BaseController
{
    /**
     * Every route covered by one of the collector's active assignments on
     * the given date (defaults to today), one row per route — a collector
     * can have more than one now, via an area-level assignment, a second
     * route, or an overlapping replacement. Each row carries the covering
     * assignment's end date so the app can flag one that's about to expire.
     */
    public function index(Request $request, CollectorAssignmentResolver $resolver)
    {
        $validated = $request->validate([
            'date' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $user = $request->user();

        if (! $user->collector_id) {
            return $this->successResponse([], 'No collector profile linked to this account.');
        }

        $date = isset($validated['date']) ? Carbon::parse($validated['date']) : today();
        $assignments = $resolver->effectiveAssignments($user, $date);

        $rows = collect();
        foreach ($assignments as $assignment) {
            $routes = $assignment->scope === 'route'
                ? collect([$assignment->route])->filter()
                : MRoute::where('area_id', $assignment->area_id)->where('BC', $user->BC)->get();

            foreach ($routes as $route) {
                $rows->push([
                    'id' => $route->id,
                    'name' => $route->name,
                    'area' => $assignment->area ? ['id' => $assignment->area->id, 'name' => $assignment->area->name] : null,
                    'assignment_id' => $assignment->id,
                    'assignment_scope' => $assignment->scope,
                    'assignment_source' => $assignment->source,
                    'end_date' => $assignment->end_date?->toDateString(),
                ]);
            }
        }

        // An area-level assignment can expand into a route another, more
        // specific route-level assignment also covers — keep the route-level
        // one (sort route-scoped rows first, then dedupe by route id).
        $routes = $rows
            ->sortBy(fn (array $row) => $row['assignment_scope'] === 'route' ? 0 : 1)
            ->unique('id')
            ->values();

        return $this->successResponse($routes);
    }
}
