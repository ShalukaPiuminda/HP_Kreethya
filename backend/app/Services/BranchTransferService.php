<?php

namespace App\Services;

use App\Models\BranchDel;
use App\Models\BranchTransfer;
use App\Models\BranchTransferLine;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Store;
use App\Models\TItemMovement;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Stock moved between branches in two steps.
 *
 *  send     (source branch)  stock leaves the source store        Dr 1205 Stock in Transit / Cr 1201 Inventory
 *  receive  (target branch)  stock enters a target store          source: Dr 1206 Inter-branch / Cr 1205
 *                                                                 target: Dr 1201 Inventory    / Cr 1206
 *  cancel   (source branch)  or reject (target branch) while in transit: stock goes back to the
 *           source store                                          Dr 1201 / Cr 1205
 *
 * Each branch's books balance on their own, and 1206 nets to zero across branches.
 */
class BranchTransferService
{
    public function __construct(
        private StockService $stockService,
        private AccountingService $accountingService
    ) {
    }

    /**
     * @param  array{to_bc: string, from_store_id: int, transfer_date?: string, note?: ?string, lines: array<int, array{item_code: string, batch_no?: ?string, qty: int, serial_numbers?: ?array}>}  $data
     */
    public function send(array $data, User $user): BranchTransfer
    {
        $fromBc = $user->BC;
        $toBc = (string) $data['to_bc'];

        if ($toBc === $fromBc) {
            throw ValidationException::withMessages(['to_bc' => 'Choose another branch to send the stock to.']);
        }

        $target = BranchDel::query()->where('bccode', $toBc)->first();
        if (! $target || $target->is_active === false) {
            throw ValidationException::withMessages(['to_bc' => 'The receiving branch does not exist or is inactive.']);
        }

        $fromStore = Store::query()->whereKey($data['from_store_id'])->where('BC', $fromBc)->first();
        if (! $fromStore) {
            throw ValidationException::withMessages(['from_store_id' => 'Choose a store of your branch.']);
        }

        return DB::transaction(function () use ($data, $user, $fromBc, $toBc, $fromStore) {
            $transferNo = $this->nextNumber($fromBc);
            $date = $data['transfer_date'] ?? now()->toDateString();

            $transfer = BranchTransfer::create([
                'transfer_no' => $transferNo,
                'transfer_date' => $date,
                'from_bc' => $fromBc,
                'to_bc' => $toBc,
                'from_store_id' => $fromStore->id,
                'status' => BranchTransfer::IN_TRANSIT,
                'note' => $data['note'] ?? null,
                'sent_by' => $user->username,
                'sent_at' => now(),
            ]);

            $totalCost = 0.0;
            foreach ($data['lines'] as $index => $line) {
                $item = Item::query()->where('item_code', $line['item_code'])->first();
                if (! $item) {
                    throw ValidationException::withMessages(["lines.{$index}.item_code" => "Item {$line['item_code']} was not found."]);
                }

                $batchNo = $item->is_batch ? ($line['batch_no'] ?? null) : null;
                $qty = (int) $line['qty'];
                $serials = $item->is_serialized ? array_values($line['serial_numbers'] ?? []) : null;

                [$salesPrice, $wholesalePrice] = $this->sourcePrices($item, $batchNo, $fromStore->id, $fromBc);

                try {
                    $cost = $this->stockService->dispatchStock(
                        $transferNo, 'IBT-OUT', $item->item_code, $batchNo, $fromStore->id, $qty, $fromBc, $user->username, $serials
                    );
                } catch (\InvalidArgumentException|\RuntimeException $e) {
                    throw ValidationException::withMessages(["lines.{$index}.qty" => "{$item->item_code}: {$e->getMessage()}"]);
                }

                BranchTransferLine::create([
                    'branch_transfer_id' => $transfer->id,
                    'item_code' => $item->item_code,
                    'batch_no' => $batchNo,
                    'qty' => $qty,
                    'unit_cost' => $qty > 0 ? round($cost / $qty, 2) : 0,
                    'sales_price' => $salesPrice,
                    'wholesale_price' => $wholesalePrice,
                    'serial_numbers' => $serials ?: null,
                ]);
                $totalCost += $cost;
            }

            $totalCost = round($totalCost, 2);
            $transfer->update(['total_cost' => $totalCost]);

            $this->accountingService->postBalanced(
                'IBT-SEND', $transferNo, $date, AccountingService::STOCK_IN_TRANSIT, AccountingService::INVENTORY, $totalCost, $user
            );

            return $transfer->load(['lines.item:id,item_code,item_description', 'fromStore:id,name', 'fromBranch:bccode,name', 'toBranch:bccode,name']);
        });
    }

