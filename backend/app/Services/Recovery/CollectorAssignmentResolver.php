<?php

namespace App\Services\Recovery;

use App\Models\CollectorAssignment;
use App\Models\MRoute;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * Resolves "who covers what, on a given date" from collector_assignments —
 * the date-based replacement for the old permanent m_routes.collector_id
 * link. Every recovery controller that used to read a single static route
 * now asks this service for the set of route ids effective today instead.
 */
class CollectorAssignmentResolver
{
    /**
     * Every assignment row (normal or replacement) that is in effect for
     * this collector on this date, with superseded `normal` rows excluded.
     *
     * @return Collection<int, CollectorAssignment>
     */
    public function effectiveAssignments(User $user, ?Carbon $date = null): Collection
    {
        if (! $user->collector_id) {
            return collect();
        }

        return $this->effectiveAssignmentsForCollector($user->collector_id, $user->BC, $date);
    }

    /**
     * Same as effectiveAssignments(), keyed directly off a collector id and
     * branch instead of a logged-in User — needed anywhere that reasons about
     * a Collector record which may have no linked login account at all (e.g.
     * target calculation).
     *
     * @return Collection<int, CollectorAssignment>
     */
    public function effectiveAssignmentsForCollector(int $collectorId, string $bc, ?Carbon $date = null): Collection
    {
        $date ??= today();

        $candidates = CollectorAssignment::active()
            ->where('BC', $bc)
            ->where('collector_id', $collectorId)
            ->whereDate('start_date', '<=', $date)
            ->where(fn ($q) => $q->whereNull('end_date')->orWhereDate('end_date', '>=', $date))
            ->with(['area', 'route'])
            ->get()
            ->filter(fn (CollectorAssignment $assignment) => $assignment->coversDate($date));

        $normalIds = $candidates->where('source', 'normal')->pluck('id');
        if ($normalIds->isEmpty()) {
            return $candidates->values();
        }

        // Replacements live on the *replacing* collector's own rows, so a
        // normal assignment can be superseded by a row this query never
        // fetched — look up any active replacement targeting these ids,
        // branch-wide, regardless of which collector it belongs to.
        $supersededIds = CollectorAssignment::active()
            ->where('BC', $bc)
            ->where('source', 'replacement')
            ->whereIn('replaces_assignment_id', $normalIds)
            ->whereDate('start_date', '<=', $date)
            ->where(fn ($q) => $q->whereNull('end_date')->orWhereDate('end_date', '>=', $date))
            ->get()
            ->filter(fn (CollectorAssignment $replacement) => $replacement->coversDate($date))
            ->pluck('replaces_assignment_id')
            ->all();

        return $candidates
            ->reject(fn (CollectorAssignment $assignment) => $assignment->source === 'normal' && in_array($assignment->id, $supersededIds, true))
            ->values();
    }

    /**
     * The merged, deduped set of route ids this collector can act on for
     * this date — area-scoped assignments expand to every route in that area.
     *
     * @return Collection<int, int>
     */
    public function effectiveRouteIds(User $user, ?Carbon $date = null): Collection
    {
        if (! $user->collector_id) {
            return collect();
        }

        return $this->effectiveRouteIdsForCollector($user->collector_id, $user->BC, $date);
    }

    /**
     * Same as effectiveRouteIds(), keyed directly off a collector id and
     * branch instead of a logged-in User.
     *
     * @return Collection<int, int>
     */
    public function effectiveRouteIdsForCollector(int $collectorId, string $bc, ?Carbon $date = null): Collection
    {
        $assignments = $this->effectiveAssignmentsForCollector($collectorId, $bc, $date);

        $routeIds = $assignments->where('scope', 'route')->pluck('route_id');

        $areaIds = $assignments->where('scope', 'area')->pluck('area_id');
        if ($areaIds->isNotEmpty()) {
            $routeIds = $routeIds->merge(
                MRoute::whereIn('area_id', $areaIds)->where('BC', $bc)->pluck('id')
            );
        }

        return $routeIds->unique()->values();
    }

    /**
     * Every route this collector has ever had an assignment row for — any
     * status period, normal or replacement, past/current/future — regardless
     * of whether it's superseded or in effect right now. Used to bound the
     * search for installments that might belong to this collector under
     * per-due-date resolution (target calculation), without scanning every
     * route in the branch.
     *
     * @return Collection<int, int>
     */
    public function candidateRouteIdsForCollector(int $collectorId, string $bc): Collection
    {
        $assignments = CollectorAssignment::active()
            ->where('BC', $bc)
            ->where('collector_id', $collectorId)
            ->get(['scope', 'area_id', 'route_id']);

        $routeIds = $assignments->where('scope', 'route')->pluck('route_id');

        $areaIds = $assignments->where('scope', 'area')->pluck('area_id');
        if ($areaIds->isNotEmpty()) {
            $routeIds = $routeIds->merge(
                MRoute::whereIn('area_id', $areaIds)->where('BC', $bc)->pluck('id')
            );
        }

        return $routeIds->unique()->values();
    }

