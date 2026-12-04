<?php

namespace App\Http\Controllers\Api\V1\Recovery\Concerns;

use App\Models\Customer;
use App\Models\MRoute;
use App\Models\User;
use Illuminate\Validation\ValidationException;

/**
 * Centralises the ownership check behind every recovery endpoint: a collector
 * may only see customers/agreements on the single route assigned to them.
 */
trait ResolvesCollectorRoute
{
    private function resolveRoute(User $user): MRoute
    {
        if (! $user->collector_id) {
            throw ValidationException::withMessages(['collector_id' => 'No collector profile linked to this account.']);
        }

        $route = MRoute::where('collector_id', $user->collector_id)->where('BC', $user->BC)->first();

        if (! $route) {
            throw ValidationException::withMessages(['route_id' => 'No route is currently assigned to this collector.']);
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
