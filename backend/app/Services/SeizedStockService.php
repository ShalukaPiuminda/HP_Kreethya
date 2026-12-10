<?php

namespace App\Services;

use App\Models\HpSeizure;
use App\Models\HpSeizureDetail;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use App\Models\TItemSerialMovement;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

/**
 * Repossessed (seized) goods after they are back in stock: which sale line sold which seized
 * unit, how many are still in the shop, and the figures of the agreement they came from.
 *
 * Each seizure detail keeps a list of sale entries in `sold_invoices`:
 *   {doc, type, qty, serials, date}  (qty is negative for returns)
 * and `sold_qty` is their sum. Kept free of other services so the sale flows can use it.
 */
class SeizedStockService
{
    /** Units of a seized line still in the shop, and the resulting status. */
    public const STATUS_IN_STOCK = 'in_stock';
    public const STATUS_PARTLY_SOLD = 'partly_sold';
    public const STATUS_SOLD = 'sold';

    /**
     * Finds the seized unit a sale line takes and checks it is still available.
     * Batch items: the seized batch. Serial items: the seized serials. Plain items: only when the
     * line names the unit (seizure_detail_id), since their stock cannot be told apart otherwise.
     *
     * @return array<int, array{detail: HpSeizureDetail, qty: int, serials: array<int, string>}>
     */
    public function resolveLine(string $BC, Item $item, ?string $batchNo, array $serials, int $qty, ?int $requestedId, int $index): array
    {
        if ($requestedId) {
            $detail = $this->collectedDetails($BC)
                ->whereKey($requestedId)
                ->where('item_code', $item->item_code)
                ->first();
            if (! $detail) {
                throw ValidationException::withMessages(["items.{$index}.seizure_detail_id" => 'The selected seized unit is not available for this item.']);
            }
            if ($item->is_batch && $detail->new_batch_no !== $batchNo) {
                throw ValidationException::withMessages(["items.{$index}.seizure_detail_id" => "Seized unit {$detail->seizure_no} is in batch {$detail->new_batch_no}."]);
            }
            if (! $item->is_batch && ! $item->is_serialized) {
                $available = (int) $detail->qty - (int) $detail->sold_qty;
                if ($qty > $available) {
                    throw ValidationException::withMessages(["items.{$index}.qty" => "Only {$available} seized unit(s) left under {$detail->seizure_no}."]);
                }

                return [['detail' => $detail, 'qty' => $qty, 'serials' => []]];
            }
        }

        if ($item->is_batch && $batchNo) {
            $detail = $this->collectedDetails($BC)
                ->where('item_code', $item->item_code)
                ->where('new_batch_no', $batchNo)
                ->first();

            return $detail ? [['detail' => $detail, 'qty' => $qty, 'serials' => $serials]] : [];
        }

        if ($item->is_serialized && $serials !== []) {
            $matches = [];
            $details = $this->collectedDetails($BC)->where('item_code', $item->item_code)->get();
            foreach ($details as $detail) {
                $available = array_values(array_diff($detail->serial_numbers ?? [], $this->soldSerials($detail)));
                $taken = array_values(array_intersect($serials, $available));
                if ($taken !== []) {
                    $matches[] = ['detail' => $detail, 'qty' => count($taken), 'serials' => $taken];
                }
            }

            return $matches;
        }

        return [];
    }

    /** Whether the batch holds repossessed goods (its own resale price wins over the pricing mode). */
    public function seizedBatch(string $BC, string $itemCode, ?string $batchNo): ?HpSeizureDetail
    {
        if (! $batchNo) {
            return null;
        }

        return $this->collectedDetails($BC)
            ->where('item_code', $itemCode)
            ->where('new_batch_no', $batchNo)
            ->first();
    }