    public function receive(BranchTransfer $transfer, int $toStoreId, User $user): BranchTransfer
    {
        return DB::transaction(function () use ($transfer, $toStoreId, $user) {
            $transfer = $this->lockInTransit($transfer);

            if ($transfer->to_bc !== $user->BC) {
                throw ValidationException::withMessages(['transfer' => 'Only the receiving branch can receive this transfer.']);
            }

            $toStore = Store::query()->whereKey($toStoreId)->where('BC', $user->BC)->first();
            if (! $toStore) {
                throw ValidationException::withMessages(['to_store_id' => 'Choose a store of your branch.']);
            }

            $date = now()->toDateString();
            $receivedValue = 0.0;
            foreach ($transfer->lines as $line) {
                $receivedValue += $this->stockService->receiveStock(
                    $transfer->transfer_no, 'IBT-IN', $line->item_code, $line->batch_no, $toStore->id, $line->qty,
                    (float) $line->unit_cost, (float) $line->sales_price, $user->BC, $user->username,
                    $line->serial_numbers ?: null, $line->wholesale_price !== null ? (float) $line->wholesale_price : null
                );
            }

            $cost = (float) $transfer->total_cost;
            $source = $this->actingIn($user, $transfer->from_bc);
            $this->accountingService->postBalanced(
                'IBT-RECV', $transfer->transfer_no, $date, AccountingService::INTER_BRANCH, AccountingService::STOCK_IN_TRANSIT, $cost, $source
            );
            $this->accountingService->postBalanced(
                'IBT-RECV', $transfer->transfer_no, $date, AccountingService::INVENTORY, AccountingService::INTER_BRANCH, $cost, $user
            );
            // An existing batch here keeps its own cost, so the stock may be worth a little more or less.
            $this->postRevaluation('IBT-RVAL', $transfer->transfer_no, $date, round($receivedValue - $cost, 2), $user);

            $transfer->update([
                'status' => BranchTransfer::RECEIVED,
                'to_store_id' => $toStore->id,
                'received_by' => $user->username,
                'received_at' => now(),
            ]);

            return $this->present($transfer);
        });
    }

    /**
     * The source branch takes the stock back (cancel), or the receiving branch refuses it (reject).
     */
    public function returnToSource(BranchTransfer $transfer, User $user, string $reason): BranchTransfer
    {
        return DB::transaction(function () use ($transfer, $user, $reason) {
            $transfer = $this->lockInTransit($transfer);

            $status = match ($user->BC) {
                $transfer->from_bc => BranchTransfer::CANCELLED,
                $transfer->to_bc => BranchTransfer::REJECTED,
                default => throw ValidationException::withMessages(['transfer' => 'This transfer is not for your branch.']),
            };

            $source = $this->actingIn($user, $transfer->from_bc);
            $date = now()->toDateString();
            $returnedValue = 0.0;
            foreach ($transfer->lines as $line) {
                $returnedValue += $this->stockService->receiveStock(
                    $transfer->transfer_no, 'IBT-RET', $line->item_code, $line->batch_no, $transfer->from_store_id, $line->qty,
                    (float) $line->unit_cost, (float) $line->sales_price, $transfer->from_bc, $user->username,
                    $line->serial_numbers ?: null, $line->wholesale_price !== null ? (float) $line->wholesale_price : null
                );
            }

            $cost = (float) $transfer->total_cost;
            $this->accountingService->postBalanced(
                'IBT-RET', $transfer->transfer_no, $date, AccountingService::INVENTORY, AccountingService::STOCK_IN_TRANSIT, $cost, $source
            );
            $this->postRevaluation('IBT-RETV', $transfer->transfer_no, $date, round($returnedValue - $cost, 2), $source);

            $transfer->update([
                'status' => $status,
                'received_by' => $user->username,
                'received_at' => now(),
                'closed_reason' => $reason,
            ]);

            return $this->present($transfer);
        });
    }

    /**
     * Units of an item on the way to (or from) each branch, keyed by branch code.
     *
     * @return array<string, int>
     */
    public function inTransitTo(string $itemCode): array
    {
        return BranchTransferLine::query()
            ->join('branch_transfers', 'branch_transfers.id', '=', 'branch_transfer_lines.branch_transfer_id')
            ->where('branch_transfers.status', BranchTransfer::IN_TRANSIT)
            ->where('branch_transfer_lines.item_code', $itemCode)
            ->groupBy('branch_transfers.to_bc')
            ->selectRaw('branch_transfers.to_bc as bc, SUM(branch_transfer_lines.qty) as qty')
            ->pluck('qty', 'bc')
            ->map(fn ($qty) => (int) $qty)
            ->all();
    }

