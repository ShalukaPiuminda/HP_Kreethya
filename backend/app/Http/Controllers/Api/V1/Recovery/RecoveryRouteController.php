<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\MRoute;
use App\Services\Recovery\CollectorAssignmentResolver;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

class RecoveryRouteController extends BaseController
{
    /**
     * Every route covered by one of the collector's active assignments on
     * the given date (defaults to today) — a collector can now have more
     * than one, via an area-level assignment or an overlapping replacement.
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
        $routeIds = $resolver->effectiveRouteIds($user, $date);

        $routes = MRoute::with('area')
            ->whereIn('id', $routeIds)
            ->where('BC', $user->BC)
            ->get();

        return $this->successResponse($routes);
    }
}