    /**
     * Records seized units leaving on a sale document.
     *
     * @param  array<int, array{detail: HpSeizureDetail, qty: int, serials: array<int, string>}>  $matches
     */
    public function recordSale(array $matches, string $docNo, string $type, string $date, string $UID): void
    {
        foreach ($matches as $match) {
            $detail = HpSeizureDetail::query()->lockForUpdate()->find($match['detail']->id);
            if (! $detail) {
                continue;
            }
            $this->appendEntry($detail, [
                'doc' => $docNo,
                'type' => $type,
                'qty' => (int) $match['qty'],
                'serials' => array_values($match['serials']),
                'date' => $date,
            ], $UID);
        }
    }

    /** Takes back everything a document sold (the document is being edited and posted again). */
    public function reverseDocument(string $BC, string $docNo, string $UID): void
    {
        $details = HpSeizureDetail::query()
            ->where('BC', $BC)
            ->where('sold_qty', '!=', 0)
            ->lockForUpdate()
            ->get();
        foreach ($details as $detail) {
            $entries = collect($detail->sold_invoices ?? []);
            $kept = $entries->reject(fn (array $entry) => ($entry['doc'] ?? null) === $docNo)->values();
            if ($kept->count() !== $entries->count()) {
                $this->saveEntries($detail, $kept, $UID);
            }
        }
    }

    /**
     * Returned goods: seized units sold on $invoiceNo come back into stock.
     * $seizureDetailId is the sale line's link; serial items match on the returned serials.
     */
    public function recordReturn(string $BC, string $invoiceNo, string $returnNo, ?int $seizureDetailId, int $qty, array $serials, string $date, string $UID): void
    {
        $details = HpSeizureDetail::query()
            ->where('BC', $BC)
            ->where('sold_qty', '>', 0)
            ->lockForUpdate()
            ->get()
            ->filter(fn (HpSeizureDetail $detail) => collect($detail->sold_invoices ?? [])->contains(fn (array $entry) => ($entry['doc'] ?? null) === $invoiceNo));

        foreach ($details as $detail) {
            $soldOnInvoice = (int) collect($detail->sold_invoices ?? [])
                ->filter(fn (array $entry) => ($entry['doc'] ?? null) === $invoiceNo || ($entry['ref'] ?? null) === $invoiceNo)
                ->sum('qty');
            if ($soldOnInvoice <= 0) {
                continue;
            }
            if ($serials !== [] && ! empty($detail->serial_numbers)) {
                $back = array_values(array_intersect($serials, $detail->serial_numbers));
                $count = min(count($back), $soldOnInvoice);
            } elseif ($seizureDetailId === (int) $detail->id) {
                $back = [];
                $count = min($qty, $soldOnInvoice);
            } else {
                continue;
            }
            if ($count <= 0) {
                continue;
            }
            $this->appendEntry($detail, [
                'doc' => $returnNo,
                'ref' => $invoiceNo,
                'type' => 'RETURN',
                'qty' => -$count,
                'serials' => $back,
                'date' => $date,
            ], $UID);
        }
    }

    /** Serials of a seized line that are currently sold (sales minus returns). */
    public function soldSerials(HpSeizureDetail $detail): array
    {
        $sold = [];
        foreach ($detail->sold_invoices ?? [] as $entry) {
            foreach ($entry['serials'] ?? [] as $serial) {
                $sold[$serial] = ($sold[$serial] ?? 0) + ((int) ($entry['qty'] ?? 0) >= 0 ? 1 : -1);
            }
        }

        return array_keys(array_filter($sold, fn (int $count) => $count > 0));
    }

