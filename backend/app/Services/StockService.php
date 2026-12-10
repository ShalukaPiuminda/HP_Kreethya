<?php

namespace App\Services;

use App\Models\HpSeizureDetail;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\SerialEditAudit;
use App\Models\StockAdjustment;
use App\Models\Store;
use App\Models\TItemMovement;
use App\Models\TItemSerialMovement;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class StockService
{
    /**
     * Stock-in transactions whose entered prices update an existing batch. Returns and
     * transfers bring stock back into a batch at its current prices, so a price revision
     * made after the original sale or transfer is never overwritten.
     */
    private const PRICE_SETTING_TRANS_CODES = ['GRN', 'OPS'];

    public function __construct(private PriceRevisionService $priceRevisionService)
    {
    }

    public function receiveStock(
        string $transNo,
        string $transCode,
        string $itemCode,
        ?string $batchNo,
        int $storeId,
        int $qty,
        float $purchasePrice,
        float $salesPrice,
        string $BC,
        string $UID,
        ?array $serialNumbers = null,
        ?float $wholesalePrice = null,
        ?array $batchRanges = null
    ): float {
        // Returns the value of the stock received, at the cost it now carries (see unitCost()).
        return DB::transaction(function () use ($transNo, $transCode, $itemCode, $batchNo, $storeId, $qty, $purchasePrice, $salesPrice, $BC, $UID, $serialNumbers, $wholesalePrice, $batchRanges) {
            $item = $this->findBranchItem($itemCode, $BC);
            $this->findBranchStore($storeId, $BC);
            $this->validateTrackingRequirements($item, $batchNo, $qty, $serialNumbers);

            if ($item->is_serialized) {
                foreach ($serialNumbers ?? [] as $serialNo) {
                    if ($this->serialQuantity($itemCode, $serialNo, $BC) > 0) {
                        throw new \RuntimeException("Serial number {$serialNo} is already in stock.");
                    }
                }
            }

            if ($item->is_batch) {
                $batch = ItemBatch::where('batch_no', $batchNo)
                    ->where('item_code', $itemCode)
                    ->where('store_id', $storeId)
                    ->where('BC', $BC)
                    ->lockForUpdate()
                    ->first();

                $isNewBatch = !$batch;
                if ($isNewBatch) {
                    $batch = new ItemBatch([
                        'batch_no' => $batchNo,
                        'item_code' => $itemCode,
                        'store_id' => $storeId,
                        'qty_in_hand' => 0,
                        'BC' => $BC,
                    ]);
                }

                $oldPurchasePrice = (float) $batch->purchase_price;
                $oldSalesPrice = (float) $batch->sales_price;
                $updatesPrices = $isNewBatch || in_array($transCode, self::PRICE_SETTING_TRANS_CODES, true);

                if ($updatesPrices) {
                    $batch->purchase_price = $purchasePrice;
                    $batch->sales_price = $salesPrice;
                    if ($wholesalePrice !== null || $isNewBatch) {
                        $batch->wholesale_price = $wholesalePrice;
                    }
                    foreach (($batchRanges ?? []) as $field => $value) {
                        $batch->setAttribute($field, $value);
                    }
                }
                $batch->qty_in_hand = (int) $batch->qty_in_hand + $qty;
                $batch->UID = $UID;
                $batch->save();

                if (!$isNewBatch && $updatesPrices) {
                    $this->priceRevisionService->recordStockPriceChange(
                        $batch,
                        $oldPurchasePrice,
                        $oldSalesPrice,
                        $transCode,
                        $transNo,
                        $UID
                    );
                }
            }

            $this->recordMovement(
                $transNo,
                $transCode,
                $item,
                $batchNo,
                $storeId,
                $qty,
                0,
                $BC,
                $UID,
                $serialNumbers
            );

            return round($qty * ($item->is_batch ? (float) $batch->purchase_price : (float) $item->standard_purchase_price), 2);
        });
    }

    /**
     * Cost of one unit as the stock report values it: the batch purchase price for batch items,
     * otherwise the item's standard purchase price. Used for every inventory GL posting so the
     * GL Inventory account and the stock valuation stay on the same basis.
     */
    public function unitCost(string $itemCode, ?string $batchNo, int $storeId, string $BC): float
    {
        $item = Item::query()->where('item_code', $itemCode)->where('BC', $BC)->first();
        if (! $item) {
            return 0.0;
        }
        if ($item->is_batch && $batchNo !== null) {
            $price = ItemBatch::query()
                ->where('batch_no', $batchNo)
                ->where('item_code', $itemCode)
                ->where('store_id', $storeId)
                ->where('BC', $BC)
                ->value('purchase_price');
            if ($price !== null) {
                return (float) $price;
            }
        }

        return (float) $item->standard_purchase_price;
    }

    public function dispatchStock(
        string $transNo,
        string $transCode,
        string $itemCode,
        ?string $batchNo,
        int $storeId,
        int $qty,
        string $BC,
        string $UID,
        ?array $serialNumbers = null
    ): float {
        // Returns the cost value of the stock that left (see unitCost()).
        return DB::transaction(function () use ($transNo, $transCode, $itemCode, $batchNo, $storeId, $qty, $BC, $UID, $serialNumbers) {
            $item = $this->findBranchItem($itemCode, $BC);
            $this->findBranchStore($storeId, $BC);
            $this->validateTrackingRequirements($item, $batchNo, $qty, $serialNumbers);
            $unitCost = (float) $item->standard_purchase_price;

            if ($item->is_batch) {
                $batch = ItemBatch::where('batch_no', $batchNo)
                    ->where('item_code', $itemCode)
                    ->where('store_id', $storeId)
                    ->where('BC', $BC)
                    ->lockForUpdate()
                    ->firstOrFail();

                if ($batch->qty_in_hand < $qty) {
                    throw new \RuntimeException("Insufficient stock in batch {$batchNo}. Available: {$batch->qty_in_hand}, requested: {$qty}");
                }

                $unitCost = (float) $batch->purchase_price;
                $batch->decrement('qty_in_hand', $qty);
            } else {
                $available = $this->storeQuantity($itemCode, $storeId, $BC);
                if ($available < $qty) {
                    throw new \RuntimeException("Insufficient stock. Available: {$available}, requested: {$qty}");
                }
            }

            if ($item->is_serialized) {
                foreach ($serialNumbers ?? [] as $serialNo) {
                    if ($this->serialQuantity($itemCode, $serialNo, $BC, $storeId) < 1) {
                        throw new \RuntimeException("Serial number {$serialNo} is not available in the selected store.");
                    }
                }
            }

            $this->recordMovement(
                $transNo,
                $transCode,
                $item,
                $batchNo,
                $storeId,
                0,
                $qty,
                $BC,
                $UID,
                $serialNumbers
            );

            return round($qty * $unitCost, 2);
        });
    }

    /**
     * Total stock value for a branch, computed with aggregates instead of
     * building the full inventory snapshot. Matches the per-item stock_value
     * rules of getInventorySnapshot().
     */
    public function stockValueSummary(string $BC): array
    {
        $batchValue = (float) ItemBatch::query()
            ->join('items', function ($join) {
                $join->on('items.item_code', '=', 'item_batches.item_code')
                    ->on('items.BC', '=', 'item_batches.BC');
            })
            ->where('item_batches.BC', $BC)
            ->where('items.is_batch', true)
            ->sum(DB::raw('ROUND(item_batches.purchase_price * item_batches.qty_in_hand, 2)'));

        $nonBatchValue = TItemMovement::query()
            ->join('items', function ($join) {
                $join->on('items.item_code', '=', 't_item_movements.item_code')
                    ->on('items.BC', '=', 't_item_movements.BC');
            })
            ->where('t_item_movements.BC', $BC)
            ->where('items.is_batch', false)
            ->groupBy('t_item_movements.item_code', 'items.standard_purchase_price')
            ->selectRaw('SUM(t_item_movements.qun_in) - SUM(t_item_movements.qun_out) as qty, items.standard_purchase_price as price')
            ->get()
            ->sum(fn ($row) => round((int) $row->qty * (float) $row->price, 2));

        return [
            'stock_value' => round($batchValue + $nonBatchValue, 2),
        ];
    }

    /**
     * Stock that came back through an HP seizure, keyed "item_code|batch_no" and "item_code|serial_no"
     * with the seizure number. A serial counts only while its latest receipt is the seizure
     * (once it is sold and later received another way it is ordinary stock again).
     *
     * @return array{batches: array<string, string>, serials: array<string, string>}
     */
    private function seizedStock(string $BC, Collection $itemCodes): array
    {
        $batches = HpSeizureDetail::query()
            ->where('BC', $BC)
            ->whereIn('item_code', $itemCodes)
            ->whereNotNull('new_batch_no')
            ->get(['item_code', 'new_batch_no', 'seizure_no'])
            ->mapWithKeys(fn (HpSeizureDetail $detail) => [$detail->item_code.'|'.$detail->new_batch_no => $detail->seizure_no])
            ->all();

        $seizeReceipts = TItemSerialMovement::query()
            ->where('bc', $BC)
            ->whereIn('item_code', $itemCodes)
            ->where('trans_code', 'HP-SEIZE')
            ->where('qun_in', '>', 0)
            ->get(['id', 'item_code', 'item_serial_no', 'trans_no']);
        $serials = [];
        if ($seizeReceipts->isNotEmpty()) {
            $latestReceipt = TItemSerialMovement::query()
                ->where('bc', $BC)
                ->whereIn('item_code', $seizeReceipts->pluck('item_code')->unique())
                ->whereIn('item_serial_no', $seizeReceipts->pluck('item_serial_no')->unique())
                ->where('qun_in', '>', 0)
                ->selectRaw('item_code, item_serial_no, MAX(id) as latest_id')
                ->groupBy('item_code', 'item_serial_no')
                ->get()
                ->mapWithKeys(fn ($row) => [$row->item_code.'|'.$row->item_serial_no => (int) $row->latest_id]);
            foreach ($seizeReceipts as $receipt) {
                $key = $receipt->item_code.'|'.$receipt->item_serial_no;
                if (($latestReceipt[$key] ?? null) === (int) $receipt->id) {
                    $serials[$key] = $receipt->trans_no;
                }
            }
        }

        return ['batches' => $batches, 'serials' => $serials];
    }

    public function getInventorySnapshot(string $BC, ?string $search = null, bool $reorderOnly = false): array
    {
        $items = Item::where('BC', $BC)
            ->when($reorderOnly, fn ($query) => $query->where('reorder_level', '>', 0))
            ->when($search, function ($query, $search) {
                $query->where(function ($nested) use ($search) {
                    $nested->where('item_code', 'like', "%{$search}%")
                        ->orWhere('item_description', 'like', "%{$search}%")
                        ->orWhere('barcode', 'like', "%{$search}%");
                });
            })
            ->orderBy('item_code')
            ->get();

        $itemCodes = $items->pluck('item_code');

        $movementTotals = TItemMovement::query()
            ->selectRaw('item_code, store_id, SUM(qun_in) - SUM(qun_out) as qty_in_hand')
            ->where('BC', $BC)
            ->whereIn('item_code', $itemCodes)
            ->groupBy('item_code', 'store_id')
            ->get()
            ->groupBy('item_code');

        $batches = ItemBatch::where('BC', $BC)
            ->whereIn('item_code', $itemCodes)
            ->with('store')
            ->orderBy('batch_no')
            ->get()
            ->groupBy('item_code');

        $stores = Store::where('BC', $BC)->get()->keyBy('id');

        $serials = TItemSerialMovement::query()
            ->selectRaw('item_code, item_serial_no, store_id, SUM(qun_in) - SUM(qun_out) as qty_in_hand')
            ->where('bc', $BC)
            ->whereIn('item_code', $itemCodes)
            ->groupBy('item_code', 'item_serial_no', 'store_id')
            ->get()
            ->filter(fn (TItemSerialMovement $serial) => (int) $serial->qty_in_hand > 0)
            ->groupBy('item_code');

        ['batches' => $seizedBatches, 'serials' => $seizedSerials] = $this->seizedStock($BC, $itemCodes);

        return $items->map(function (Item $item) use ($movementTotals, $batches, $stores, $serials, $seizedBatches, $seizedSerials) {
            $itemBatches = $batches->get($item->item_code, collect());
            $itemSerials = $serials->get($item->item_code, collect())
                ->map(function ($serial) use ($stores, $seizedSerials) {
                    $store = $stores->get($serial->store_id);

                    return [
                        'serial_no' => $serial->item_serial_no,
                        'store_id' => (int) $serial->store_id,
                        'store_name' => $store?->name ?? 'Unknown Store',
                        'seizure_no' => $seizedSerials[$serial->item_code.'|'.$serial->item_serial_no] ?? null,
                    ];
                })
                ->values();

            if ($item->is_batch) {
                $storeRows = $itemBatches
                    ->groupBy('store_id')
                    ->map(function ($storeBatches) {
                        $store = $storeBatches->first()->store;

                        return [
                            'store_id' => (int) $storeBatches->first()->store_id,
                            'store_name' => $store?->name ?? 'Unknown Store',
                            'location' => $store?->location,
                            'qty_in_hand' => (int) $storeBatches->sum('qty_in_hand'),
                        ];
                    })
                    ->values();

                $batchRows = $itemBatches->map(function (ItemBatch $batch) use ($seizedBatches) {
                    return [
                        'id' => $batch->id,
                        'batch_no' => $batch->batch_no,
                        // Set when the batch holds goods repossessed from an HP customer.
                        'seizure_no' => $seizedBatches[$batch->item_code.'|'.$batch->batch_no] ?? null,
                        'store_id' => (int) $batch->store_id,
                        'store_name' => $batch->store?->name ?? 'Unknown Store',
                        'purchase_price' => (float) $batch->purchase_price,
                        'sales_price' => (float) $batch->sales_price,
                        'wholesale_price' => $batch->wholesale_price !== null ? (float) $batch->wholesale_price : null,
                        'retail_min_qty' => $batch->retail_min_qty,
                        'retail_max_qty' => $batch->retail_max_qty,
                        'retail_min_price' => $batch->retail_min_price !== null ? (float) $batch->retail_min_price : null,
                        'retail_max_price' => $batch->retail_max_price !== null ? (float) $batch->retail_max_price : null,
                        'wholesale_min_qty' => $batch->wholesale_min_qty,
                        'wholesale_max_qty' => $batch->wholesale_max_qty,
                        'wholesale_min_price' => $batch->wholesale_min_price !== null ? (float) $batch->wholesale_min_price : null,
                        'wholesale_max_price' => $batch->wholesale_max_price !== null ? (float) $batch->wholesale_max_price : null,
                        'qty_in_hand' => (int) $batch->qty_in_hand,
                        'stock_value' => round((float) $batch->purchase_price * (int) $batch->qty_in_hand, 2),
                    ];
                })->values();

                $totalQty = (int) $itemBatches->sum('qty_in_hand');
                $stockValue = round($batchRows->sum('stock_value'), 2);
            } else {
                $storeRows = $movementTotals->get($item->item_code, collect())
                    ->map(function ($movement) use ($stores) {
                        $store = $stores->get($movement->store_id);

                        return [
                            'store_id' => (int) $movement->store_id,
                            'store_name' => $store?->name ?? 'Unknown Store',
                            'location' => $store?->location,
                            'qty_in_hand' => (int) $movement->qty_in_hand,
                        ];
                    })
                    ->values();

                $batchRows = collect();
                $totalQty = (int) $storeRows->sum('qty_in_hand');
                $stockValue = round($totalQty * (float) $item->standard_purchase_price, 2);
            }

            return [
                'id' => $item->id,
                'item_code' => $item->item_code,
                'item_description' => $item->item_description,
                'barcode' => $item->barcode,
                'is_batch' => (bool) $item->is_batch,
                'default_batch_price_mode' => (string) ($item->default_batch_price_mode ?: 'batch'),
                'is_serialized' => (bool) $item->is_serialized,
                'has_warranty' => (bool) $item->has_warranty,
                'warranty_period' => $item->warranty_period,
                'warranty_unit' => $item->warranty_unit,
                'warranty_terms' => $item->warranty_terms,
                'reorder_level' => (int) $item->reorder_level,
                'standard_purchase_price' => (float) $item->standard_purchase_price,
                'standard_sales_price' => (float) $item->standard_sales_price,
                'sales_criteria_enabled' => (bool) $item->sales_criteria_enabled,
                'min_sales_price' => $item->min_sales_price !== null ? (float) $item->min_sales_price : null,
                'max_sales_price' => $item->max_sales_price !== null ? (float) $item->max_sales_price : null,
                'min_sales_qty' => $item->min_sales_qty,
                'max_sales_qty' => $item->max_sales_qty,
                'wholesale_enabled' => (bool) $item->wholesale_enabled,
                'standard_wholesale_price' => $item->standard_wholesale_price !== null ? (float) $item->standard_wholesale_price : null,
                'retail_min_qty' => $item->retail_min_qty,
                'retail_max_qty' => $item->retail_max_qty,
                'retail_min_price' => $item->retail_min_price !== null ? (float) $item->retail_min_price : null,
                'retail_max_price' => $item->retail_max_price !== null ? (float) $item->retail_max_price : null,
                'wholesale_min_qty' => $item->wholesale_min_qty,
                'wholesale_max_qty' => $item->wholesale_max_qty,
                'wholesale_min_price' => $item->wholesale_min_price !== null ? (float) $item->wholesale_min_price : null,
                'wholesale_max_price' => $item->wholesale_max_price !== null ? (float) $item->wholesale_max_price : null,
                'total_qty' => $totalQty,
                'stock_value' => $stockValue,
                'is_below_reorder' => $item->reorder_level > 0 && $totalQty <= $item->reorder_level,
                'stores' => $storeRows,
                'batches' => $batchRows,
                'available_serials' => $itemSerials,
            ];
        })->all();
    }

    public function getStockLevel(string $itemCode, string $BC): array
    {
        $stock = collect($this->getInventorySnapshot($BC, $itemCode))
            ->firstWhere('item_code', $itemCode);

        if (!$stock) {
            throw (new ModelNotFoundException())->setModel(Item::class, [$itemCode]);
        }

        return $stock;
    }

    public function getReorderAlerts(string $BC): array
    {
        return collect($this->getInventorySnapshot($BC, null, true))
            ->filter(fn (array $stock) => $stock['is_below_reorder'])
            ->map(fn (array $stock) => [
                ...$stock,
                'current_stock' => $stock['total_qty'],
                'deficit' => max(0, $stock['reorder_level'] - $stock['total_qty']),
            ])
            ->values()
            ->all();
    }

    public function generateTransNo(string $prefix, string $BC): string
    {
        $date = now()->format('Ymd');
        $last = TItemMovement::where('trans_code', $prefix)
            ->where('BC', $BC)
            ->whereBetween('created_at', [today(), today()->endOfDay()])
            ->count();

        return "{$prefix}-{$BC}-{$date}-" . str_pad($last + 1, 4, '0', STR_PAD_LEFT);
    }

    public function transferStock(
        string $transNo,
        string $itemCode,
        ?string $batchNo,
        int $fromStoreId,
        int $toStoreId,
        int $qty,
        string $BC,
        string $UID,
        ?array $serialNumbers = null
    ): void {
        DB::transaction(function () use ($transNo, $itemCode, $batchNo, $fromStoreId, $toStoreId, $qty, $BC, $UID, $serialNumbers) {
            $item = $this->findBranchItem($itemCode, $BC);
            $this->findBranchStore($fromStoreId, $BC);
            $this->findBranchStore($toStoreId, $BC);
            $this->validateTrackingRequirements($item, $batchNo, $qty, $serialNumbers);

            $purchasePrice = (float) $item->standard_purchase_price;
            $salesPrice = (float) $item->standard_sales_price;
            $wholesalePrice = null;

            if ($item->is_batch) {
                $sourceBatch = ItemBatch::where('batch_no', $batchNo)
                    ->where('item_code', $itemCode)
                    ->where('store_id', $fromStoreId)
                    ->where('BC', $BC)
                    ->lockForUpdate()
                    ->firstOrFail();
                $purchasePrice = (float) $sourceBatch->purchase_price;
                $salesPrice = (float) $sourceBatch->sales_price;
                $wholesalePrice = $sourceBatch->wholesale_price !== null ? (float) $sourceBatch->wholesale_price : null;
            }

            $this->dispatchStock(
                $transNo,
                'TRF-OUT',
                $itemCode,
                $batchNo,
                $fromStoreId,
                $qty,
                $BC,
                $UID,
                $serialNumbers
            );

            $this->receiveStock(
                $transNo,
                'TRF-IN',
                $itemCode,
                $batchNo,
                $toStoreId,
                $qty,
                $purchasePrice,
                $salesPrice,
                $BC,
                $UID,
                $serialNumbers,
                $wholesalePrice
            );
        });
    }

    public function replaceReceivedSerials(
        string $transNo,
        string $transCode,
        string $itemCode,
        int $storeId,
        array $serialNumbers,
        string $BC,
        string $UID
    ): array {
        return DB::transaction(function () use ($transNo, $transCode, $itemCode, $storeId, $serialNumbers, $BC, $UID) {
            $item = $this->findBranchItem($itemCode, $BC);
            $this->findBranchStore($storeId, $BC);

            if (! $item->is_serialized) {
                throw ValidationException::withMessages([
                    'item_code' => 'Serial numbers can only be edited for serialized items.',
                ]);
            }

            $movementQty = (int) TItemMovement::query()
                ->where('trans_no', $transNo)
                ->where('trans_code', $transCode)
                ->where('item_code', $itemCode)
                ->where('store_id', $storeId)
                ->where('BC', $BC)
                ->lockForUpdate()
                ->get()
                ->sum(fn (TItemMovement $movement) => (int) $movement->qun_in);

            if ($movementQty <= 0) {
                throw ValidationException::withMessages([
                    'trans_no' => 'Inbound stock movement was not found for this branch and store.',
                ]);
            }

            $serialNumbers = collect($serialNumbers)
                ->map(fn ($serialNo) => trim((string) $serialNo))
                ->filter()
                ->values()
                ->all();

            if (count($serialNumbers) !== $movementQty) {
                throw ValidationException::withMessages([
                    'serial_numbers' => "Exactly {$movementQty} serial number(s) are required for this movement.",
                ]);
            }

            if (count(array_unique($serialNumbers)) !== $movementQty) {
                throw ValidationException::withMessages([
                    'serial_numbers' => 'Serial numbers must be unique.',
                ]);
            }

            $existingRows = TItemSerialMovement::query()
                ->where('trans_no', $transNo)
                ->where('trans_code', $transCode)
                ->where('item_code', $itemCode)
                ->where('store_id', $storeId)
                ->where('bc', $BC)
                ->where('qun_in', 1)
                ->where('qun_out', 0)
                ->lockForUpdate()
                ->get();
            $existingSerials = $existingRows->pluck('item_serial_no')->values()->all();

            if (count($existingSerials) !== $movementQty) {
                throw ValidationException::withMessages([
                    'serial_numbers' => 'The original serial movement rows do not match the received quantity.',
                ]);
            }

            foreach ($existingSerials as $serialNo) {
                if ($this->serialQuantity($itemCode, $serialNo, $BC, $storeId) < 1) {
                    throw ValidationException::withMessages([
                        'serial_numbers' => "Serial {$serialNo} is no longer available in this store and cannot be edited.",
                    ]);
                }
            }

            foreach (array_diff($serialNumbers, $existingSerials) as $serialNo) {
                if ($this->serialQuantity($itemCode, $serialNo, $BC) > 0) {
                    throw ValidationException::withMessages([
                        'serial_numbers' => "Serial {$serialNo} is already in stock.",
                    ]);
                }
            }

            TItemSerialMovement::query()
                ->whereKey($existingRows->pluck('id'))
                ->delete();

            foreach ($serialNumbers as $index => $serialNo) {
                $oldSerialNo = $existingSerials[$index] ?? null;
                if ($oldSerialNo === $serialNo) {
                    continue;
                }

                SerialEditAudit::create([
                    'source_type' => $transCode,
                    'source_no' => $transNo,
                    'item_code' => $item->item_code,
                    'store_id' => $storeId,
                    'old_serial_no' => $oldSerialNo,
                    'new_serial_no' => $serialNo,
                    'BC' => $BC,
                    'UID' => $UID,
                ]);
            }

            foreach ($serialNumbers as $serialNo) {
                TItemSerialMovement::create([
                    'trans_no' => $transNo,
                    'trans_code' => $transCode,
                    'item_code' => $item->item_code,
                    'item_description' => $item->item_description,
                    'item_serial_no' => $serialNo,
                    'qun_in' => 1,
                    'qun_out' => 0,
                    'store_id' => $storeId,
                    'dDate' => now(),
                    'bc' => $BC,
                    'UID' => $UID,
                ]);
            }

            return $serialNumbers;
        });
    }

    /**
     * Set an item's stock in one store (and batch) to a counted quantity.
     * The difference is posted as an ADJ movement and recorded in stock_adjustments.
     */
    public function adjustStock(
        string $transNo,
        string $itemCode,
        int $storeId,
        ?string $batchNo,
        int $newQty,
        int $expectedOldQty,
        string $reason,
        string $note,
        ?array $serialNumbers,
        string $BC,
        string $UID
    ): StockAdjustment {
        return DB::transaction(function () use ($transNo, $itemCode, $storeId, $batchNo, $newQty, $expectedOldQty, $reason, $note, $serialNumbers, $BC, $UID) {
            $item = $this->findBranchItem($itemCode, $BC);
            $this->findBranchStore($storeId, $BC);

            if ($newQty < 0) {
                throw new \InvalidArgumentException('Counted quantity cannot be negative.');
            }

            $batch = null;
            if ($item->is_batch) {
                if (blank($batchNo)) {
                    throw new \InvalidArgumentException('A batch number is required for batch-tracked items.');
                }

                $batch = ItemBatch::where('batch_no', $batchNo)
                    ->where('item_code', $itemCode)
                    ->where('store_id', $storeId)
                    ->where('BC', $BC)
                    ->lockForUpdate()
                    ->first();

                if (!$batch) {
                    throw new \RuntimeException("Batch {$batchNo} was not found in the selected store.");
                }

                $currentQty = (int) $batch->qty_in_hand;
            } else {
                $currentQty = $this->storeQuantity($itemCode, $storeId, $BC);
            }

            if ($currentQty !== $expectedOldQty) {
                throw new \RuntimeException("Stock changed since you loaded it (now {$currentQty}). Please reload and try again.");
            }

            $diff = $newQty - $currentQty;
            if ($diff === 0) {
                throw new \InvalidArgumentException('Counted quantity is the same as current stock. Nothing to adjust.');
            }

            $serialNumbers = $item->is_serialized ? array_values($serialNumbers ?? []) : null;

            if ($diff > 0) {
                $this->receiveStock(
                    $transNo,
                    'ADJ',
                    $itemCode,
                    $batchNo,
                    $storeId,
                    $diff,
                    (float) ($batch?->purchase_price ?? $item->standard_purchase_price ?? 0),
                    (float) ($batch?->sales_price ?? $item->standard_sales_price ?? 0),
                    $BC,
                    $UID,
                    $serialNumbers
                );
            } else {
                $this->dispatchStock(
                    $transNo,
                    'ADJ',
                    $itemCode,
                    $batchNo,
                    $storeId,
                    abs($diff),
                    $BC,
                    $UID,
                    $serialNumbers
                );
            }

            return StockAdjustment::create([
                'trans_no' => $transNo,
                'item_code' => $itemCode,
                'store_id' => $storeId,
                'batch_no' => $item->is_batch ? $batchNo : null,
                'old_qty' => $currentQty,
                'new_qty' => $newQty,
                'diff_qty' => $diff,
                'reason' => $reason,
                'note' => $note,
                'serial_numbers' => $serialNumbers ?: null,
                'BC' => $BC,
                'UID' => $UID,
            ]);
        });
    }

    private function findBranchItem(string $itemCode, string $BC): Item
    {
        return Item::where('item_code', $itemCode)
            ->where('BC', $BC)
            ->lockForUpdate()
            ->firstOrFail();
    }

    private function findBranchStore(int $storeId, string $BC): Store
    {
        return Store::whereKey($storeId)
            ->where('BC', $BC)
            ->firstOrFail();
    }

    private function validateTrackingRequirements(
        Item $item,
        ?string $batchNo,
        int $qty,
        ?array $serialNumbers
    ): void {
        if ($item->is_batch && blank($batchNo)) {
            throw new \InvalidArgumentException('A batch number is required for batch-tracked items.');
        }

        if (!$item->is_batch && filled($batchNo)) {
            throw new \InvalidArgumentException('Batch numbers can only be used with batch-tracked items.');
        }

        if ($item->is_serialized) {
            if (count($serialNumbers ?? []) !== $qty) {
                throw new \InvalidArgumentException('The number of serial numbers must match the quantity.');
            }

            if (count(array_unique($serialNumbers ?? [])) !== $qty) {
                throw new \InvalidArgumentException('Serial numbers must be unique.');
            }
        } elseif (!empty($serialNumbers)) {
            throw new \InvalidArgumentException('Serial numbers can only be used with serialized items.');
        }
    }

    private function storeQuantity(string $itemCode, int $storeId, string $BC): int
    {
        return (int) TItemMovement::where('item_code', $itemCode)
            ->where('store_id', $storeId)
            ->where('BC', $BC)
            ->lockForUpdate()
            ->get()
            ->sum(fn (TItemMovement $movement) => $movement->qun_in - $movement->qun_out);
    }

    private function serialQuantity(string $itemCode, string $serialNo, string $BC, ?int $storeId = null): int
    {
        return (int) TItemSerialMovement::where('item_code', $itemCode)
            ->where('item_serial_no', $serialNo)
            ->where('bc', $BC)
            ->when($storeId, fn ($query) => $query->where('store_id', $storeId))
            ->get()
            ->sum(fn (TItemSerialMovement $movement) => $movement->qun_in - $movement->qun_out);
    }

    private function recordMovement(
        string $transNo,
        string $transCode,
        Item $item,
        ?string $batchNo,
        int $storeId,
        int $qtyIn,
        int $qtyOut,
        string $BC,
        string $UID,
        ?array $serialNumbers
    ): void {
        TItemMovement::create([
            'trans_no' => $transNo,
            'dDate' => now(),
            'trans_code' => $transCode,
            'item_code' => $item->item_code,
            'batch_no' => $batchNo,
            'store_id' => $storeId,
            'qun_in' => $qtyIn,
            'qun_out' => $qtyOut,
            'BC' => $BC,
            'UID' => $UID,
        ]);

        foreach ($serialNumbers ?? [] as $serialNo) {
            TItemSerialMovement::create([
                'trans_no' => $transNo,
                'trans_code' => $transCode,
                'item_code' => $item->item_code,
                'item_description' => $item->item_description,
                'item_serial_no' => $serialNo,
                'qun_in' => $qtyIn > 0 ? 1 : 0,
                'qun_out' => $qtyOut > 0 ? 1 : 0,
                'store_id' => $storeId,
                'dDate' => now(),
                'bc' => $BC,
                'UID' => $UID,
            ]);
        }
    }
}
