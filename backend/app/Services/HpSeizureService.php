<?php

namespace App\Services;

use App\Models\HpSeizure;
use App\Models\HpSeizureDetail;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\MCollector;
use App\Models\MGuarantor;
use App\Models\Store;
use App\Models\THirePurchaseDetail;
use App\Models\THirePurchaseSum;
use App\Models\TCustomerAccountTrance;
use App\Models\TInstalment;
use App\Models\TItemSerialMovement;
use App\Models\User;
use App\Support\DayEnd;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * HP seizure (repossession) workflow:
 *  1. issueOrder  - a seizing order is printed for an agreement in arrears; the agreement stays
 *                   active so the customer can still settle.
 *  2. collect     - the goods are brought back to the shop: received into stock at the value
 *                   staff enter (a fresh batch for batch items, so they resell at the new price),
 *                   the unpaid balance is written off and the agreement is closed as "seized".
 *  or cancelOrder - the customer settled; the order is cancelled.
 */
class HpSeizureService
{
    public function __construct(
        private readonly HPService $hpService,
        private readonly StockService $stockService,
        private readonly AccountingService $accountingService,
        private readonly WarrantyService $warrantyService,
        private readonly ReminderLetterService $reminderLetters,
        private readonly SeizedStockService $seizedStock,
        private readonly PriceRevisionService $priceRevisions
    ) {}

    public function list(User $user, array $filters = []): array
    {
        $search = mb_strtolower(trim((string) ($filters['search'] ?? '')));

        $seizures = HpSeizure::query()
            ->where('BC', $user->BC)
            ->whereIn('status', [HpSeizure::STATUS_ORDERED, HpSeizure::STATUS_COLLECTED])
            ->with(['details', 'store:id,name', 'agreement:id,invoice_no,status,outstanding_amount,down_payment_outstanding,customer_phone,customer_nic,customer_address'])
            ->when($search !== '', function ($query) use ($search) {
                $query->where(function ($nested) use ($search) {
                    $nested->where('seizure_no', 'like', "%{$search}%")
                        ->orWhere('invoice_no', 'like', "%{$search}%")
                        ->orWhere('agreement_no', 'like', "%{$search}%")
                        ->orWhere('customer_name', 'like', "%{$search}%")
                        ->orWhere('customer_code', 'like', "%{$search}%");
                });
            })
            ->orderByDesc('id')
            ->get();

        $orders = $seizures->where('status', HpSeizure::STATUS_ORDERED)->values();
        $seized = $seizures->where('status', HpSeizure::STATUS_COLLECTED)->values();
        $this->attachStockStatus($seized, $user);
        $this->attachCurrentPrices($seizures, $user);

        $openInvoices = HpSeizure::query()
            ->where('BC', $user->BC)
            ->where('status', HpSeizure::STATUS_ORDERED)
            ->pluck('invoice_no')
            ->flip();
        $candidates = collect($this->reminderLetters->arrearsList($user->BC, ['search' => $search])['rows'])
            ->reject(fn (array $row) => $openInvoices->has($row['invoice_no']))
            ->values();

        return [
            'candidates' => $candidates,
            'orders' => $orders,
            'seized' => $seized,
            // Collection needs a store; the Stores module may not be granted to this role.
            'stores' => Store::query()->where('BC', $user->BC)->orderBy('name')->get(['id', 'name']),
            'summary' => [
                'candidates' => $candidates->count(),
                'seizure_ready' => $candidates->whereIn('status', ['seizure_ready', 'seizure_issued'])->count(),
                'orders' => $orders->count(),
                'orders_outstanding' => round((float) $orders->sum(fn (HpSeizure $seizure) => (float) ($seizure->agreement->outstanding_amount ?? 0) + (float) ($seizure->agreement->down_payment_outstanding ?? 0)), 2),
                'seized' => $seized->count(),
                'seized_in_stock' => $seized->filter(fn (HpSeizure $seizure) => in_array($seizure->getAttribute('stock_status'), [SeizedStockService::STATUS_IN_STOCK, SeizedStockService::STATUS_PARTLY_SOLD], true))->count(),
                'written_off' => round((float) $seized->sum('written_off_amount'), 2),
            ],
        ];
    }