    /**
     * Units of each collected seized line still in the shop.
     * Batch lines: what is left in the seized batch. Serial lines: seized serials still in hand
     * and not sold. Plain lines: seized quantity minus what sales recorded.
     *
     * @return array<int, array{qty_in_stock: int, status: string, serials: array<int, array{serial_no: string, store_id: int}>}>
     */
    public function stockByDetail(string $BC, Collection $details): array
    {
        if ($details->isEmpty()) {
            return [];
        }
        $items = Item::query()
            ->where('BC', $BC)
            ->whereIn('item_code', $details->pluck('item_code')->unique())
            ->get(['item_code', 'is_batch', 'is_serialized'])
            ->keyBy('item_code');

        $batchQty = ItemBatch::query()
            ->where('BC', $BC)
            ->whereIn('batch_no', $details->pluck('new_batch_no')->filter()->unique())
            ->selectRaw('item_code, batch_no, SUM(qty_in_hand) as qty')
            ->groupBy('item_code', 'batch_no')
            ->get()
            ->mapWithKeys(fn ($row) => [$row->item_code.'|'.$row->batch_no => (int) $row->qty]);

        $serialCodes = $details->filter(fn (HpSeizureDetail $detail) => ! empty($detail->serial_numbers));
        $serialStock = $serialCodes->isEmpty() ? collect() : TItemSerialMovement::query()
            ->where('bc', $BC)
            ->whereIn('item_code', $serialCodes->pluck('item_code')->unique())
            ->whereIn('item_serial_no', $serialCodes->flatMap(fn (HpSeizureDetail $detail) => $detail->serial_numbers)->unique())
            ->selectRaw('item_code, item_serial_no, store_id, SUM(qun_in) - SUM(qun_out) as qty')
            ->groupBy('item_code', 'item_serial_no', 'store_id')
            ->get()
            ->filter(fn ($row) => (int) $row->qty > 0)
            ->groupBy(fn ($row) => $row->item_code.'|'.$row->item_serial_no);

        $result = [];
        foreach ($details as $detail) {
            $item = $items->get($detail->item_code);
            $serials = [];
            $tracksSerials = $item?->is_serialized && ! empty($detail->serial_numbers);
            if ($tracksSerials) {
                $sold = $this->soldSerials($detail);
                foreach ($detail->serial_numbers as $serial) {
                    if (in_array($serial, $sold, true)) {
                        continue;
                    }
                    foreach ($serialStock->get($detail->item_code.'|'.$serial, collect()) as $row) {
                        $serials[] = ['serial_no' => $serial, 'store_id' => (int) $row->store_id];
                    }
                }
            }
            if ($item?->is_batch && $detail->new_batch_no) {
                $inStock = max(0, (int) ($batchQty[$detail->item_code.'|'.$detail->new_batch_no] ?? 0));
            } elseif ($tracksSerials) {
                $inStock = count($serials);
            } else {
                $inStock = max(0, (int) $detail->qty - (int) $detail->sold_qty);
            }
            $inStock = min($inStock, (int) $detail->qty);

            $result[$detail->id] = [
                'qty_in_stock' => $inStock,
                'status' => $inStock <= 0 ? self::STATUS_SOLD : ($inStock < (int) $detail->qty ? self::STATUS_PARTLY_SOLD : self::STATUS_IN_STOCK),
                'serials' => $serials,
            ];
        }

        return $result;
    }

