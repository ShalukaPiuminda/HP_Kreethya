<?php

namespace App\Services;

use App\Models\HpSeizure;
use App\Models\HpSeizureDetail;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\MGuarantor;
use App\Models\Store;
use App\Models\THirePurchaseDetail;
use App\Models\THirePurchaseSum;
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
        private readonly ReminderLetterService $reminderLetters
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
                'seized_in_stock' => $seized->filter(fn (HpSeizure $seizure) => $seizure->getAttribute('stock_status') === 'in_stock')->count(),
                'written_off' => round((float) $seized->sum('written_off_amount'), 2),
            ],
        ];
    }

    public function show(string $seizureNo, User $user): HpSeizure
    {
        $seizure = $this->find($seizureNo, $user)->load(['details', 'store:id,name', 'agreement']);
        $this->attachStockStatus(collect([$seizure]), $user);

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
                $serials = $detail->serial_numbers ?? [];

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
            if ($outstanding > 0 || $purchaseTotal > 0) {
                $this->accountingService->postJournal('HP_SEIZURE', $seizure->seizure_no, $data['collected_date'], [
                    ['account' => AccountingService::INVENTORY, 'debit' => $purchaseTotal],
                    // The part of the balance the goods do not cover is written off (a gain when they cover more).
                    ['account' => AccountingService::SALES_DISCOUNT, 'debit' => max(0, $writeOff), 'credit' => max(0, -$writeOff)],
                    ['account' => AccountingService::HP_RECEIVABLE, 'credit' => $outstanding],
                ], $user);
            }
            if ($outstanding > 0) {
                $this->hpService->recordCustomerLedger(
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
        $seizureNo = $this->hpService->nextNumber('HPS', $user->BC, HpSeizure::class, 'seizure_no');
        $seizure = HpSeizure::create([
            'seizure_no' => $seizureNo,
            'invoice_no' => $agreement->invoice_no,
            'agreement_no' => $agreement->agreement_no,
            'customer_code' => $agreement->customer_code,
            'customer_name' => $agreement->customer_name,
            'order_date' => $data['order_date'],
            'reason' => $data['reason'] ?? null,
            'collector_name' => $data['collector_name'] ?? null,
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
     * Whether collected goods are still in the shop: "in_stock", "sold" or "untracked"
     * (plain items without a batch or serial cannot be told apart from other stock).
     */
    private function attachStockStatus(Collection $seizures, User $user): void
    {
        $items = Item::query()
            ->where('BC', $user->BC)
            ->whereIn('item_code', $seizures->flatMap(fn (HpSeizure $seizure) => $seizure->details->pluck('item_code'))->unique())
            ->get(['item_code', 'is_batch', 'is_serialized'])
            ->keyBy('item_code');

        foreach ($seizures as $seizure) {
            if ($seizure->status !== HpSeizure::STATUS_COLLECTED) {
                continue;
            }
            $statuses = [];
            foreach ($seizure->details as $detail) {
                $item = $items->get($detail->item_code);
                $inStock = null;
                if ($item?->is_serialized && ! empty($detail->serial_numbers)) {
                    $inStock = TItemSerialMovement::query()
                        ->where('bc', $user->BC)
                        ->where('item_code', $detail->item_code)
                        ->whereIn('item_serial_no', $detail->serial_numbers)
                        ->get(['qun_in', 'qun_out'])
                        ->sum(fn ($movement) => $movement->qun_in - $movement->qun_out);
                } elseif ($detail->new_batch_no) {
                    $inStock = (int) ItemBatch::query()
                        ->where('BC', $user->BC)
                        ->where('item_code', $detail->item_code)
                        ->where('batch_no', $detail->new_batch_no)
                        ->sum('qty_in_hand');
                }
                $status = $inStock === null ? 'untracked' : ($inStock > 0 ? 'in_stock' : 'sold');
                $detail->setAttribute('stock_status', $status);
                $detail->setAttribute('qty_in_stock', $inStock);
                $statuses[] = $status;
            }
            $seizure->setAttribute('stock_status', match (true) {
                in_array('in_stock', $statuses, true) => 'in_stock',
                $statuses !== [] && collect($statuses)->every(fn ($status) => $status === 'sold') => 'sold',
                default => 'untracked',
            });
        }
    }
}
