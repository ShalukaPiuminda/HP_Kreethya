<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\MRoute;
use App\Models\BranchDel;
use App\Models\RecoveryPaymentSubmission;
use App\Models\RecoveryVisit;
use App\Services\Recovery\CollectorAssignmentResolver;
use Illuminate\Http\Request;

class RecoveryProfileController extends BaseController
{
    public function show(Request $request, CollectorAssignmentResolver $resolver)
    {
        $user = $request->user()->load(['role', 'collector']);

        $routeIds = $user->collector_id ? $resolver->effectiveRouteIds($user) : collect();
        $routes = $routeIds->isNotEmpty()
            ? MRoute::with('area')->whereIn('id', $routeIds)->where('BC', $user->BC)->get()
            : collect();
        $branch = BranchDel::where('bccode', $user->BC)->first(['name', 'latitude as lat', 'longitude as lng']);
        $now = now();
        $month = [$now->copy()->startOfMonth(), $now];

        return $this->successResponse([
            'id' => $user->id,
            'username' => $user->username,
            'name' => $user->collector?->name ?? $user->username,
            'employeeId' => $user->collector_id ? sprintf('COL-%04d', $user->collector_id) : null,
            'phone' => $user->collector?->phone,
            'photoUrl' => $user->photo_url,
            'email' => $user->email,
            'role' => $user->role?->name,
            'branch' => $branch?->name ?? $user->BC,
            'branch_location' => $branch,
            'collector' => $user->collector,
            // 'route' is a back-compat alias for the first assignment, kept for one
            // release while the mobile app migrates to reading 'assignments'.
            'route' => $routes->first(),
            'assignments' => $routes->values(),
            'areas' => $routes->pluck('area.name')->filter()->unique()->values(),
            'stats' => [
                'monthApproved' => round((float) RecoveryPaymentSubmission::where('user_id', $user->id)
                    ->where('BC', $user->BC)->where('status', 'approved')->whereNotNull('hp_payment_reference')
                    ->whereBetween('approved_at', $month)->sum('amount'), 2),
                'monthVisits' => RecoveryVisit::where('user_id', $user->id)->where('BC', $user->BC)
                    ->whereBetween('created_at', $month)->count(),
            ],
        ]);
    }
}