    /**
     * The agreement's money position: instalments paid / remaining and how much of the interest
     * was paid. Payments are split between capital and interest in the agreement's own ratio
     * (interest ÷ HP amount), matching the flat-rate schedule.
     */
    public function agreementFinancials(THirePurchaseSum $agreement, ?Collection $instalments = null): array
    {
        $instalments ??= TInstalment::query()->where('invoice_no', $agreement->invoice_no)->orderBy('instalment_no')->get();

        $interestTotal = round((float) $agreement->instalment_amount, 2);
        $hpAmount = round((float) $agreement->due_amount, 2);
        $ratio = $hpAmount > 0 ? min(1, $interestTotal / $hpAmount) : 0;

        $paidAmount = 0.0;
        $remainingAmount = 0.0;
        $paidCount = 0;
        $partCount = 0;
        $remainingCount = 0;
        foreach ($instalments as $row) {
            $paid = round((float) $row->amount_pay, 2);
            $paidAmount += $paid;
            $balance = match ($row->status) {
                'pending', 'partial' => (float) $row->balance_amount,
                // Cancelled when the goods were seized: what was still owed on it at the time.
                'cancelled' => max(0, (float) $row->instalment_amount - $paid - (float) $row->discount),
                default => 0.0,
            };
            $remainingAmount += $balance;
            if ($balance <= 0.009) {
                $paidCount++;
            } else {
                $remainingCount++;
                if ($paid > 0) {
                    $partCount++;
                }
            }
        }
        $paidAmount = round($paidAmount, 2);
        $remainingAmount = round($remainingAmount, 2);
        $interestPaid = round(min($interestTotal, $paidAmount * $ratio), 2);
        $interestUnpaid = round(max(0, $interestTotal - $interestPaid), 2);

        return [
            'invoice_date' => optional($agreement->invoice_date)->format('Y-m-d'),
            'net_amount' => round((float) $agreement->net_amount, 2),
            'contract_amount' => round((float) $agreement->contract_amount, 2),
            'down_payment' => round((float) $agreement->down_payment, 2),
            'down_payment_outstanding' => round((float) $agreement->down_payment_outstanding, 2),
            'document_charge' => round((float) $agreement->document_charge, 2),
            'hp_amount' => $hpAmount,
            'monthly_instalment' => round((float) $agreement->instalment, 2),
            'instalments_total' => $instalments->count(),
            'instalments_paid' => $paidCount,
            'instalments_part_paid' => $partCount,
            'instalments_remaining' => $remainingCount,
            'instalment_paid_amount' => $paidAmount,
            'instalment_remaining_amount' => $remainingAmount,
            'total_paid' => round((float) $agreement->paid_amount, 2),
            'interest_total' => $interestTotal,
            'interest_paid' => $interestPaid,
            'interest_unpaid' => $interestUnpaid,
            'capital_paid' => round(max(0, $paidAmount - $interestPaid), 2),
            'capital_unpaid' => round(max(0, $remainingAmount - $interestUnpaid), 2),
        ];
    }

    /**
     * Seized units still in stock, per item code, for the sale screens: the unit, its resale price
     * and where it came from.
     *
     * @return array<string, array<int, array<string, mixed>>>
     */
    public function unitsForSale(string $BC, Collection $itemCodes): array
    {
        $details = HpSeizureDetail::query()
            ->where('BC', $BC)
            ->whereIn('item_code', $itemCodes)
            ->whereHas('seizure', fn ($query) => $query->where('BC', $BC)->where('status', HpSeizure::STATUS_COLLECTED))
            ->with('seizure')
            ->get();
        if ($details->isEmpty()) {
            return [];
        }

        $stock = $this->stockByDetail($BC, $details);
        $batches = ItemBatch::query()
            ->where('BC', $BC)
            ->whereIn('batch_no', $details->pluck('new_batch_no')->filter()->unique())
            ->where('qty_in_hand', '>', 0)
            ->get(['item_code', 'batch_no', 'store_id', 'qty_in_hand', 'sales_price']);
        $financials = $this->financialsFor($BC, $details->pluck('seizure')->unique('id'));

        $units = [];
        foreach ($details as $detail) {
            $state = $stock[$detail->id] ?? null;
            if (! $state || $state['qty_in_stock'] <= 0) {
                continue;
            }
            $seizure = $detail->seizure;
            $info = $this->unitInfo($detail, $seizure, $financials[$seizure->seizure_no] ?? null);

            if ($detail->new_batch_no) {
                foreach ($batches->where('item_code', $detail->item_code)->where('batch_no', $detail->new_batch_no) as $batch) {
                    $units[$detail->item_code][] = [
                        'seizure_detail_id' => $detail->id,
                        'seizure_no' => $detail->seizure_no,
                        'store_id' => (int) $batch->store_id,
                        'batch_no' => $detail->new_batch_no,
                        'serial_numbers' => collect($state['serials'])->where('store_id', (int) $batch->store_id)->pluck('serial_no')->values()->all(),
                        'qty_available' => (int) $batch->qty_in_hand,
                        'resale_price' => round((float) $batch->sales_price, 2),
                        'info' => $info,
                    ];
                }
            } elseif ($state['serials'] !== []) {
                foreach (collect($state['serials'])->groupBy('store_id') as $storeId => $serials) {
                    $units[$detail->item_code][] = [
                        'seizure_detail_id' => $detail->id,
                        'seizure_no' => $detail->seizure_no,
                        'store_id' => (int) $storeId,
                        'batch_no' => null,
                        'serial_numbers' => $serials->pluck('serial_no')->values()->all(),
                        'qty_available' => $serials->count(),
                        'resale_price' => round((float) $detail->resale_price, 2),
                        'info' => $info,
                    ];
                }
            } else {
                $units[$detail->item_code][] = [
                    'seizure_detail_id' => $detail->id,
                    'seizure_no' => $detail->seizure_no,
                    'store_id' => (int) $seizure->store_id,
                    'batch_no' => null,
                    'serial_numbers' => [],
                    'qty_available' => $state['qty_in_stock'],
                    'resale_price' => round((float) $detail->resale_price, 2),
                    'info' => $info,
                ];
            }
        }

        return $units;
    }

