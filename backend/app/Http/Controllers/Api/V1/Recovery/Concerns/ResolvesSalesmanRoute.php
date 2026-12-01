<?php

namespace App\Http\Controllers\Api\V1\Recovery\Concerns;

use App\Models\Customer;
use App\Models\MRoute;
use App\Models\User;
use Illuminate\Validation\ValidationException;

/**
 * Centralises the ownership check behind every recovery endpoint: a salesman
 * may only see customers/agreements on the single route assigned to them.
 */
trait ResolvesSalesmanRoute
{
    private function resolveRoute(User $user): MRoute
    {
        if (! $user->salesman_id) {
            throw ValidationException::withMessages(['salesman_id' => 'No salesman profile linked to this account.']);
        }

        $route = MRoute::where('salesman_id', $user->salesman_id)->where('BC', $user->BC)->first();

        if (! $route) {
            throw ValidationException::withMessages(['route_id' => 'No route is currently assigned to this salesman.']);
        }

        return $route;
    }

    private function authorizedCustomer(int $customerId, User $user): Customer
    {
        $route = $this->resolveRoute($user);

        return Customer::query()
            ->whereKey($customerId)
            ->where('BC', $user->BC)
            ->where('route_id', $route->id)
            ->firstOrFail();
    }
}
