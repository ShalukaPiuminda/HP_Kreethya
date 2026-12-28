<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\TItemMovement;
use App\Models\TItemSerialMovement;
use App\Services\AccountingService;
use App\Services\BranchTransferService;
use App\Services\InventoryLedgerService;
use App\Services\StockService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class StockController extends BaseController
{
    public function __construct(
        private StockService $stockService,
        private InventoryLedgerService $inventoryLedger
    ) {
    }

    public function index(Request $request)
    {
        return $this->successResponse(
            $this->stockService->getInventorySnapshot(
                auth()->user()->BC,
                $request->query('search')
            ),
            'Stock levels retrieved successfully.'
        );
    }

    /**
     * Stock of this item in the other branches (and what is on the way to them), so staff can
     * send the customer to a branch that has it, or ask that branch for a transfer.
     */
    public function otherBranches(string $itemCode, BranchTransferService $transfers)
    {
        Item::query()->where('item_code', $itemCode)->firstOrFail();

        return $this->successResponse(
            $transfers->stockInOtherBranches($itemCode, auth()->user()->BC),
            'Stock in other branches retrieved successfully.'
        );
    }

    public function stockLevel($itemCode)
    {
        try {
            return $this->successResponse(
                $this->stockService->getStockLevel($itemCode, auth()->user()->BC)
            );
        } catch (\Exception $e) {
            return $this->errorResponse('Stock item not found.', 404);
        }
    }

    public function receive(Request $request)
    {
        $validated = $request->validate([
            'item_code' => 'required|string|exists:items,item_code',
            'batch_no' => 'nullable|string|max:50',
            'store_id' => 'required|exists:stores,id',
            'qty' => 'required|integer|min:1',
            'purchase_price' => 'required|numeric|min:0',
            'sales_price' => 'required|numeric|min:0',
            'wholesale_price' => 'nullable|numeric|min:0',
            'serial_numbers' => 'nullable|array',
            'serial_numbers.*' => 'string|max:100|distinct',
            // Go-live date the stock was counted; the ledger and stock movements are dated on it.
            'opening_date' => 'nullable|date|before_or_equal:today',
        ]);
        $openingDate = $validated['opening_date'] ?? today()->toDateString();

        $item = Item::where('item_code', $validated['item_code'])
            ->firstOrFail();

        if (!$item->is_batch) {
            $validated['batch_no'] = null;
            $costChanged = abs((float) $validated['purchase_price'] - (float) $item->standard_purchase_price) >= 0.01
                || abs((float) $validated['sales_price'] - (float) $item->standard_sales_price) >= 0.01;

            if ($costChanged) {
                // A non-batch item carries one cost for all its units, so the old system's cost can
                // only be set while the item has no stock yet; it becomes the item's standard price.
                $onHand = (int) TItemMovement::query()
                    ->where('item_code', $item->item_code)
                    ->where('BC', auth()->user()->BC)
                    ->sum(DB::raw('qun_in - qun_out'));
                if ($onHand > 0) {
                    throw ValidationException::withMessages([
                        'purchase_price' => "{$item->item_code} already has {$onHand} unit(s) in stock at "
                            .number_format((float) $item->standard_purchase_price, 2)
                            .'. Its cost can only be set before the first stock is received; change it with a price revision instead.',
                    ]);
                }
            } else {
                $validated['purchase_price'] = (float) $item->standard_purchase_price;
                $validated['sales_price'] = (float) $item->standard_sales_price;
            }
            $validated['wholesale_price'] = $item->standard_wholesale_price !== null ? (float) $item->standard_wholesale_price : null;
        }

        $transNo = $this->stockService->generateTransNo('OPS', auth()->user()->BC);

        try {
            DB::transaction(function () use ($transNo, $validated, $item, $openingDate) {
                if (!$item->is_batch) {
                    $item->forceFill([
                        'standard_purchase_price' => $validated['purchase_price'],
                        'standard_sales_price' => $validated['sales_price'],
                    ])->save();
                }
                $value = $this->stockService->receiveStock(
                    $transNo,
                    'OPS',
                    $validated['item_code'],
                    $validated['batch_no'] ?? null,
                    $validated['store_id'],
                    $validated['qty'],
                    $validated['purchase_price'],
                    $validated['sales_price'],
                    auth()->user()->BC,
                    auth()->user()->username,
                    $validated['serial_numbers'] ?? null,
                    isset($validated['wholesale_price']) ? (float) $validated['wholesale_price'] : null
                );
                if ($openingDate !== today()->toDateString()) {
                    TItemMovement::query()->where('trans_no', $transNo)->update(['dDate' => $openingDate]);
                    TItemSerialMovement::query()->where('trans_no', $transNo)->update(['dDate' => $openingDate]);
                }
                // Stock the business already owned: Dr Inventory / Cr Opening Balance Equity.
                $this->inventoryLedger->post(
                    InventoryLedgerService::OPENING_STOCK,
                    $transNo,
                    $openingDate,
                    $value,
                    AccountingService::OPENING_BALANCE_EQUITY,
                    auth()->user()
                );
            });
        } catch (\InvalidArgumentException|\RuntimeException $e) {
            return $this->errorResponse($e->getMessage(), 422);
        }

        return $this->successResponse([
            'trans_no' => $transNo,
        ], 'Opening stock received successfully.', 201);
    }

    public function transfer(Request $request)
    {
        $validated = $request->validate([
            'item_code' => 'required|string|exists:items,item_code',
            'batch_no' => 'nullable|string|max:50',
            'from_store_id' => 'required|exists:stores,id',
            'to_store_id' => 'required|exists:stores,id|different:from_store_id',
            'qty' => 'required|integer|min:1',
            'serial_numbers' => 'nullable|array',
            'serial_numbers.*' => 'string|max:100|distinct',
        ]);

        $transNo = $this->stockService->generateTransNo('TRF', auth()->user()->BC);

        try {
            $this->stockService->transferStock(
                $transNo,
                $validated['item_code'],
                $validated['batch_no'] ?? null,
                $validated['from_store_id'],
                $validated['to_store_id'],
                $validated['qty'],
                auth()->user()->BC,
                auth()->user()->username,
                $validated['serial_numbers'] ?? null
            );
        } catch (\InvalidArgumentException|\RuntimeException $e) {
            return $this->errorResponse($e->getMessage(), 422);
        }

        return $this->successResponse([
            'trans_no' => $transNo,
        ], 'Stock transferred successfully.', 201);
    }

    public function updateOpeningSerials(Request $request, string $transNo)
    {
        $branchCode = $request->user()->BC;
        $validated = $request->validate([
            'item_code' => [
                'required',
                'string',
                Rule::exists('items', 'item_code'),
            ],
            'store_id' => [
                'required',
                'integer',
                Rule::exists('stores', 'id')->where('BC', $branchCode),
            ],
            'serial_numbers' => ['required', 'array', 'min:1'],
            'serial_numbers.*' => ['required', 'string', 'max:100', 'distinct'],
        ]);

        try {
            $serials = $this->stockService->replaceReceivedSerials(
                $transNo,
                'OPS',
                $validated['item_code'],
                (int) $validated['store_id'],
                $validated['serial_numbers'],
                $branchCode,
                $request->user()->username
            );
        } catch (ValidationException $exception) {
            throw $exception;
        } catch (\InvalidArgumentException|\RuntimeException $exception) {
            return $this->errorResponse($exception->getMessage(), 422);
        }

        return $this->successResponse([
            'trans_no' => $transNo,
            'serial_numbers' => $serials,
        ], 'Opening stock serial numbers updated successfully.');
    }

    public function summary()
    {
        return $this->successResponse(
            $this->stockService->stockValueSummary(auth()->user()->BC),
            'Stock summary retrieved successfully.'
        );
    }

    public function reorderAlerts()
    {
        return $this->successResponse(
            $this->stockService->getReorderAlerts(auth()->user()->BC),
            'Reorder alerts retrieved successfully.'
        );
    }

    public function batches($itemCode)
    {
        $batches = ItemBatch::where('item_code', $itemCode)
            ->where('BC', auth()->user()->BC)
            ->with('store')
            ->orderBy('batch_no')
            ->get();

        return $this->successResponse($batches);
    }

    public function movements(Request $request, $itemCode)
    {
        $movements = TItemMovement::where('item_code', $itemCode)
            ->where('BC', auth()->user()->BC)
            ->when($request->query('store_id'), function ($query, $storeId) {
                $query->where('store_id', $storeId);
            })
            ->with('store')
            ->orderBy('created_at', 'desc')
            ->paginate(50);

        $movementRows = collect($movements->items());
        $serials = TItemSerialMovement::query()
            ->where('item_code', $itemCode)
            ->where('bc', auth()->user()->BC)
            ->whereIn('trans_no', $movementRows->pluck('trans_no')->unique())
            ->whereIn('trans_code', $movementRows->pluck('trans_code')->unique())
            ->get()
            ->groupBy(fn (TItemSerialMovement $serial) => $serial->trans_no.'|'.$serial->trans_code.'|'.$serial->store_id);

        $movementRows->each(function (TItemMovement $movement) use ($serials) {
            $movement->setAttribute(
                'serial_numbers',
                $serials
                    ->get($movement->trans_no.'|'.$movement->trans_code.'|'.$movement->store_id, collect())
                    ->pluck('item_serial_no')
                    ->values()
                    ->all()
            );
        });

        return $this->paginatedResponse($movements);
    }
}