    /**
     * Agreement figures per seizure number: the snapshot taken at collection, or worked out now
     * for seizures collected before snapshots were kept.
     *
     * @return array<string, array<string, mixed>>
     */
    public function financialsFor(string $BC, Collection $seizures): array
    {
        $result = [];
        $missing = [];
        foreach ($seizures as $seizure) {
            if (! empty($seizure->agreement_snapshot)) {
                $result[$seizure->seizure_no] = $seizure->agreement_snapshot;
            } else {
                $missing[$seizure->invoice_no] = $seizure->seizure_no;
            }
        }
        if ($missing !== []) {
            $agreements = THirePurchaseSum::query()->where('BC', $BC)->whereIn('invoice_no', array_keys($missing))->get();
            $instalments = TInstalment::query()->whereIn('invoice_no', array_keys($missing))->orderBy('instalment_no')->get()->groupBy('invoice_no');
            foreach ($agreements as $agreement) {
                $result[$missing[$agreement->invoice_no]] = $this->agreementFinancials($agreement, $instalments->get($agreement->invoice_no, collect()));
            }
        }

        return $result;
    }

    /** What the sale screen shows about a seized unit. */
    private function unitInfo(HpSeizureDetail $detail, HpSeizure $seizure, ?array $financials): array
    {
        return [
            'seizure_no' => $seizure->seizure_no,
            'invoice_no' => $seizure->invoice_no,
            'agreement_no' => $seizure->agreement_no,
            'customer_code' => $seizure->customer_code,
            'customer_name' => $seizure->customer_name,
            'collected_date' => optional($seizure->collected_date)->format('Y-m-d'),
            'item_description' => $detail->item_description,
            'qty' => (int) $detail->qty,
            'sold_qty' => (int) $detail->sold_qty,
            'original_unit_price' => round((float) $detail->original_unit_price, 2),
            'purchase_value' => round((float) $detail->purchase_value, 2),
            'resale_price' => round((float) $detail->resale_price, 2),
            'condition_note' => $detail->condition_note,
            'outstanding_at_seizure' => round((float) $seizure->outstanding_at_seizure, 2),
            'written_off_amount' => round((float) $seizure->written_off_amount, 2),
            'financials' => $financials,
        ];
    }

    private function collectedDetails(string $BC)
    {
        return HpSeizureDetail::query()
            ->where('BC', $BC)
            ->whereHas('seizure', fn ($query) => $query->where('BC', $BC)->where('status', HpSeizure::STATUS_COLLECTED));
    }

    private function appendEntry(HpSeizureDetail $detail, array $entry, string $UID): void
    {
        $entries = collect($detail->sold_invoices ?? [])->push($entry);
        if ($entry['qty'] > 0 && (int) $entries->sum('qty') > (int) $detail->qty) {
            throw ValidationException::withMessages([
                'items' => "Seized unit {$detail->seizure_no} ({$detail->item_code}) has only ".max(0, (int) $detail->qty - (int) $detail->sold_qty).' unit(s) left.',
            ]);
        }
        $this->saveEntries($detail, $entries, $UID);
    }

    private function saveEntries(HpSeizureDetail $detail, Collection $entries, string $UID): void
    {
        $detail->update([
            'sold_invoices' => $entries->values()->all(),
            'sold_qty' => max(0, (int) $entries->sum('qty')),
            'UID' => $UID,
        ]);
    }
}