    /**
     * Stock of one item in every active branch other than $currentBc, for "send the customer there".
     *
     * @return array<int, array{bccode: string, branch_name: string, phone: ?string, address: ?string, qty_in_hand: int, in_transit_qty: int}>
     */
    public function stockInOtherBranches(string $itemCode, string $currentBc): array
    {
        $quantities = TItemMovement::query()
            ->where('item_code', $itemCode)
            ->where('BC', '!=', $currentBc)
            ->groupBy('BC')
            ->selectRaw('BC, SUM(qun_in) - SUM(qun_out) as qty')
            ->pluck('qty', 'BC')
            ->map(fn ($qty) => (int) $qty);
        $inTransit = $this->inTransitTo($itemCode);

        return BranchDel::query()
            ->where('bccode', '!=', $currentBc)
            ->where(fn ($query) => $query->where('is_active', true)->orWhereNull('is_active'))
            ->orderBy('bccode')
            ->get(['bccode', 'name', 'phone', 'address'])
            ->map(fn (BranchDel $branch) => [
                'bccode' => $branch->bccode,
                'branch_name' => $branch->name,
                'phone' => $branch->phone,
                'address' => $branch->address,
                'qty_in_hand' => max(0, $quantities[$branch->bccode] ?? 0),
                'in_transit_qty' => $inTransit[$branch->bccode] ?? 0,
            ])
            ->values()
            ->all();
    }

    public function present(BranchTransfer $transfer): BranchTransfer
    {
        return $transfer->fresh([
            'lines.item:id,item_code,item_description,is_batch,is_serialized',
            'fromStore:id,name', 'toStore:id,name', 'fromBranch:bccode,name', 'toBranch:bccode,name',
        ]);
    }

    private function lockInTransit(BranchTransfer $transfer): BranchTransfer
    {
        $locked = BranchTransfer::query()->whereKey($transfer->id)->lockForUpdate()->firstOrFail();
        if ($locked->status !== BranchTransfer::IN_TRANSIT) {
            throw ValidationException::withMessages(['transfer' => 'This transfer is already '.str_replace('_', ' ', $locked->status).'.']);
        }

        return $locked->load('lines');
    }

    /**
     * The same user, posting into another branch's books. In memory only: never saved.
     */
    private function actingIn(User $user, string $bc): User
    {
        if ($user->BC === $bc) {
            return $user;
        }

        $clone = clone $user;
        $clone->setAttribute('BC', $bc);

        return $clone;
    }

    private function postRevaluation(string $type, string $number, string $date, float $difference, User $user): void
    {
        if (abs($difference) < 0.01) {
            return;
        }

        $difference > 0
            ? $this->accountingService->postBalanced($type, $number, $date, AccountingService::INVENTORY, AccountingService::STOCK_ADJUSTMENT, $difference, $user)
            : $this->accountingService->postBalanced($type, $number, $date, AccountingService::STOCK_ADJUSTMENT, AccountingService::INVENTORY, -$difference, $user);
    }

    /** @return array{0: float, 1: ?float} sales and wholesale price the stock carries now */
    private function sourcePrices(Item $item, ?string $batchNo, int $storeId, string $bc): array
    {
        if ($item->is_batch && $batchNo !== null) {
            $batch = ItemBatch::query()
                ->where('batch_no', $batchNo)
                ->where('item_code', $item->item_code)
                ->where('store_id', $storeId)
                ->where('BC', $bc)
                ->first();
            if ($batch) {
                return [(float) $batch->sales_price, $batch->wholesale_price !== null ? (float) $batch->wholesale_price : null];
            }
        }

        return [(float) $item->standard_sales_price, $item->standard_wholesale_price !== null ? (float) $item->standard_wholesale_price : null];
    }

    private function nextNumber(string $bc): string
    {
        $prefix = 'IBT-'.$bc.'-'.now()->format('Ymd').'-';
        $last = BranchTransfer::query()
            ->where('transfer_no', 'like', $prefix.'%')
            ->lockForUpdate()
            ->orderByDesc('transfer_no')
            ->value('transfer_no');
        $next = $last ? ((int) substr($last, strlen($prefix))) + 1 : 1;

        return $prefix.str_pad((string) $next, 4, '0', STR_PAD_LEFT);
    }

    /** @return Collection<int, BranchTransfer> */
    public function list(User $user, string $direction, ?string $status): Collection
    {
        return BranchTransfer::query()
            ->when($direction === 'incoming', fn ($query) => $query->where('to_bc', $user->BC))
            ->when($direction === 'outgoing', fn ($query) => $query->where('from_bc', $user->BC))
            ->when(! in_array($direction, ['incoming', 'outgoing'], true), fn ($query) => $query->where(
                fn ($inner) => $inner->where('from_bc', $user->BC)->orWhere('to_bc', $user->BC)
            ))
            ->when($status, fn ($query) => $query->where('status', $status))
            ->with(['lines.item:id,item_code,item_description,is_batch,is_serialized', 'fromStore:id,name', 'toStore:id,name', 'fromBranch:bccode,name', 'toBranch:bccode,name'])
            ->orderByDesc('id')
            ->limit(200)
            ->get();
    }
}