    public function show(string $seizureNo, User $user): HpSeizure
    {
        $seizure = $this->find($seizureNo, $user)->load(['details', 'store:id,name', 'agreement']);
        $this->attachStockStatus(collect([$seizure]), $user);
        $this->attachCurrentPrices(collect([$seizure]), $user);
        if ($seizure->status === HpSeizure::STATUS_ORDERED && $seizure->agreement) {
            // Not collected yet: the agreement's figures as they stand today.
            $seizure->setAttribute('financials', $this->seizedStock->agreementFinancials($seizure->agreement));
        }

        return $seizure;
    }

    public function issueOrder(int $agreementId, array $data, User $user): HpSeizure
    {
        return DB::transaction(function () use ($agreementId, $data, $user) {
            $agreement = THirePurchaseSum::query()
                ->whereKey($agreementId)
                ->where('BC', $user->BC)
                ->with('details')
                ->lockForUpdate()
                ->firstOrFail();

            return $this->createOrder($agreement, $data, $user);
        });
    }

    /**
     * Called when stage 4 (Seizing Order) is recorded as printed on the Reminder Letters page,
     * so that agreement also shows on the Seizing Orders list. Returns null when one is already open.
     */
    public function issueOrderFromReminderLetter(string $invoiceNo, float $arrears, User $user): ?HpSeizure
    {
        $agreement = THirePurchaseSum::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $invoiceNo)
            ->with('details')
            ->lockForUpdate()
            ->first();
        if (! $agreement || $agreement->status !== 'active' || $this->openOrderNo($agreement, $user)) {
            return null;
        }

