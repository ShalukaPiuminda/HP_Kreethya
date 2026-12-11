<?php

namespace App\Http\Controllers\Api\V1;

use App\Services\PurchasePriceHistoryService;
use Illuminate\Http\Request;

class PurchasePriceHistoryController extends BaseController
{
    public function __construct(private readonly PurchasePriceHistoryService $history)
    {
    }

    public function index(Request $request, string $itemCode)
    {
        $rows = $this->history->history(
            $itemCode,
            $request->user()->BC,
            $this->filters($request),
            min(max((int) $request->integer('per_page', 25), 1), 100)
        );

        return $this->paginatedResponse($rows, 'Purchase price history retrieved successfully.');
    }

    public function summary(Request $request, string $itemCode)
    {
        return $this->successResponse(
            $this->history->summary($itemCode, $request->user()->BC, $this->filters($request)),
            'Purchase price summary retrieved successfully.'
        );
    }

    private function filters(Request $request): array
    {
        return $request->validate([
            'supplier_code' => ['nullable', 'string', 'max:50'],
            'store_id' => ['nullable', 'integer'],
            'date_from' => ['nullable', 'date'],
            'date_to' => ['nullable', 'date', 'after_or_equal:date_from'],
        ]);
    }
}