    /**
     * The earliest-starting active normal assignment (route- or area-scoped)
     * ever recorded for this route, branch-wide — i.e. whoever has "always"
     * had it as far as this system's records go. Used by target calculation
     * to attribute installments due before any assignment history exists for
     * a route (e.g. the collector-assignment system itself is newer than the
     * agreement) to that earliest-known owner, rather than leaving them
     * uncredited to anyone.
     */
    public function earliestNormalAssignmentForRoute(int $routeId, string $bc): ?CollectorAssignment
    {
        $route = MRoute::find($routeId);
        if (! $route) {
            return null;
        }

        return CollectorAssignment::where('BC', $bc)
            ->where('source', 'normal')
            ->where('status', 'active')
            ->where(fn ($q) => $q
                ->where(fn ($r) => $r->where('scope', 'route')->where('route_id', $routeId))
                ->orWhere(fn ($r) => $r->where('scope', 'area')->where('area_id', $route->area_id)))
            ->orderBy('start_date')
            ->first();
    }

    /**
     * The single most specific assignment covering a particular route today
     * — used to stamp assignment_id on a new visit/payment. A route-scoped
     * assignment for the exact route beats an area-scoped one.
     */
    public function assignmentForRoute(User $user, int $routeId, ?Carbon $date = null): ?CollectorAssignment
    {
        $assignments = $this->effectiveAssignments($user, $date);

        $route = $assignments->first(fn (CollectorAssignment $a) => $a->scope === 'route' && $a->route_id === $routeId);
        if ($route) {
            return $route;
        }

        $routeArea = MRoute::find($routeId)?->area_id;

        return $assignments->first(fn (CollectorAssignment $a) => $a->scope === 'area' && $a->area_id === $routeArea);
    }

    /**
     * Finds an existing active, non-replacement-superseded assignment that
     * would conflict with the given scope/area/route/date-range/weekdays for
     * a *different* collector. Used both to hard-block on save and to power
     * a live "you already assigned this" check while the form is filled in.
     */
    public function findConflict(
        string $bc,
        int $collectorId,
        string $scope,
        int $areaId,
        ?int $routeId,
        Carbon $startDate,
        ?Carbon $endDate,
        ?array $weekdays,
        ?int $excludingAssignmentId = null,
    ): ?CollectorAssignment {
        $query = CollectorAssignment::active()
            ->where('BC', $bc)
            ->where('collector_id', '!=', $collectorId)
            ->where('source', 'normal')
            ->whereDate('start_date', '<=', $endDate ?? '9999-12-31')
            ->where(fn ($q) => $q->whereNull('end_date')->orWhereDate('end_date', '>=', $startDate));

        if ($scope === 'route') {
            // A route-level request conflicts with any existing assignment
            // (route or area) that covers this same route.
            $query->where(fn ($q) => $q
                ->where(fn ($r) => $r->where('scope', 'route')->where('route_id', $routeId))
                ->orWhere(fn ($r) => $r->where('scope', 'area')->where('area_id', $areaId)));
        } else {
            // An area-level request conflicts with any existing assignment
            // inside that area (the whole area or any one of its routes).
            $query->where('area_id', $areaId);
        }

        if ($excludingAssignmentId) {
            $query->whereKeyNot($excludingAssignmentId);
        }

        $candidates = $query->with(['collector', 'area', 'route'])->get();

        foreach ($candidates as $candidate) {
            if (! $this->rangesOverlapOnSomeDay($candidate, $startDate, $endDate, $weekdays)) {
                continue;
            }

            // The docblock above promises "non-replacement-superseded" — a root
            // `normal` row left permanently active by design (see replace()'s own
            // comment) isn't actually who holds the route today if it's since been
            // replaced. Resolve the chain to whoever currently does before judging
            // this a real double-booking.
            $holder = $this->currentChainHolder($candidate, $bc, $startDate);

            if ($excludingAssignmentId && $holder->id === $excludingAssignmentId) {
                // We're replacing whoever currently holds this route via the chain
                // rooted at $candidate — continuing that lineage, not double-booking it.
                continue;
            }

            if ((int) $holder->collector_id === $collectorId) {
                // The chain already resolves to the collector being assigned.
                continue;
            }

            return $holder;
        }

        return null;
    }

    /**
     * Walks a `normal` row's replacement chain forward to whoever actually
     * holds it as of $asOf — a `normal` row itself is never updated when it's
     * replaced (see replace()), so its own collector_id can be stale.
     */
    private function currentChainHolder(CollectorAssignment $root, string $bc, Carbon $asOf): CollectorAssignment
    {
        $current = $root;

        while (true) {
            $next = CollectorAssignment::where('BC', $bc)
                ->where('source', 'replacement')
                ->where('replaces_assignment_id', $current->id)
                ->where('status', 'active')
                ->whereDate('start_date', '<=', $asOf)
                ->where(fn ($q) => $q->whereNull('end_date')->orWhereDate('end_date', '>=', $asOf))
                ->with('collector')
                ->first();

            if (! $next) {
                return $current;
            }

            $current = $next;
        }
    }

    private function rangesOverlapOnSomeDay(CollectorAssignment $existing, Carbon $start, ?Carbon $end, ?array $weekdays): bool
    {
        if ($existing->weekdays === null && $weekdays === null) {
            return true;
        }

        $cursor = $start->copy();
        $limit = $end ?? $start->copy()->addYear();
        $existingLimit = $existing->end_date ?? $cursor->copy()->addYears(5);

        while ($cursor->lte($limit) && $cursor->lte($existingLimit)) {
            $matchesNew = $weekdays === null || in_array($cursor->dayOfWeek, $weekdays, true);
            $matchesExisting = $existing->coversDate($cursor);

            if ($matchesNew && $matchesExisting) {
                return true;
            }

            $cursor->addDay();
        }

        return false;
    }
}
