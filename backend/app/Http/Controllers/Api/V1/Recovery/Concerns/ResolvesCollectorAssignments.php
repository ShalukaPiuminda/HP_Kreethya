<?php

namespace App\Http\Controllers\Api\V1\Recovery\Concerns;

use App\Models\Customer;
use App\Models\THirePurchaseSum;
use App\Models\User;
use App\Services\Recovery\CollectorAssignmentResolver;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

/**
 * Centralises the ownership check behind every recovery endpoint: a collector
 * may only see customers/agreements on routes covered by one of their active
 * assignments today (see CollectorAssignmentResolver — this replaced the old
 * permanent one-route-per-collector link).
 */
trait ResolvesCollectorAssignments
{
    /** @return Collection<int, int> */
    private function resolveRouteIds(User $user): Collection
    {
        if (! $user->collector_id) {
            throw ValidationException::withMessages(['assignment' => 'No collector profile linked to this account.']);
        }

        $routeIds = app(CollectorAssignmentResolver::class)->effectiveRouteIds($user);

        if ($routeIds->isEmpty()) {
            // Same 'assignment' key as the check above, on purpose — the mobile
            // app shows one friendly "waiting for your admin" screen for both,
            // rather than surfacing this as a generic error.
            throw ValidationException::withMessages(['assignment' => 'Your admin hasn\'t assigned you an area or route yet.']);
        }

        return $routeIds;
    }

    /**
     * Same as resolveRouteIds(), but returns an empty collection instead of
     * throwing when there's no collector profile or no assignment today —
     * for screens like the dashboard that should still show the collector's
     * own history (today's/recent submissions, target) even with nothing
     * route-dependent to show alongside it.
     *
     * @return Collection<int, int>
     */
    private function resolveRouteIdsOrEmpty(User $user): Collection
    {
        if (! $user->collector_id) {
            return collect();
        }

        return app(CollectorAssignmentResolver::class)->effectiveRouteIds($user);
    }

    /**
     * A customer is reachable either through the usual route/area coverage,
     * or — independent of that — if they have an active agreement
     * exception-assigned directly to this collector (see authorizedAgreement()).
     * The exception path is checked first so it also works for a collector
     * whose normal route was temporarily taken over by a replacement, or who
     * has no standing route assignment at all.
     */
    private function authorizedCustomer(int $customerId, User $user): Customer
    {
        $customer = Customer::query()
            ->whereKey($customerId)
            ->where('BC', $user->BC)
            ->firstOrFail();

        if ($this->hasExceptionAgreement($customer, $user)) {
            return $customer;
        }

        $routeIds = $this->resolveRouteIds($user);
        abort_unless($routeIds->contains($customer->route_id), 404);

        return $customer;
    }

    private function hasExceptionAgreement(Customer $customer, User $user): bool
    {
        if (! $user->collector_id) {
            return false;
        }

        return THirePurchaseSum::where('BC', $user->BC)
            ->where('customer_code', $customer->Code)
            ->where('status', 'active')
            ->where('collector_id', $user->collector_id)
            ->exists();
    }

    /**
     * The specific assignment covering this customer's route today, for
     * stamping onto a new visit/payment so it stays attributable even if the
     * collector's schedule changes later. Null only if the customer's route
     * has no area_id (shouldn't happen for an already-authorized customer).
     */
    private function resolveAssignmentId(Customer $customer, User $user): ?int
    {
        if (! $customer->route_id) {
            return null;
        }

        return app(CollectorAssignmentResolver::class)
            ->assignmentForRoute($user, $customer->route_id)
            ?->id;
    }

    /**
     * An HP agreement exception-assigned to a specific collector (via
     * t_hire_purchase_sums.collector_id) is only visible/actionable by that
     * collector, regardless of route — it bypasses resolveRouteIds() entirely.
     * Agreements with no override fall back to the usual route-based check.
     */
    private function authorizedAgreement(int $agreementId, User $user): THirePurchaseSum
    {
        $agreement = THirePurchaseSum::where('BC', $user->BC)->findOrFail($agreementId);

        if ($agreement->collector_id !== null) {
            abort_unless($agreement->collector_id === $user->collector_id, 404);

            return $agreement;
        }

        $customer = $agreement->customer()->firstOrFail();
        $this->authorizedCustomer($customer->id, $user);

        return $agreement;
    }
}
