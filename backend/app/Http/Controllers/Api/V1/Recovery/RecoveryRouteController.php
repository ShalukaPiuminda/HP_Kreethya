<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\MRoute;
use Illuminate\Http\Request;

class RecoveryRouteController extends BaseController
{
    /** A collector currently has exactly one assigned route; returned as a list for forward compatibility. */
    public function index(Request $request)
    {
        $user = $request->user();

        if (! $user->collector_id) {
            return $this->successResponse([], 'No collector profile linked to this account.');
        }

        $routes = MRoute::with('area')
            ->where('collector_id', $user->collector_id)
            ->where('BC', $user->BC)
            ->get();

        return $this->successResponse($routes);
    }
}
