<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\DayEndBalance;
use App\Services\BalanceSheetService;
use App\Services\Notifications\DailySummaryNotifier;
use App\Services\ReportingService;
use App\Support\BranchScope;
use Carbon\Carbon;
use Illuminate\Http\Request;

class ReportingController extends BaseController
{
    public function __construct(
        private readonly ReportingService $reportingService,
        private readonly DailySummaryNotifier $notifier
    ) {
    }

    public function options(Request $request)
    {
        return $this->successResponse($this->reports($request)->options($request->user()));
    }

    public function overview(Request $request)
    {
        [$from, $to] = $this->dates($request);
        $user = $request->user();

        // ~16 aggregate queries + a trial balance; the dashboard calls this often.
        // Results depend only on branch and period, so a short shared cache is safe.
        $overview = \Illuminate\Support\Facades\Cache::remember(
            'report_overview:'.implode(',', BranchScope::codes($request)).":{$from}:{$to}",
            60,
            fn () => $this->reports($request)->overview($user, $from, $to)
        );

        return $this->successResponse($overview);
    }

    public function targets(Request $request)
    {
        $year = $request->validate([
            'year' => ['nullable', 'integer', 'between:2000,2100'],
        ])['year'] ?? now()->year;

        return $this->successResponse($this->reports($request)->targetAchievement($request->user(), (int) $year));
    }

    public function trialBalance(Request $request)
    {
        $to = $request->validate(['to' => ['nullable', 'date']])['to'] ?? today()->format('Y-m-d');
        return $this->successResponse($this->reports($request)->trialBalance($request->user(), $to));
    }

    public function balanceSheet(Request $request, BalanceSheetService $balanceSheet)
    {
        $validated = $request->validate([
            'as_of' => ['nullable', 'date'],
            'compare_to' => ['nullable', 'date'],
            'year_start_month' => ['nullable', 'integer', 'between:1,12'],
        ]);

        return $this->successResponse($balanceSheet->build(
            $request->user(),
            $validated['as_of'] ?? today()->format('Y-m-d'),
            $validated['compare_to'] ?? null,
            (int) ($validated['year_start_month'] ?? 4),
            BranchScope::codes($request)
        ));
    }

    public function dayEnds(Request $request)
    {
        $rows = DayEndBalance::query()
            ->where('BC', $request->user()->BC)
            ->with('closedBy:id,username')
            ->orderByDesc('close_date')
            ->paginate(100);
        return $this->paginatedResponse($rows);
    }

    public function stockInHand(Request $request)
    {
        $validated = $request->validate([
            'search' => ['nullable', 'string', 'max:100'],
            'item_code' => ['nullable', 'string', 'max:50'],
            'store_id' => ['nullable', 'integer'],
        ]);

        return $this->successResponse($this->reports($request)->stockInHand($request->user(), $validated));
    }

    public function binCard(Request $request)
    {
        $validated = $request->validate([
            'item_code' => ['required', 'string', 'max:50'],
            'store_id' => ['nullable', 'integer'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);

        return $this->successResponse($this->reports($request)->binCard($request->user(), $validated));
    }

    public function purchases(Request $request)
    {
        $validated = $request->validate([
            'mode' => ['nullable', 'in:summary,detail'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'store_id' => ['nullable', 'integer'],
            'supplier_code' => ['nullable', 'string', 'max:50'],
            'item_code' => ['nullable', 'string', 'max:50'],
            'search' => ['nullable', 'string', 'max:100'],
        ]);

        return $this->successResponse($this->reports($request)->purchases($request->user(), $validated));
    }

    public function sales(Request $request)
    {
        $validated = $request->validate([
            'mode' => ['nullable', 'in:summary,detail'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'store_id' => ['nullable', 'integer'],
            'customer_code' => ['nullable', 'string', 'max:50'],
            'item_code' => ['nullable', 'string', 'max:50'],
            'search' => ['nullable', 'string', 'max:100'],
        ]);

        return $this->successResponse($this->reports($request)->sales($request->user(), $validated));
    }

    public function hirePurchase(Request $request)
    {
        $validated = $request->validate([
            'mode' => ['nullable', 'in:summary,detail'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'store_id' => ['nullable', 'integer'],
            'customer_code' => ['nullable', 'string', 'max:50'],
            'item_code' => ['nullable', 'string', 'max:50'],
            'status' => ['nullable', 'string', 'max:30'],
            'search' => ['nullable', 'string', 'max:100'],
        ]);

        return $this->successResponse($this->reports($request)->hirePurchase($request->user(), $validated));
    }

    public function cashFlow(Request $request)
    {
        $validated = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'account_code' => ['nullable', 'string', 'max:20'],
        ]);

        return $this->successResponse($this->reports($request)->cashFlow($request->user(), $validated));
    }

    public function dayEndPreview(Request $request)
    {
        $date = $request->validate(['date' => ['required', 'date']])['date'];
        return $this->successResponse($this->reportingService->dayEndPreview($request->user(), $date));
    }

    public function dayEndSummary(Request $request)
    {
        $date = $request->validate(['date' => ['required', 'date']])['date'];
        return $this->successResponse($this->reportingService->dayEndSummary($request->user(), $date));
    }

    public function closeDay(Request $request)
    {
        $validated = $request->validate([
            'close_date' => ['required', 'date'],
            'counted_cash' => ['required', 'numeric'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);
        $dayEnd = $this->reportingService->closeDay($request->user(), $validated);

        $this->notifier->notifyBranch($request->user()->BC, $dayEnd->close_date->format('Y-m-d'));

        return $this->successResponse($dayEnd, 'Business day closed.', 201);
    }

    /** Reports for the branches the request asks for (the active branch by default). */
    private function reports(Request $request): ReportingService
    {
        return $this->reportingService->forBranches(BranchScope::codes($request));
    }

    private function dates(Request $request): array
    {
        $validated = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);
        return [
            $validated['from'] ?? Carbon::today()->startOfMonth()->format('Y-m-d'),
            $validated['to'] ?? Carbon::today()->format('Y-m-d'),
        ];
    }
}
