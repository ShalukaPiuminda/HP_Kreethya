<?php

namespace App\Http\Controllers\Api\HpApi;

use App\Http\Controllers\Api\V1\BaseController;
use App\Services\MobileDashboardService;
use App\Services\ReportingService;
use App\Support\BranchScope;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class DashboardChartsController extends BaseController
{
    public function __construct(private readonly ReportingService $reportingService)
    {
    }

    public function overview(Request $request, MobileDashboardService $service)
    {
        $input = $request->validate([
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
            'metric' => ['sometimes', Rule::in(MobileDashboardService::METRICS)],
            'page' => ['sometimes', 'integer', 'min:1'],
        ]);
        $branch = BranchScope::codes($request);
        return $this->successResponse(isset($input['metric'])
            ? $service->details($input['metric'], $branch, $input['from'], $input['to'])
            : $service->overview($branch, $input['from'], $input['to']));
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);
        $from = $validated['from'] ?? Carbon::today()->startOfMonth()->format('Y-m-d');
        $to = $validated['to'] ?? Carbon::today()->format('Y-m-d');

        return $this->successResponse($this->reportingService->forBranches(BranchScope::codes($request))->dashboardCharts($request->user(), $from, $to));
    }
}
