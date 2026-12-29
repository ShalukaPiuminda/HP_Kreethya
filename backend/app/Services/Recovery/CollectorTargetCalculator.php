<?php

namespace App\Services\Recovery;

use App\Models\Customer;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * Computes what a collector's monthly target "should" be from the HP
 * agreements actually assigned to them — used both by the admin's on-demand
 * "Calculate from assignments" action and by the daily auto-recalculation job
 * (see CollectorTargetRecalculationService).
 *
 * Two attribution paths feed the same pool of unpaid installments:
 *
 * - Exception-assigned agreements (t_hire_purchase_sums.collector_id) are a
 *   permanent fact — every unpaid installment on them counts, regardless of
 *   date.
 * - Route/area-assigned agreements have no permanent owner; coverage is
 *   resolved fresh per date and can shift mid-period (a replacement). So each
 *   candidate installment is attributed by asking "who effectively covered
 *   this customer's route on this installment's exact due date?" — the same
 *   CollectorAssignmentResolver logic used everywhere else, just evaluated
 *   once per distinct due date rather than for "today". For a date before
 *   any assignment record exists for that route at all (e.g. an agreement
 *   older than the collector-assignment system itself), the installment is
 *   credited to whoever holds the earliest-known standing assignment for
 *   that route instead of being left uncredited to anyone.
 */
class CollectorTargetCalculator
{
    private const UNPAID_STATUSES = ['pending', 'partial'];

    public function __construct(private readonly CollectorAssignmentResolver $resolver)
    {
    }

    /**
     * Every unpaid installment attributable to this collector, right now,
     * across all time — each row carries invoice_no/agreement_no/customer_name
     * so callers can both sum them (monthlyTotals) and list them (monthBreakdown)
     * without a second query.
     *
     * @return Collection<int, TInstalment>
     */
    public function attributedInstalments(string $bc, int $collectorId): Collection
    {
        $exceptionInvoiceNos = THirePurchaseSum::where('BC', $bc)
            ->where('collector_id', $collectorId)
            ->where('status', 'active')
            ->pluck('invoice_no');

        $exceptionInstalments = TInstalment::where('BC', $bc)
            ->whereIn('invoice_no', $exceptionInvoiceNos)
            ->whereIn('status', self::UNPAID_STATUSES)
            ->get(['id', 'invoice_no', 'agreement_no', 'instalment_date', 'balance_amount', 'customer_code', 'customer_name']);

        $routeInstalments = collect();
        $candidateRouteIds = $this->resolver->candidateRouteIdsForCollector($collectorId, $bc);

        if ($candidateRouteIds->isNotEmpty()) {
            $customerCodes = Customer::where('BC', $bc)
                ->whereIn('route_id', $candidateRouteIds)
                ->pluck('Code');

            $routeAgreementInvoiceNos = THirePurchaseSum::where('BC', $bc)
                ->whereIn('customer_code', $customerCodes)
                ->where('status', 'active')
                ->where(fn ($q) => $q->whereNull('collector_id')->orWhere('collector_id', $collectorId))
                ->pluck('invoice_no');

            $candidateInstalments = TInstalment::where('BC', $bc)
                ->whereIn('invoice_no', $routeAgreementInvoiceNos)
                ->whereIn('status', self::UNPAID_STATUSES)
                ->get(['id', 'invoice_no', 'agreement_no', 'instalment_date', 'balance_amount', 'customer_code', 'customer_name']);

            $routeByCustomer = Customer::where('BC', $bc)
                ->whereIn('Code', $candidateInstalments->pluck('customer_code')->unique())
                ->pluck('route_id', 'Code');

            // Resolve coverage once per distinct due date, not per installment
            // or per calendar day — due dates are sparse (roughly one per
            // agreement per month), so this stays cheap.
            $routeIdsByDate = [];
            foreach ($candidateInstalments->pluck('instalment_date')->map->toDateString()->unique() as $dateStr) {
                $routeIdsByDate[$dateStr] = $this->resolver
                    ->effectiveRouteIdsForCollector($collectorId, $bc, Carbon::parse($dateStr))
                    ->all();
            }

            // For each candidate route this collector is the earliest-known
            // (normal) owner of, remember when that history starts — anything
            // due before it has no assignment record at all to resolve against.
            $earliestOwnerSince = [];
            foreach ($candidateRouteIds as $routeId) {
                $earliest = $this->resolver->earliestNormalAssignmentForRoute($routeId, $bc);
                if ($earliest && $earliest->collector_id === $collectorId) {
                    $earliestOwnerSince[$routeId] = $earliest->start_date;
                }
            }

            $routeInstalments = $candidateInstalments->filter(function (TInstalment $instalment) use ($routeByCustomer, $routeIdsByDate, $earliestOwnerSince) {
                $routeId = $routeByCustomer->get($instalment->customer_code);
                if (! $routeId) {
                    return false;
                }

                if (in_array($routeId, $routeIdsByDate[$instalment->instalment_date->toDateString()] ?? [], true)) {
                    return true;
                }

                $ownerSince = $earliestOwnerSince[$routeId] ?? null;

                return $ownerSince && $instalment->instalment_date->lt($ownerSince);
            });
        }

        // An installment could appear in both paths (e.g. exception-assigned
        // to this same collector, whose customer's route is also a
        // candidate) — dedupe by id so it's never counted twice.
        return $exceptionInstalments->concat($routeInstalments)->unique('id')->values();
    }

