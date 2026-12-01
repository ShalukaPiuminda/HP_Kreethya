<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\MRoute;
use App\Models\BranchDel;
use App\Models\RecoveryPaymentSubmission;
use App\Models\RecoveryVisit;
use Illuminate\Http\Request;

class RecoveryProfileController extends BaseController
{
    public function show(Request $request)
    {
        $user = $request->user()->load(['role', 'salesman']);

        $routes = $user->salesman_id
            ? MRoute::with('area')->where('salesman_id', $user->salesman_id)->where('BC', $user->BC)->get()
            : collect();
        $branch = BranchDel::where('bccode', $user->BC)->first(['name', 'latitude as lat', 'longitude as lng']);
        $now = now();
        $month = [$now->copy()->startOfMonth(), $now];

        return $this->successResponse([
            'id' => $user->id,
            'username' => $user->username,
            'name' => $user->salesman?->name ?? $user->username,
            'employeeId' => $user->salesman_id ? sprintf('EMP-%04d', $user->salesman_id) : null,
            'phone' => $user->salesman?->phone,
            'photoUrl' => $user->salesman?->photo_url ?? $user->photo_url,
            'email' => $user->email,
            'role' => $user->role?->name,
            'branch' => $branch?->name ?? $user->BC,
            'branch_location' => $branch,
            'salesman' => $user->salesman,
            'route' => $routes->first(),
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