        return $this->createOrder($agreement, [
            'order_date' => today()->toDateString(),
            'reason' => 'Seizing order printed from Reminder Letters. Arrears Rs. '.number_format($arrears, 2).'.',
        ], $user);
    }

    public function cancelOrder(string $seizureNo, array $data, User $user): HpSeizure
    {
        return DB::transaction(function () use ($seizureNo, $data, $user) {
            $seizure = $this->find($seizureNo, $user, true);
            if ($seizure->status !== HpSeizure::STATUS_ORDERED) {
                throw ValidationException::withMessages(['seizure' => "Seizing order {$seizureNo} is already {$seizure->status}."]);
            }

            $seizure->update([
                'status' => HpSeizure::STATUS_CANCELLED,
                'cancelled_date' => today()->toDateString(),
                'cancel_reason' => $data['reason'],
                'UID' => $user->username,
            ]);

            $agreement = $seizure->agreement()->where('BC', $user->BC)->first();
            if ($agreement) {
                $this->hpService->recordHistory(
                    $agreement,
                    'seizure_cancelled',
                    $agreement->status,
                    $agreement->status,
                    "Seizing order {$seizureNo} cancelled. Reason: {$data['reason']}",
                    today()->toDateString(),
                    $user
                );
            }

            return $seizure->load('details');
        });
    }

    /**
     * The goods are back in the shop: receive them into stock at the re-entered values,
     * write off the unpaid balance and close the agreement as "seized".
     *
     * $data['items'] is keyed by seizure detail id with per-unit purchase_value and resale_price.
     */
    public function collect(string $seizureNo, array $data, User $user): HpSeizure
    {
        return DB::transaction(function () use ($seizureNo, $data, $user) {
            $seizure = $this->find($seizureNo, $user, true);
            if ($seizure->status !== HpSeizure::STATUS_ORDERED) {
                throw ValidationException::withMessages(['seizure' => "Seizing order {$seizureNo} is already {$seizure->status}."]);
            }
            DayEnd::assertOpenOrOverride($data['collected_date'], $user, false);

            $agreement = THirePurchaseSum::query()
                ->where('BC', $user->BC)
                ->where('invoice_no', $seizure->invoice_no)
                ->with('details')
                ->lockForUpdate()
                ->firstOrFail();
            if ($agreement->status !== 'active') {
                throw ValidationException::withMessages(['seizure' => "The agreement is {$agreement->status}; only active agreements can be seized. Cancel this order instead."]);
            }

            $store = Store::query()->whereKey($data['store_id'])->where('BC', $user->BC)->firstOrFail();
            $values = collect($data['items'] ?? [])->keyBy(fn (array $row) => (int) $row['id']);
            $details = $seizure->details()->get();
            $items = Item::query()
                ->where('BC', $user->BC)
                ->whereIn('item_code', $details->pluck('item_code'))
                ->get()
                ->keyBy('item_code');

            $purchaseTotal = 0.0;
            $resaleTotal = 0.0;
            foreach ($details as $index => $detail) {
                $row = $values->get($detail->id);
                if (! $row) {
                    throw ValidationException::withMessages(['items' => "Enter the value of {$detail->item_code}."]);
                }
                $hpDetail = $agreement->details->firstWhere('id', $detail->hp_detail_id);
                $qty = $hpDetail ? (int) $hpDetail->qty - (int) $hpDetail->returned_qty : (int) $detail->qty;
                if ($qty <= 0) {
                    continue;
                }

                $item = $items->get($detail->item_code);
                if (! $item) {
                    throw ValidationException::withMessages(['items' => "Item {$detail->item_code} is not available in this branch."]);
                }
                $purchaseValue = round((float) $row['purchase_value'], 2);
                $resalePrice = round((float) $row['resale_price'], 2);
                // A fresh batch keeps the seized unit apart so it resells at its own price.
                $newBatch = $item->is_batch ? 'SZ-'.$seizure->seizure_no.'-'.($index + 1) : null;
                $serials = $this->collectSerials($item, $detail, $qty, $row);

                try {
                    $this->stockService->receiveStock(
                        $seizure->seizure_no,
                        'HP-SEIZE',
                        $detail->item_code,
                        $newBatch,
                        $store->id,
                        $qty,
                        $purchaseValue,
                        $resalePrice,
                        $user->BC,
                        $user->username,
                        $serials
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages(['items' => "{$detail->item_code}: {$exception->getMessage()}"]);
                }

                $this->warrantyService->recordReturn(
                    $agreement->invoice_no,
                    $item,
                    $detail->original_batch_no,
                    $qty,
                    $serials,
                    $user->BC,
                    $user->username
                );

                $detail->update([
                    'qty' => $qty,
                    'serial_numbers' => $serials,
                    'new_batch_no' => $newBatch,
                    'purchase_value' => $purchaseValue,
                    'resale_price' => $resalePrice,
                    'condition_note' => $row['condition_note'] ?? null,
                    'UID' => $user->username,
                ]);
                $hpDetail?->update(['returned_qty' => $hpDetail->qty]);

                $purchaseTotal = round($purchaseTotal + $purchaseValue * $qty, 2);
                $resaleTotal = round($resaleTotal + $resalePrice * $qty, 2);
            }

            $outstanding = round((float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding, 2);
            $writeOff = round($outstanding - $purchaseTotal, 2);
            // Frozen before the unpaid instalments are cancelled below.
            $snapshot = $this->seizedStock->agreementFinancials($agreement);
            if ($outstanding > 0 || $purchaseTotal > 0) {
                $this->accountingService->postJournal('HP_SEIZURE', $seizure->seizure_no, $data['collected_date'], [
                    ['account' => AccountingService::INVENTORY, 'debit' => $purchaseTotal],
                    // The part of the balance the goods do not cover is written off (a gain when they cover more).
                    ['account' => AccountingService::SALES_DISCOUNT, 'debit' => max(0, $writeOff), 'credit' => max(0, -$writeOff)],
                    ['account' => AccountingService::HP_RECEIVABLE, 'credit' => $outstanding],
                ], $user);
            }
            if ($outstanding > 0) {
                TCustomerAccountTrance::record(
                    $seizure->seizure_no,
                    $agreement->customer_code,
                    0,
                    $outstanding,
                    'HP_SEIZURE',
                    $data['collected_date'],
                    $user
                );
            }

            TInstalment::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->whereIn('status', ['pending', 'partial'])
                ->update(['balance_amount' => 0, 'status' => 'cancelled', 'UID' => $user->username]);
            $agreement->update([
                'status' => 'seized',
                'outstanding_amount' => 0,
                'down_payment_outstanding' => 0,
                'completed_at' => now(),
                'UID' => $user->username,
            ]);

            $seizure->update([
                'status' => HpSeizure::STATUS_COLLECTED,
                'collected_date' => $data['collected_date'],
                'store_id' => $store->id,
                'outstanding_at_seizure' => $outstanding,
                'purchase_value_total' => $purchaseTotal,
                'resale_value_total' => $resaleTotal,
                'written_off_amount' => max(0, $writeOff),
                'agreement_snapshot' => $snapshot,
                'collection_note' => $data['collection_note'] ?? null,
                'UID' => $user->username,
            ]);

            $this->hpService->recordHistory(
                $agreement,
                'agreement_seized',
                'active',
                'seized',
                "Goods collected under {$seizure->seizure_no} into {$store->name}, re-valued at "
                    .number_format($purchaseTotal, 2).' (resale '.number_format($resaleTotal, 2).'). Balance '
                    .number_format($outstanding, 2).' closed, '.number_format(max(0, $writeOff), 2).' written off.',
                $data['collected_date'],
                $user
            );

            return $this->show($seizure->seizure_no, $user);
        });
    }

    /** Everything the seizing order print needs. */
    public function printData(string $seizureNo, User $user): array
    {
        $seizure = $this->find($seizureNo, $user)->load('details');
        if ($seizure->is_opening) {
            throw ValidationException::withMessages(['seizure' => 'These goods were seized in the old system; there is no seizing order to print.']);
        }
        $agreement = THirePurchaseSum::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $seizure->invoice_no)
            ->firstOrFail();
        $guarantors = MGuarantor::query()
            ->where('BC', $user->BC)
            ->whereIn('Code', array_filter([$agreement->guarantor_1_code, $agreement->guarantor_2_code]))
            ->get(['Code', 'name', 'NIC', 'phone', 'address']);
        ['company' => $company, 'branch' => $branch] = $this->reminderLetters->letterhead($user->BC);
        $arrears = collect($this->reminderLetters->arrearsList($user->BC)['rows'])->firstWhere('invoice_no', $agreement->invoice_no);

        return [
            'seizure' => $seizure,
            'agreement' => $agreement->only([
                'id', 'invoice_no', 'agreement_no', 'invoice_date', 'customer_code', 'customer_name', 'customer_nic',
                'customer_phone', 'customer_address', 'contract_amount', 'paid_amount', 'outstanding_amount',
                'down_payment_outstanding', 'instalment', 'status',
            ]),
            'arrears' => $arrears ? [
                'overdue_installments' => $arrears['overdue_installments'],
                'arrears_amount' => $arrears['arrears_amount'],
                'penalty_amount' => $arrears['penalty_amount'],
                'oldest_due_date' => $arrears['oldest_due_date'],
                'days_overdue' => $arrears['days_overdue'],
            ] : null,
            'guarantors' => $guarantors,
            'company' => $company,
            'branch' => $branch,
        ];
    }

    public function markPrinted(string $seizureNo, User $user): HpSeizure
    {
        $seizure = $this->find($seizureNo, $user);
        $seizure->increment('print_count');

        return $seizure->refresh();
    }

    private function createOrder(THirePurchaseSum $agreement, array $data, User $user): HpSeizure
    {
        if ($agreement->status !== 'active') {
            throw ValidationException::withMessages(['agreement' => "The agreement is {$agreement->status}; only active agreements can be seized."]);
        }
        $open = $this->openOrderNo($agreement, $user);
        if ($open) {
            throw ValidationException::withMessages(['agreement' => "Seizing order {$open} is already open for this agreement."]);
        }

        $outstanding = round((float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding, 2);
        // The collector's name is copied onto the order so prints and history survive later edits.
        $collector = ! empty($data['collector_id']) ? MCollector::where('BC', $user->BC)->find($data['collector_id']) : null;
        $seizureNo = $this->hpService->nextNumber('HPS', $user->BC, HpSeizure::class, 'seizure_no');
        $seizure = HpSeizure::create([
            'seizure_no' => $seizureNo,
            'invoice_no' => $agreement->invoice_no,
            'agreement_no' => $agreement->agreement_no,
            'customer_code' => $agreement->customer_code,
            'customer_name' => $agreement->customer_name,
            'order_date' => $data['order_date'],
            'reason' => $data['reason'] ?? null,
            'collector_id' => $collector?->id,
            'collector_name' => $collector?->name ?? ($data['collector_name'] ?? null),
            'status' => HpSeizure::STATUS_ORDERED,
            'outstanding_at_order' => $outstanding,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);

        $agreement->details
            ->filter(fn (THirePurchaseDetail $detail) => (int) $detail->qty - (int) $detail->returned_qty > 0)
            ->each(fn (THirePurchaseDetail $detail) => HpSeizureDetail::create([
                'seizure_no' => $seizureNo,
                'hp_detail_id' => $detail->id,
                'item_code' => $detail->item_code,
                'item_description' => $detail->item_description,
                'original_batch_no' => $detail->batch_no,
                'serial_numbers' => $detail->serial_numbers ?? [],
                'qty' => (int) $detail->qty - (int) $detail->returned_qty,
                'original_unit_price' => $detail->unit_price,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]));

        $this->hpService->recordHistory(
            $agreement,
            'seizure_ordered',
            $agreement->status,
            $agreement->status,
            "Seizing order {$seizureNo} issued. Outstanding ".number_format($outstanding, 2).'.'
                .(! empty($data['reason']) ? " Reason: {$data['reason']}" : ''),
            $data['order_date'],
            $user
        );

        return $seizure->load('details');
    }

    /**
     * Serial numbers the seized units go back into stock with. Agreements entered without serials
     * (e.g. opening agreements) have none on record, so staff enter the missing ones at collection.
     */
    private function collectSerials(Item $item, HpSeizureDetail $detail, int $qty, array $row): array
    {
        $known = array_values(array_filter($detail->serial_numbers ?? [], 'filled'));
        if (! $item->is_serialized) {
            return $known;
        }
        if (count($known) >= $qty) {
            return array_slice($known, 0, $qty);
        }

        $missing = $qty - count($known);
        $entered = collect($row['serial_numbers'] ?? [])
            ->map(fn ($serial) => trim((string) $serial))
            ->filter()
            ->values();
        $label = $detail->item_description ?: $detail->item_code;
        if ($entered->count() !== $missing) {
            throw ValidationException::withMessages([
                'items' => "{$label} has no serial number on record: enter {$missing} serial number(s) for the unit(s) collected.",
            ]);
        }
        $serials = array_merge($known, $entered->all());
        if (count(array_unique($serials)) !== count($serials)) {
            throw ValidationException::withMessages(['items' => "{$label}: the same serial number is entered twice."]);
        }

        return $serials;
    }

    private function openOrderNo(THirePurchaseSum $agreement, User $user): ?string
    {
        return HpSeizure::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $agreement->invoice_no)
            ->where('status', HpSeizure::STATUS_ORDERED)
            ->value('seizure_no');
    }

    private function find(string $seizureNo, User $user, bool $lock = false): HpSeizure
    {
        return HpSeizure::query()
            ->where('BC', $user->BC)
            ->where('seizure_no', $seizureNo)
            ->when($lock, fn ($query) => $query->lockForUpdate())
            ->firstOrFail();
    }

    /**
     * Changes the resale price of a seized line still in stock. For batch items the seized batch's
     * sales price changes too, so the sale screens pick it up.
     */
    public function updateResalePrice(string $seizureNo, int $detailId, float $price, User $user): HpSeizure
    {
        return DB::transaction(function () use ($seizureNo, $detailId, $price, $user) {
            $seizure = $this->find($seizureNo, $user, true);
            if ($seizure->status !== HpSeizure::STATUS_COLLECTED) {
                throw ValidationException::withMessages(['seizure' => "Seizing order {$seizureNo} is not collected yet."]);
            }
            $detail = $seizure->details()->whereKey($detailId)->lockForUpdate()->firstOrFail();
            $state = $this->seizedStock->stockByDetail($user->BC, collect([$detail]))[$detail->id] ?? null;
            if (! $state || $state['qty_in_stock'] <= 0) {
                throw ValidationException::withMessages(['resale_price' => "{$detail->item_code} from {$seizureNo} is already sold."]);
            }

            $price = round($price, 2);
            $oldPrice = round((float) $detail->resale_price, 2);
            $detail->update(['resale_price' => $price, 'UID' => $user->username]);

            if ($detail->new_batch_no) {
                $batches = ItemBatch::query()
                    ->where('BC', $user->BC)
                    ->where('item_code', $detail->item_code)
                    ->where('batch_no', $detail->new_batch_no)
                    ->lockForUpdate()
                    ->get();
                foreach ($batches as $batch) {
                    $oldPurchase = (float) $batch->purchase_price;
                    $oldSales = (float) $batch->sales_price;
                    $batch->update(['sales_price' => $price, 'UID' => $user->username]);
                    $this->priceRevisions->recordStockPriceChange($batch, $oldPurchase, $oldSales, 'HP-SEIZE-PRICE', $seizureNo, $user->username);
                }
            }

            $seizure->update([
                'resale_value_total' => round($seizure->details()->get()->sum(fn (HpSeizureDetail $line) => (float) $line->resale_price * (int) $line->qty), 2),
                'UID' => $user->username,
            ]);

            $agreement = $seizure->agreement()->where('BC', $user->BC)->first();
            if ($agreement) {
                $this->hpService->recordHistory(
                    $agreement,
                    'seized_price_changed',
                    $agreement->status,
                    $agreement->status,
                    "Resale price of {$detail->item_code} ({$seizureNo}) changed from ".number_format($oldPrice, 2).' to '.number_format($price, 2).'.',
                    today()->toDateString(),
                    $user
                );
            }

            return $this->show($seizureNo, $user);
        });
    }

    /**
     * The item's prices today, for comparing with the seized unit's values: the item master prices,
     * and for batch items every batch in stock (seized batches flagged) with its own prices.
     */
    private function attachCurrentPrices(Collection $seizures, User $user): void
    {
        $details = $seizures->flatMap(fn (HpSeizure $seizure) => $seizure->details);
        if ($details->isEmpty()) {
            return;
        }
        $codes = $details->pluck('item_code')->unique();
        $items = Item::query()
            ->where('BC', $user->BC)
            ->whereIn('item_code', $codes)
            ->get(['item_code', 'is_batch', 'is_serialized', 'standard_purchase_price', 'standard_sales_price'])
            ->keyBy('item_code');
        $seizedBatches = HpSeizureDetail::query()
            ->where('BC', $user->BC)
            ->whereIn('item_code', $codes)
            ->whereNotNull('new_batch_no')
            ->get(['item_code', 'new_batch_no', 'seizure_no'])
            ->mapWithKeys(fn (HpSeizureDetail $detail) => [$detail->item_code.'|'.$detail->new_batch_no => $detail->seizure_no]);
        $batches = ItemBatch::query()
            ->where('BC', $user->BC)
            ->whereIn('item_code', $codes)
            ->where('qty_in_hand', '>', 0)
            ->with('store:id,name')
            ->orderBy('id')
            ->get(['id', 'item_code', 'batch_no', 'store_id', 'purchase_price', 'sales_price', 'qty_in_hand'])
            ->groupBy('item_code');

        $prices = $items->map(fn (Item $item) => [
            'is_batch' => (bool) $item->is_batch,
            'is_serialized' => (bool) $item->is_serialized,
            'standard_purchase_price' => round((float) $item->standard_purchase_price, 2),
            'standard_sales_price' => round((float) $item->standard_sales_price, 2),
            'batches' => $item->is_batch
                ? $batches->get($item->item_code, collect())->map(fn (ItemBatch $batch) => [
                    'batch_no' => $batch->batch_no,
                    'store_name' => $batch->store?->name,
                    'purchase_price' => round((float) $batch->purchase_price, 2),
                    'sales_price' => round((float) $batch->sales_price, 2),
                    'qty_in_hand' => (int) $batch->qty_in_hand,
                    'seizure_no' => $seizedBatches[$batch->item_code.'|'.$batch->batch_no] ?? null,
                ])->values()->all()
                : [],
        ]);

        foreach ($details as $detail) {
            $detail->setAttribute('current_prices', $prices->get($detail->item_code));
        }
    }

    /**
     * Whether collected goods are still in the shop ("in_stock", "partly_sold" or "sold"),
     * the units left, the invoices they were sold on and the agreement figures.
     */
    private function attachStockStatus(Collection $seizures, User $user): void
    {
        $collected = $seizures->filter(fn (HpSeizure $seizure) => $seizure->status === HpSeizure::STATUS_COLLECTED);
        if ($collected->isEmpty()) {
            return;
        }
        $stock = $this->seizedStock->stockByDetail($user->BC, $collected->flatMap(fn (HpSeizure $seizure) => $seizure->details));
        $financials = $this->seizedStock->financialsFor($user->BC, $collected);

        foreach ($collected as $seizure) {
            $statuses = [];
            foreach ($seizure->details as $detail) {
                $state = $stock[$detail->id] ?? ['qty_in_stock' => 0, 'status' => SeizedStockService::STATUS_SOLD, 'serials' => []];
                $detail->setAttribute('stock_status', $state['status']);
                $detail->setAttribute('qty_in_stock', $state['qty_in_stock']);
                $detail->setAttribute('serials_in_stock', collect($state['serials'])->pluck('serial_no')->unique()->values()->all());
                $detail->setAttribute('sold_on', collect($detail->sold_invoices ?? [])
                    ->groupBy(fn (array $entry) => $entry['ref'] ?? $entry['doc'])
                    ->map(fn (Collection $entries, string $doc) => [
                        'doc' => $doc,
                        'type' => $entries->first()['type'] ?? null,
                        'date' => $entries->first()['date'] ?? null,
                        'qty' => (int) $entries->sum('qty'),
                    ])
                    ->filter(fn (array $row) => $row['qty'] > 0)
                    ->values()
                    ->all());
                $statuses[] = $state['status'];
            }
            $statuses = collect($statuses);
            $seizure->setAttribute('stock_status', match (true) {
                $statuses->isEmpty(), $statuses->every(fn ($status) => $status === SeizedStockService::STATUS_SOLD) => SeizedStockService::STATUS_SOLD,
                $statuses->every(fn ($status) => $status === SeizedStockService::STATUS_IN_STOCK) => SeizedStockService::STATUS_IN_STOCK,
                default => SeizedStockService::STATUS_PARTLY_SOLD,
            });
            $seizure->setAttribute('financials', $financials[$seizure->seizure_no] ?? null);
        }
    }
}
