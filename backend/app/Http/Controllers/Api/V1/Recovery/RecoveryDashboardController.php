<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Http\Controllers\Api\V1\Recovery\Concerns\ResolvesCollectorAssignments;
use App\Models\Customer;
use App\Models\RecoveryPaymentSubmission;
use App\Models\RecoveryVisit;
use App\Models\CollectorTarget;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use Illuminate\Http\Request;

class RecoveryDashboardController extends BaseController
{
    use ResolvesCollectorAssignments;

    private const UNPAID_STATUSES = ['pending', 'partial'];

    public function index(Request $request)
    {
        $user = $request->user();
        $routeIds = $this->resolveRouteIdsOrEmpty($user);
        $today = today();

        // Independent of route/area coverage — a collector with no standing
        // assignment today (e.g. temporarily replaced) can still have an
        // individual agreement exception-assigned directly to them.
        $hasExceptionAgreements = $user->collector_id && THirePurchaseSum::where('BC', $user->BC)
            ->where('collector_id', $user->collector_id)
            ->where('status', 'active')
            ->exists();

        $customers = Customer::where('BC', $user->BC)->whereIn('route_id', $routeIds)->get(['id', 'Code']);
        $customerCodes = $customers->pluck('Code');

        // Always the collector's own figure from Collector Targets — never the
        // branch's general Sales Target, which is a different, unrelated metric
        // (overall branch sales goal, not HP recovery collection).
        $monthlyTarget = $user->collector_id ? (float) CollectorTarget::where('BC', $user->BC)
            ->where('collector_id', $user->collector_id)
            ->where('target_year', $today->year)
            ->where('target_month', $today->month)
            ->value('collection_target') : 0.0;
        $dailyTarget = $monthlyTarget > 0 ? round($monthlyTarget / $today->daysInMonth, 2) : null;

        // Official figures come straight from t_instalments — never computed independently here.
        $instalments = TInstalment::query()
            ->where('BC', $user->BC)
            ->whereIn('customer_code', $customerCodes)
            ->whereIn('status', self::UNPAID_STATUSES)
            ->whereHas('sum', fn ($agreement) => $agreement->where('BC', $user->BC)->where('status', 'active'))
            ->get(['customer_code', 'instalment_date', 'balance_amount']);

        $hpOutstanding = round((float) $instalments->sum('balance_amount'), 2);
        $hpArrears = round((float) $instalments->filter(fn ($row) => $row->instalment_date->lt($today))->sum('balance_amount'), 2);
        $dueTodayRows = $instalments->filter(fn ($row) => $row->instalment_date->isSameDay($today) && $row->balance_amount > 0);
        $hpDueToday = round((float) $dueTodayRows->sum('balance_amount'), 2);
        $dueTodayCustomerCount = $dueTodayRows->pluck('customer_code')->unique()->count();

        $todayAmounts = RecoveryPaymentSubmission::where('user_id', $user->id)
            ->whereDate('submitted_at', $today)
            ->selectRaw('status, SUM(amount) as total')
            ->groupBy('status')
            ->pluck('total', 'status');

        $todaysCollection = round((float) ($todayAmounts['approved'] ?? 0), 2);
        $todaysPending = round((float) ($todayAmounts['pending'] ?? 0), 2);
        $todaysSubmitted = round((float) $todayAmounts->sum(), 2);

        // Month-to-date, for the hero card's progress bar — tracked against
        // the full monthly target, not the daily slice shown in the chip.
        $monthAmounts = RecoveryPaymentSubmission::where('user_id', $user->id)
            ->whereBetween('submitted_at', [$today->copy()->startOfMonth(), $today->copy()->endOfDay()])
            ->selectRaw('status, SUM(amount) as total')
            ->groupBy('status')
            ->pluck('total', 'status');

        $monthApproved = round((float) ($monthAmounts['approved'] ?? 0), 2);
        $monthPending = round((float) ($monthAmounts['pending'] ?? 0), 2);

        $pending = RecoveryPaymentSubmission::where('user_id', $user->id)->where('status', 'pending');
        $pendingCount = (clone $pending)->count();
        $pendingAmount = round((float) (clone $pending)->sum('amount'), 2);

        $visits = RecoveryVisit::where('user_id', $user->id)->where('BC', $user->BC);
        $customersVisited = (clone $visits)->whereDate('created_at', $today)
            ->whereIn('customer_id', $customers->modelKeys())->distinct()->count('customer_id');

        $recentCollections = RecoveryPaymentSubmission::where('user_id', $user->id)
            ->with('customer:id,Code,name')
            ->orderByDesc('submitted_at')
            ->limit(5)
            ->get();

        $recentVisits = $visits
            ->with('customer:id,Code,name')
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->limit(5)
            ->get();

        return $this->successResponse([
            'cards' => [
                'has_assignment' => $routeIds->isNotEmpty(),
                'has_exception_agreements' => (bool) $hasExceptionAgreements,
                'todays_collection' => $todaysCollection,
                'todays_submitted' => $todaysSubmitted,
                'todays_pending' => $todaysPending,
                'daily_collection_target' => $dailyTarget,
                'monthly_collection_target' => $monthlyTarget > 0 ? round($monthlyTarget, 2) : null,
                'month_approved' => $monthApproved,
                'month_pending' => $monthPending,
                // Always true now — this figure only ever comes from the collector's
                // own Collector Target, never a branch-wide fallback.
                'target_is_personal' => true,
                'hp_outstanding' => $hpOutstanding,
                'hp_arrears' => $hpArrears,
                'hp_due_today' => $hpDueToday,
                'due_today_customer_count' => $dueTodayCustomerCount,
                'pending_approval_count' => $pendingCount,
                'pending_approval_amount' => $pendingAmount,
                'customers_visited' => $customersVisited,
                'customers_in_route' => $customerCodes->count(),
            ],
            'route_ids' => $routeIds->values(),
            'recent_collections' => $recentCollections,
            'recent_visits' => $recentVisits,
        ]);
    }
}