    /**
     * Only the current calendar month carries forward existing arrears
     * (instalment_date <= end of month); every other month uses only that
     * month's own scheduled installments, so a 12-month table doesn't have
     * later months silently absorb earlier unpaid ones.
     *
     * @return array<int, array{month: int, collection: float}>
     */
    public function monthlyTotals(string $bc, int $collectorId, int $year): array
    {
        $allInstalments = $this->attributedInstalments($bc, $collectorId);
        $today = today();
        $isCurrentYear = $year === $today->year;

        return collect(range(1, 12))->map(function (int $month) use ($allInstalments, $year, $today, $isCurrentYear) {
            [$monthStart, $monthEnd, $isCurrentMonth] = $this->monthWindow($year, $month, $today, $isCurrentYear);

            $sum = $allInstalments
                ->filter(fn (TInstalment $i) => $this->inWindow($i->instalment_date, $monthStart, $monthEnd, $isCurrentMonth))
                ->sum('balance_amount');

            return ['month' => $month, 'collection' => round((float) $sum, 2)];
        })->values()->all();
    }

    /**
     * Same month-window logic as monthlyTotals(), but for a single month and
     * grouped by agreement instead of summed — powers the admin's "view
     * agreements" breakdown popup.
     *
     * @return array{total: float, agreements: array<int, array{agreement_no: string, customer_name: ?string, amount: float}>}
     */
    public function monthBreakdown(string $bc, int $collectorId, int $year, int $month): array
    {
        $allInstalments = $this->attributedInstalments($bc, $collectorId);
        $today = today();
        [$monthStart, $monthEnd, $isCurrentMonth] = $this->monthWindow($year, $month, $today, $year === $today->year);

        $inMonth = $allInstalments->filter(fn (TInstalment $i) => $this->inWindow($i->instalment_date, $monthStart, $monthEnd, $isCurrentMonth));

        $agreements = $inMonth
            ->groupBy('agreement_no')
            ->map(fn (Collection $rows) => [
                'agreement_no' => $rows->first()->agreement_no,
                'customer_name' => $rows->first()->customer_name,
                'amount' => round((float) $rows->sum('balance_amount'), 2),
            ])
            ->values()
            ->sortByDesc('amount')
            ->values()
            ->all();

        return [
            'total' => round((float) $inMonth->sum('balance_amount'), 2),
            'agreements' => $agreements,
        ];
    }

    /** @return array{0: Carbon, 1: Carbon, 2: bool} */
    private function monthWindow(int $year, int $month, Carbon $today, bool $isCurrentYear): array
    {
        $monthStart = Carbon::create($year, $month, 1)->startOfDay();
        $monthEnd = Carbon::create($year, $month, 1)->endOfMonth();
        $isCurrentMonth = $isCurrentYear && $month === $today->month;

        return [$monthStart, $monthEnd, $isCurrentMonth];
    }

    private function inWindow(Carbon $date, Carbon $monthStart, Carbon $monthEnd, bool $isCurrentMonth): bool
    {
        return $isCurrentMonth ? $date->lte($monthEnd) : ($date->gte($monthStart) && $date->lte($monthEnd));
    }
}
