<?php

namespace App\Http\Controllers\Api\HpApi;

use App\Http\Controllers\Api\V1\BaseController;
use App\Services\ReportingService;
use App\Support\BranchScope;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class ReportRowsController extends BaseController
{
    public function __construct(private readonly ReportingService $reportingService)
    {
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'category' => ['required', Rule::in(['sales', 'purchases', 'collections', 'hp_collections', 'overdue'])],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);
        $from = $validated['from'] ?? now()->startOfMonth()->format('Y-m-d');
        $to = $validated['to'] ?? now()->format('Y-m-d');

        $rows = $this->reportingService->forBranches(BranchScope::codes($request))->reportRows($request->user(), $validated['category'], $from, $to);

        return $this->successResponse(['rows' => $rows]);
    }

    public function detail(Request $request)
    {
        $validated = $request->validate([
            'type' => ['required', Rule::in(['sale', 'purchase', 'collection', 'hp_collection'])],
            'id' => ['required', 'string', 'max:100'],
            'source' => ['nullable', Rule::in(['customer', 'service'])],
            // A row from a multi-branch list opens in its own branch (read-only).
            'branch' => ['nullable', 'string', 'max:20'],
        ]);
        $branch = $validated['branch'] ?? $request->user()->BC;
        abort_unless(BranchScope::canRead($request->user(), $branch), 403, 'You do not have access to this branch.');
        $record = $this->reportingService->forBranches([$branch])->transactionDetail($request->user(), $validated['type'], $validated['id'], $validated['source'] ?? null);
        abort_if(!$record, 404, 'Transaction not found.');
        return $this->successResponse(['record' => $record]);
    }

    public function recent(Request $request)
    {
        $validated = $request->validate([
            'type' => ['nullable', Rule::in(['all', 'sale', 'purchase', 'collection', 'hp_collection'])],
            'limit' => ['nullable', 'integer', 'min:1', 'max:50'],
        ]);

        $rows = $this->reportingService->forBranches(BranchScope::codes($request))->recentTransactions(
            $request->user(),
            $validated['type'] ?? null,
            (int) ($validated['limit'] ?? 10)
        );

        return $this->successResponse(['rows' => $rows]);
    }
}
