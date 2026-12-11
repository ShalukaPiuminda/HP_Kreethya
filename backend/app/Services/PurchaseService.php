<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\ChequeStatusHistory;
use App\Models\Item;
use App\Models\Supplier;
use App\Models\TPurchaseOrderSum;
use App\Models\TPurchaseReturnDetail;
use App\Models\TPurchaseReturnSum;
use App\Models\TPurchasesDetail;
use App\Models\TPurchasesOrderDetail;
use App\Models\TPurchasesSum;
use App\Models\TSupPurchaseTrance;
use App\Models\TSupplierInvoicePayment;
use App\Models\TSupCheque;
use App\Models\TSupplierPayment;
use App\Models\TSupplierPaymentRevision;
use App\Models\User;
use App\Support\DayEnd;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PurchaseService
{
    public function __construct(
        private readonly StockService $stockService,
        private readonly AccountingService $accountingService,
        private readonly ChequeEntryService $chequeEntryService,
        private readonly SerialNumberService $serialNumberService,
        private readonly WarrantyService $warrantyService,
        private readonly DocumentReversalService $documentReversalService,
        private readonly InventoryLedgerService $inventoryLedger
    ) {}

    public function createOrder(array $data, User $user): TPurchaseOrderSum
    {
        return DB::transaction(function () use ($data, $user) {
            $supplier = $this->findSupplier($data['supplier_code'], $user->BC);
            $items = $this->findItems($data['items'], $user->BC);
            $poNo = $this->nextNumber('PO', $user->BC, TPurchaseOrderSum::class, 'po_no');
            [$grossAmount, $lines] = $this->prepareOrderLines($data['items'], $items);

            $order = TPurchaseOrderSum::create([
                'po_no' => $poNo,
                'po_date' => $data['po_date'],
                'expected_date' => $data['expected_date'] ?? null,
                'supplier_code' => $supplier->Code,
                'gross_amount' => $grossAmount,
                'net_amount' => $grossAmount,
                'status' => 'draft',
                'notes' => $data['notes'] ?? null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            foreach ($lines as $line) {
                $order->details()->create([
                    ...$line,
                    'po_no' => $poNo,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);
            }

            return $order->load(['supplier', 'details.item']);
        });
    }

    public function updateOrder(
        TPurchaseOrderSum $order,
        array $data,
        User $user
    ): TPurchaseOrderSum {
        if ($order->status !== 'draft') {
            throw ValidationException::withMessages([
                'status' => 'Only draft purchase orders can be edited.',
            ]);
        }

        return DB::transaction(function () use ($order, $data, $user) {
            $supplier = $this->findSupplier($data['supplier_code'], $user->BC);
            $items = $this->findItems($data['items'], $user->BC);
            [$grossAmount, $lines] = $this->prepareOrderLines($data['items'], $items);

            $order->update([
                'po_date' => $data['po_date'],
                'expected_date' => $data['expected_date'] ?? null,
                'supplier_code' => $supplier->Code,
                'gross_amount' => $grossAmount,
                'net_amount' => $grossAmount,
                'notes' => $data['notes'] ?? null,
                'UID' => $user->username,
            ]);

            $order->details()->delete();

            foreach ($lines as $line) {
                $order->details()->create([
                    ...$line,
                    'po_no' => $order->po_no,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);
            }

            return $order->refresh()->load(['supplier', 'details.item']);
        });
    }

    public function approveOrder(
        TPurchaseOrderSum $order,
        User $user
    ): TPurchaseOrderSum {
        if ($order->status !== 'draft') {
            throw ValidationException::withMessages([
                'status' => 'Only draft purchase orders can be approved.',
            ]);
        }

        $order->update([
            'status' => 'approved',
            'UID' => $user->username,
        ]);

        return $order->refresh()->load(['supplier', 'details.item']);
    }

    public function cancelOrder(
        TPurchaseOrderSum $order,
        User $user
    ): TPurchaseOrderSum {
        if (in_array($order->status, ['partially_received', 'received'], true)) {
            throw ValidationException::withMessages([
                'status' => 'An order with received stock cannot be cancelled.',
            ]);
        }

        $order->update([
            'status' => 'cancelled',
            'UID' => $user->username,
        ]);

        return $order->refresh()->load(['supplier', 'details.item']);
    }

    public function deleteOrder(TPurchaseOrderSum $order): void
    {
        if ($order->status !== 'draft') {
            throw ValidationException::withMessages([
                'status' => 'Only draft purchase orders can be deleted.',
            ]);
        }

        $order->delete();
    }

    public function createReceipt(array $data, User $user): TPurchasesSum
    {
        return DB::transaction(function () use ($data, $user) {
            $supplier = $this->findSupplier($data['supplier_code'], $user->BC);
            $items = $this->findItems($data['items'], $user->BC);
            $order = null;

            if (! empty($data['purchase_order_no'])) {
                $order = TPurchaseOrderSum::query()
                    ->where('po_no', $data['purchase_order_no'])
                    ->where('BC', $user->BC)
                    ->lockForUpdate()
                    ->firstOrFail();

                if ($order->supplier_code !== $supplier->Code) {
                    throw ValidationException::withMessages([
                        'purchase_order_no' => 'The purchase order belongs to another supplier.',
                    ]);
                }

                if (! in_array($order->status, ['approved', 'partially_received'], true)) {
                    throw ValidationException::withMessages([
                        'purchase_order_no' => 'Only approved purchase orders can be received.',
                    ]);
                }
            }

            $invoiceNo = $this->nextNumber('GRN', $user->BC, TPurchasesSum::class, 'Invoice_no');
            $grossAmount = 0.0;
            $preparedLines = [];

            foreach ($data['items'] as $index => $line) {
                $item = $items->get($line['item_code']);
                $qty = (int) $line['qty'];
                $freeQty = (int) ($line['free_qty'] ?? 0);
                $receivedQty = $qty + $freeQty;
                $unitPrice = round((float) $line['unit_price'], 2);
                $lineGross = round($qty * $unitPrice, 2);
                $discountType = $line['discount_type'] ?? 'amount';
                $discountValue = round((float) ($line['discount'] ?? 0), 2);
                $discount = $this->resolveDiscountAmount(
                    $lineGross,
                    $discountValue,
                    $discountType,
                    "items.{$index}.discount"
                );
                $netValue = round($lineGross - $discount, 2);

                if ($netValue < 0) {
                    throw ValidationException::withMessages([
                        "items.{$index}.discount" => 'Line discount cannot exceed the line value.',
                    ]);
                }

                if ($order) {
                    $orderDetail = TPurchasesOrderDetail::query()
                        ->where('po_no', $order->po_no)
                        ->where('item_code', $item->item_code)
                        ->lockForUpdate()
                        ->first();

                    if (! $orderDetail) {
                        throw ValidationException::withMessages([
                            "items.{$index}.item_code" => 'This item is not on the selected purchase order.',
                        ]);
                    }

                    $remainingQty = $orderDetail->qty - $orderDetail->received_qty;
                    if ($qty > $remainingQty) {
                        throw ValidationException::withMessages([
                            "items.{$index}.qty" => "Only {$remainingQty} units remain on the purchase order.",
                        ]);
                    }
                }

                $salesPrice = $item->is_batch
                    ? round((float) ($line['sales_price'] ?? 0), 2)
                    : (float) $item->standard_sales_price;

                if ($item->is_batch && $salesPrice <= 0) {
                    throw ValidationException::withMessages([
                        "items.{$index}.sales_price" => 'A sales price is required for batch-tracked items.',
                    ]);
                }

                $wholesalePrice = null;
                if ($item->wholesale_enabled) {
                    $wholesalePrice = $item->is_batch
                        ? round((float) ($line['wholesale_price'] ?? 0), 2)
                        : (float) $item->standard_wholesale_price;

                    if ($item->is_batch && $wholesalePrice <= 0) {
                        throw ValidationException::withMessages([
                            "items.{$index}.wholesale_price" => "A wholesale price is required for {$item->item_description}.",
                        ]);
                    }
                }

                if ($item->is_batch && $item->wholesale_enabled) {
                    $tierFields = [
                        'retail_min_qty', 'retail_max_qty', 'retail_min_price', 'retail_max_price',
                        'wholesale_min_qty', 'wholesale_max_qty', 'wholesale_min_price', 'wholesale_max_price',
                    ];
                    $batchRanges = [];
                    foreach ($tierFields as $field) {
                        $batchRanges[$field] = array_key_exists($field, $line) ? $line[$field] : null;
                    }
                    if ($batchRanges['retail_min_price'] === null || $batchRanges['retail_min_price'] === '') {
                        $batchRanges['retail_min_price'] = $salesPrice;
                    }
                    if ($batchRanges['wholesale_min_price'] === null || $batchRanges['wholesale_min_price'] === '') {
                        $batchRanges['wholesale_min_price'] = $wholesalePrice;
                    }
                    $rangeValues = [
                        'retail' => ['min_qty' => $batchRanges['retail_min_qty'], 'max_qty' => $batchRanges['retail_max_qty'], 'min_price' => $batchRanges['retail_min_price'], 'max_price' => $batchRanges['retail_max_price'], 'price' => $salesPrice, 'field' => 'sales_price'],
                        'wholesale' => ['min_qty' => $batchRanges['wholesale_min_qty'], 'max_qty' => $batchRanges['wholesale_max_qty'], 'min_price' => $batchRanges['wholesale_min_price'], 'max_price' => $batchRanges['wholesale_max_price'], 'price' => $wholesalePrice, 'field' => 'wholesale_price'],
                    ];

                    foreach ($rangeValues as $tier => $range) {
                        if ($range['min_qty'] !== null && $range['max_qty'] !== null && (int) $range['max_qty'] < (int) $range['min_qty']) {
                            throw ValidationException::withMessages([
                                "items.{$index}.{$range['field']}" => ucfirst($tier).' maximum quantity cannot be less than its minimum quantity.',
                            ]);
                        }
                        if ($range['min_price'] !== null && $range['max_price'] !== null && (float) $range['max_price'] < (float) $range['min_price']) {
                            throw ValidationException::withMessages([
                                "items.{$index}.{$range['field']}" => ucfirst($tier).' maximum price cannot be less than its minimum price.',
                            ]);
                        }
                        if ($range['min_price'] !== null && (float) $range['price'] < (float) $range['min_price']) {
                            throw ValidationException::withMessages([
                                "items.{$index}.{$range['field']}" => ucfirst($tier).' price is below the allowed minimum.',
                            ]);
                        }
                        if ($range['max_price'] !== null && (float) $range['price'] > (float) $range['max_price']) {
                            throw ValidationException::withMessages([
                                "items.{$index}.{$range['field']}" => ucfirst($tier).' price is above the allowed maximum.',
                            ]);
                        }
                    }

                    $preparedBatchRanges = $batchRanges;
                } else {
                    $preparedBatchRanges = null;
                }

                $preparedLines[] = [
                    'index' => $index,
                    'item' => $item,
                    'qty' => $qty,
                    'free_qty' => $freeQty,
                    'received_qty' => $receivedQty,
                    'unit_price' => $unitPrice,
                    'sales_price' => $salesPrice,
                    'wholesale_price' => $wholesalePrice,
                    'discount' => $discount,
                    'discount_type' => $discountType,
                    'discount_value' => $discountValue,
                    'net_value' => $netValue,
                    'batch_no' => $line['batch_no'] ?? null,
                    'price_mode' => $line['price_mode'] ?? ($item->default_batch_price_mode ?: 'batch'),
                    'serial_numbers' => $item->is_serialized && ! empty($line['auto_serial'])
                        ? $this->serialNumberService->generate($item->item_code, $user->BC, $receivedQty)
                        : ($line['serial_numbers'] ?? []),
                    'batch_ranges' => $preparedBatchRanges,
                ];
                $grossAmount += $lineGross;
            }

            $lineDiscounts = collect($preparedLines)->sum('discount');
            $headerDiscountType = $data['discount_type'] ?? 'amount';
            $headerDiscountValue = round((float) ($data['discount'] ?? 0), 2);
            $headerDiscount = $this->resolveDiscountAmount(
                round($grossAmount - $lineDiscounts, 2),
                $headerDiscountValue,
                $headerDiscountType,
                'discount'
            );
            $netAmount = round($grossAmount - $lineDiscounts - $headerDiscount, 2);

            if ($netAmount < 0) {
                throw ValidationException::withMessages([
                    'discount' => 'Discount cannot exceed the receipt gross amount.',
                ]);
            }

            $cashPayment = round((float) ($data['cash_payment'] ?? 0), 2);
            $chequePayment = round((float) ($data['cheque_payment'] ?? 0), 2);
            $paidAmount = $cashPayment + $chequePayment;

            if ($paidAmount > $netAmount) {
                throw ValidationException::withMessages([
                    'cash_payment' => 'Immediate payments cannot exceed the receipt net amount.',
                ]);
            }

            $creditPayment = round($netAmount - $paidAmount, 2);
            $paymentStatus = $creditPayment <= 0
                ? 'paid'
                : ($paidAmount > 0 ? 'partial' : 'unpaid');

            $receipt = TPurchasesSum::create([
                'Invoice_no' => $invoiceNo,
                'Ref_no' => $data['reference_no'] ?? null,
                'Invoice_date' => $data['invoice_date'],
                'supplier_code' => $supplier->Code,
                'purchase_order_no' => $order?->po_no,
                'store_id' => $data['store_id'],
                'Customer_NIC' => $supplier->Code,
                'Customer_Name' => $supplier->name,
                'Customer_Phone' => $supplier->phone,
                'Gross_Amount' => $grossAmount,
                'Discount' => $lineDiscounts + $headerDiscount,
                'discount_type' => $headerDiscountType,
                'discount_value' => $headerDiscountValue,
                'Net_Amount' => $netAmount,
                'cash_payment' => $cashPayment,
                'credit_payment' => $creditPayment,
                'cheque_payment' => $chequePayment,
                'paid_amount' => $paidAmount,
                'payment_status' => $paymentStatus,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            foreach ($preparedLines as $line) {
                TPurchasesDetail::create([
                    'Invoice_no' => $invoiceNo,
                    'Ref_no' => $data['reference_no'] ?? null,
                    'Invoice_date' => $data['invoice_date'],
                    'Item_code' => $line['item']->item_code,
                    'Item_description' => $line['item']->item_description,
                    'batch_no' => $line['batch_no'],
                    'store_id' => $data['store_id'],
                    'QTY' => $line['qty'],
                    'free_qty' => $line['free_qty'],
                    'Unit_price' => $line['unit_price'],
                    'Sales_price' => $line['sales_price'],
                    'serial_numbers' => $line['serial_numbers'],
                    'Discount' => $line['discount'],
                    'discount_type' => $line['discount_type'],
                    'discount_value' => $line['discount_value'],
                    'Net_value' => $line['net_value'],
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);

                try {
                    $this->stockService->receiveStock(
                        $invoiceNo,
                        'GRN',
                        $line['item']->item_code,
                        $line['batch_no'],
                        (int) $data['store_id'],
                        $line['received_qty'],
                        $line['unit_price'],
                        $line['sales_price'],
                        $user->BC,
                        $user->username,
                        $line['serial_numbers'],
                        $line['wholesale_price'],
                        $line['batch_ranges']
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages([
                        "items.{$line['index']}.item_code" => $exception->getMessage(),
                    ]);
                }

                $this->warrantyService->recordPurchase(
                    $invoiceNo,
                    $data['invoice_date'],
                    $supplier->Code,
                    $line['item'],
                    $line['serial_numbers'],
                    $user->BC,
                    $user->username
                );

                if (
                    $line['item']->is_batch
                    && in_array($line['price_mode'], ['batch', 'average', 'last'], true)
                    && $line['item']->default_batch_price_mode !== $line['price_mode']
                ) {
                    $line['item']->forceFill([
                        'default_batch_price_mode' => $line['price_mode'],
                    ])->save();
                }

                if ($order) {
                    TPurchasesOrderDetail::query()
                        ->where('po_no', $order->po_no)
                        ->where('item_code', $line['item']->item_code)
                        ->increment('received_qty', $line['qty']);
                }
            }

            $this->recordSupplierLedger(
                $invoiceNo,
                $supplier->Code,
                0,
                $netAmount,
                'PURCHASE',
                $data['invoice_date'],
                $user
            );

            if ($paidAmount > 0) {
                $this->recordSupplierLedger(
                    $invoiceNo.'-PAID',
                    $supplier->Code,
                    $paidAmount,
                    0,
                    'PURCHASE_PAYMENT',
                    $data['invoice_date'],
                    $user
                );
            }

            $this->inventoryLedger->postGrn($invoiceNo, $data['invoice_date'], $netAmount, $cashPayment, $user);

            if ($chequePayment > 0) {
                $this->createSupplierCheque(
                    $invoiceNo,
                    'PURCHASE',
                    $data['invoice_date'],
                    $chequePayment,
                    $data['cheque'] ?? [],
                    $user
                );
            }

            if ($order) {
                $this->refreshOrderStatus($order);
            }

            return $receipt->load([
                'supplier',
                'order',
                'store',
                'details.item',
            ]);
        });
    }

    public function updateReceiptSerials(
        TPurchasesSum $receipt,
        int $detailId,
        array $serialNumbers,
        User $user
    ): TPurchasesSum {
        if ($receipt->BC !== $user->BC) {
            abort(404);
        }

        return DB::transaction(function () use ($receipt, $detailId, $serialNumbers, $user) {
            /** @var TPurchasesDetail|null $detail */
            $detail = $receipt->details()
                ->whereKey($detailId)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->first();

            if (! $detail) {
                throw ValidationException::withMessages([
                    'detail_id' => 'Purchase receipt detail was not found.',
                ]);
            }

            if (! $detail->item?->is_serialized) {
                throw ValidationException::withMessages([
                    'detail_id' => 'Only serialized receipt lines can be edited.',
                ]);
            }

            $oldSerials = $detail->serial_numbers ?? [];

            $serials = $this->stockService->replaceReceivedSerials(
                $receipt->Invoice_no,
                'GRN',
                $detail->Item_code,
                (int) $detail->store_id,
                $serialNumbers,
                $user->BC,
                $user->username
            );

            $detail->serial_numbers = $serials;
            $detail->UID = $user->username;
            $detail->save();

            $this->warrantyService->replacePurchaseSerials(
                $receipt->Invoice_no,
                Carbon::parse($receipt->Invoice_date)->toDateString(),
                $receipt->supplier_code,
                $detail->item,
                $oldSerials,
                $serials,
                $user->BC,
                $user->username
            );

            return $receipt->refresh()->load(['supplier', 'order', 'store', 'details.item']);
        });
    }


    public function createPayment(array $data, User $user): TSupplierPayment
    {
        return DB::transaction(function () use ($data, $user) {
            $supplier = $this->findSupplier($data['supplier_code'], $user->BC);
            $paymentNo = $this->nextNumber('SP', $user->BC, TSupplierPayment::class, 'Payment_no');

            $payment = new TSupplierPayment([
                'Payment_no' => $paymentNo,
                'status' => TSupplierPayment::STATUS_POSTED,
                'edit_count' => 0,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $this->applyPayment($payment, $data, $supplier, $user);
            $this->recordPaymentRevision($payment, 'created', null, $user);

            return $this->loadPayment($payment);
        });
    }

    /**
     * Edit a posted payment: reverse everything it did, then post the corrected
     * payment again under the same payment number.
     */
    public function updatePayment(int $paymentId, array $data, User $user): TSupplierPayment
    {
        $result = DB::transaction(function () use ($paymentId, $data, $user) {
            $payment = $this->lockPayment($paymentId, $user);
            $override = (bool) ($data['override_closed_day'] ?? false);
            $this->assertPaymentCorrectable($payment, $user);
            DayEnd::assertOpenOrOverride($payment->Payment_date->format('Y-m-d'), $user, $override);
            DayEnd::assertOpenOrOverride(Carbon::parse($data['payment_date'])->toDateString(), $user, $override);

            if (isset($data['supplier_code']) && $data['supplier_code'] !== $payment->Supplier_Code) {
                throw ValidationException::withMessages([
                    'supplier_code' => 'The supplier of a posted payment cannot be changed. Cancel it and create a new payment instead.',
                ]);
            }

            $before = $this->paymentSnapshot($payment);
            $editNo = (int) $payment->edit_count + 1;

            $this->reversePaymentEffects($payment, $data['reason'], now()->toDateString(), $editNo, $user);
            TSupplierInvoicePayment::query()
                ->where('BC', $user->BC)
                ->where('payment_no', $payment->Payment_no)
                ->delete();

            $supplier = $this->findSupplier($payment->Supplier_Code, $user->BC);
            $payment->fill([
                'edit_count' => $editNo,
                'last_edit_reason' => $data['reason'],
                'last_edited_by' => $user->username,
                'last_edited_at' => now(),
            ]);
            $this->applyPayment($payment, $data, $supplier, $user, $editNo);
            $this->recordPaymentRevision($payment, 'edited', $data['reason'], $user);

            return [$payment, $before];
        });

        [$payment, $before] = $result;
        app(ActivityLogger::class)->log(
            'supplier_payment_edited',
            'purchases',
            $payment->Payment_no,
            ['old' => $before, 'new' => $this->paymentSnapshot($payment) + ['reason' => $data['reason']]],
            'SupplierPayment',
            $payment->Payment_no
        );

        return $this->loadPayment($payment);
    }

    /** Cancel a posted payment: reverse its effects, keep the record for history. */
    public function cancelPayment(int $paymentId, string $reason, bool $overrideClosedDay, User $user): TSupplierPayment
    {
        $result = DB::transaction(function () use ($paymentId, $reason, $overrideClosedDay, $user) {
            $payment = $this->lockPayment($paymentId, $user);
            $this->assertPaymentCorrectable($payment, $user);
            DayEnd::assertOpenOrOverride($payment->Payment_date->format('Y-m-d'), $user, $overrideClosedDay);

            $before = $this->paymentSnapshot($payment);
            $reversalNo = (int) $payment->edit_count + 1;
            $this->reversePaymentEffects($payment, $reason, now()->toDateString(), $reversalNo, $user);

            $payment->fill([
                'status' => TSupplierPayment::STATUS_CANCELLED,
                'edit_count' => $reversalNo,
                'cancel_reason' => $reason,
                'cancelled_by' => $user->username,
                'cancelled_at' => now(),
            ])->save();
            $this->recordPaymentRevision($payment, 'cancelled', $reason, $user);

            return [$payment, $before];
        });

        [$payment, $before] = $result;
        app(ActivityLogger::class)->log(
            'supplier_payment_cancelled',
            'purchases',
            $payment->Payment_no,
            ['old' => $before + ['status' => 'posted'], 'new' => ['status' => 'cancelled', 'reason' => $reason]],
            'SupplierPayment',
            $payment->Payment_no
        );

        return $this->loadPayment($payment);
    }

    /** Whether a payment can be edited / cancelled, and why not. */
    public function paymentCorrectionCheck(int $paymentId, User $user): array
    {
        $payment = TSupplierPayment::query()
            ->whereKey($paymentId)
            ->where('BC', $user->BC)
            ->firstOrFail();
        $blockers = $this->paymentCorrectionBlockers($payment, $user);
        $date = $payment->Payment_date->format('Y-m-d');
        $dayClosed = DayEnd::isClosed($user->BC, $date);
        $canOverride = $user->isSuperAdmin();
        $allowed = $blockers === [] && (! $dayClosed || $canOverride);

        return [
            'payment_id' => $payment->id,
            'payment_no' => $payment->Payment_no,
            'can_edit' => $allowed,
            'can_cancel' => $allowed,
            'blockers' => $dayClosed && ! $canOverride
                ? array_merge($blockers, [DayEnd::closedMessage($date)])
                : $blockers,
            'day_closed' => $dayClosed,
            'can_override_closed_day' => $canOverride,
        ];
    }

    /** All payments of a supplier with full details, oldest first, with running totals. */
    public function supplierPaymentStatement(
        string $supplierCode,
        ?string $from,
        ?string $to,
        bool $includeCancelled,
        string $BC
    ): array {
        $supplier = $this->findSupplier($supplierCode, $BC);

        $payments = TSupplierPayment::query()
            ->where('BC', $BC)
            ->where('Supplier_Code', $supplierCode)
            ->when($from, fn ($query) => $query->whereDateIndexed('Payment_date', '>=', $from))
            ->when($to, fn ($query) => $query->whereDateIndexed('Payment_date', '<=', $to))
            ->when(! $includeCancelled, fn ($query) => $query->posted())
            ->with(['allocations.purchase', 'bankAccount', 'cheques.sourceBranch', 'revisions'])
            ->orderBy('Payment_date')
            ->orderBy('id')
            ->get();

        $running = 0.0;
        $rows = $payments->map(function (TSupplierPayment $payment) use (&$running) {
            if ($payment->status === TSupplierPayment::STATUS_POSTED) {
                $running = round($running + (float) $payment->Payment_Amount, 2);
            }
            $row = $payment->toArray();
            $row['running_total'] = $running;

            return $row;
        })->values();

        $posted = $payments->where('status', TSupplierPayment::STATUS_POSTED);
        $purchases = TPurchasesSum::query()
            ->where('BC', $BC)
            ->where('supplier_code', $supplierCode)
            ->get();

        return [
            'supplier' => $supplier,
            'date_from' => $from,
            'date_to' => $to,
            'summary' => [
                'payment_count' => $posted->count(),
                'cancelled_count' => TSupplierPayment::query()
                    ->where('BC', $BC)
                    ->where('Supplier_Code', $supplierCode)
                    ->where('status', TSupplierPayment::STATUS_CANCELLED)
                    ->when($from, fn ($query) => $query->whereDateIndexed('Payment_date', '>=', $from))
                    ->when($to, fn ($query) => $query->whereDateIndexed('Payment_date', '<=', $to))
                    ->count(),
                'total_paid' => round((float) $posted->sum('Payment_Amount'), 2),
                'cash' => round((float) $posted->sum('cash_payment'), 2),
                'card' => round((float) $posted->sum('card_payment'), 2),
                'cheque' => round((float) $posted->sum('cheque_payment'), 2),
                'bank_transfer' => round((float) $posted->sum('bank_transfer'), 2),
                'pending_cheques' => round((float) $posted
                    ->flatMap(fn (TSupplierPayment $payment) => $payment->cheques)
                    ->where('status', 'pending')
                    ->sum('amount'), 2),
                'total_purchases' => round((float) $purchases->sum('Net_Amount'), 2),
                'current_outstanding' => round(
                    $purchases->sum(fn (TPurchasesSum $purchase) => $this->purchaseOutstanding($purchase)),
                    2
                ),
            ],
            'payments' => $rows,
        ];
    }

    /**
     * Post a payment's allocations, ledger entry and cheques. The model may be new
     * (create) or already saved with its old effects reversed (edit).
     */
    private function applyPayment(
        TSupplierPayment $payment,
        array $data,
        Supplier $supplier,
        User $user,
        int $editNo = 0
    ): void {
        $cheques = $this->normalizeCheques($data);
        $chequeTotal = round(collect($cheques)->sum('amount'), 2);
        $paymentAmount = round((float) $data['payment_amount'], 2);
        $methodTotal = round(
            (float) ($data['cash_payment'] ?? 0)
            + (float) ($data['card_payment'] ?? 0)
            + $chequeTotal
            + (float) ($data['bank_transfer'] ?? 0),
            2
        );
        $allocationTotal = round(collect($data['allocations'])->sum('amount'), 2);
        $bankDetailId = $this->resolveBankDetailId($data, $user);

        if (abs($paymentAmount - $methodTotal) > 0.009) {
            throw ValidationException::withMessages([
                'payment_amount' => 'Payment methods must add up to the payment amount.',
            ]);
        }

        if (abs($paymentAmount - $allocationTotal) > 0.009) {
            throw ValidationException::withMessages([
                'allocations' => 'Invoice allocations must add up to the payment amount.',
            ]);
        }

        $purchases = collect();
        foreach ($data['allocations'] as $index => $allocation) {
            $purchase = TPurchasesSum::query()
                ->where('Invoice_no', $allocation['purchase_invoice_no'])
                ->where('supplier_code', $supplier->Code)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->first();

            if (! $purchase) {
                throw ValidationException::withMessages([
                    "allocations.{$index}.purchase_invoice_no" => 'Purchase invoice not found for this supplier.',
                ]);
            }

            $outstanding = $this->purchaseOutstanding($purchase);
            if ((float) $allocation['amount'] > $outstanding + 0.009) {
                throw ValidationException::withMessages([
                    "allocations.{$index}.amount" => "Only {$outstanding} remains outstanding on {$purchase->Invoice_no}.",
                ]);
            }

            $purchases->put($purchase->Invoice_no, $purchase);
        }

        $payment->fill([
            'Payment_date' => $data['payment_date'],
            'Supplier_Code' => $supplier->Code,
            'Supplier_Name' => $supplier->name,
            'Supplier_Phone' => $supplier->phone,
            'Payment_note' => $data['payment_note'] ?? null,
            'Payment_Amount' => $paymentAmount,
            'cash_payment' => round((float) ($data['cash_payment'] ?? 0), 2),
            'card_payment' => round((float) ($data['card_payment'] ?? 0), 2),
            'cheque_payment' => $chequeTotal,
            'bank_transfer' => round((float) ($data['bank_transfer'] ?? 0), 2),
            'bank_detail_id' => $bankDetailId,
        ]);
        $payment->save();

        foreach ($data['allocations'] as $allocation) {
            TSupplierInvoicePayment::create([
                'payment_no' => $payment->Payment_no,
                'purchase_invoice_no' => $allocation['purchase_invoice_no'],
                'amount_allocated' => $allocation['amount'],
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $purchase = $purchases->get($allocation['purchase_invoice_no']);
            $purchase->paid_amount = round(
                (float) $purchase->paid_amount + (float) $allocation['amount'],
                2
            );
            $purchase->payment_status = $this->purchaseOutstanding($purchase) <= 0.009
                ? 'paid'
                : 'partial';
            $purchase->save();
        }

        // Re-posts after an edit get their own number so ledger rows stay traceable.
        $ledgerNo = $editNo > 0 ? "{$payment->Payment_no}-E{$editNo}" : $payment->Payment_no;
        $this->recordSupplierLedger(
            $ledgerNo,
            $supplier->Code,
            $paymentAmount,
            0,
            'SUPPLIER_PAYMENT',
            Carbon::parse($data['payment_date'])->toDateString(),
            $user
        );
        $this->postPaymentJournal($payment, $ledgerNo, Carbon::parse($data['payment_date'])->toDateString(), $user);

        foreach ($cheques as $cheque) {
            $this->createSupplierCheque(
                $payment->Payment_no,
                'SUPPLIER_PAYMENT',
                Carbon::parse($data['payment_date'])->toDateString(),
                (float) $cheque['amount'],
                $cheque,
                $user
            );
        }
    }

    /**
     * GL for the non-cheque tender: Dr Accounts Payable / Cr Bank (card + transfer) and Cash.
     * Cheques post their own entries (SUPPLIER_CHEQUE_ISSUE, then the withdrawal).
     */
    private function postPaymentJournal(TSupplierPayment $payment, string $number, string $date, User $user): void
    {
        $bank = round((float) $payment->card_payment + (float) $payment->bank_transfer, 2);
        $cash = round((float) $payment->cash_payment, 2);
        $total = round($bank + $cash, 2);
        if ($total <= 0) {
            return;
        }

        $this->accountingService->postJournal('SUPPLIER_PAYMENT', $number, $date, [
            ['account' => AccountingService::ACCOUNTS_PAYABLE, 'debit' => $total],
            ['account' => AccountingService::BANK, 'credit' => $bank],
            ['account' => AccountingService::CASH, 'credit' => $cash],
        ], $user);
    }

    /** Undo allocations, supplier ledger, pending cheques and their GL postings. */
    private function reversePaymentEffects(
        TSupplierPayment $payment,
        string $reason,
        string $date,
        int $reversalNo,
        User $user
    ): void {
        $allocations = TSupplierInvoicePayment::query()
            ->where('BC', $user->BC)
            ->where('payment_no', $payment->Payment_no)
            ->orderBy('id')
            ->get();

        foreach ($allocations as $allocation) {
            $purchase = TPurchasesSum::query()
                ->where('Invoice_no', $allocation->purchase_invoice_no)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->first();
            if (! $purchase) {
                continue;
            }

            $purchase->paid_amount = max(0, round(
                (float) $purchase->paid_amount - (float) $allocation->amount_allocated,
                2
            ));
            $purchase->payment_status = $this->purchaseOutstanding($purchase) <= 0.009
                ? 'paid'
                : ((float) $purchase->paid_amount > 0.009 ? 'partial' : 'unpaid');
            $purchase->save();
        }

        $number = "{$payment->Payment_no}-R{$reversalNo}";
        $this->recordSupplierLedger(
            $number,
            $payment->Supplier_Code,
            0,
            (float) $payment->Payment_Amount,
            // Ledger type columns are varchar(20).
            'SUP_PAYMENT_REV',
            $date,
            $user
        );

        // Mirror the GL journal of the posting being replaced (cash / card / transfer part).
        $postingNo = (int) $payment->edit_count > 0
            ? "{$payment->Payment_no}-E{$payment->edit_count}"
            : $payment->Payment_no;
        $this->documentReversalService->reverseGl([$postingNo], $reversalNo, $date, $user);

        $cheques = TSupCheque::query()
            ->where('BC', $user->BC)
            ->where('trans_type', 'SUPPLIER_PAYMENT')
            ->where('trans_no', $payment->Payment_no)
            ->where('status', 'pending')
            ->lockForUpdate()
            ->get();

        foreach ($cheques as $cheque) {
            $cheque->update([
                'status' => 'cancelled',
                'return_reason' => $reason,
                'processed_by' => $user->id,
                'status_changed_at' => now(),
            ]);
            ChequeStatusHistory::create([
                'cheque_type' => 'supplier',
                'cheque_id' => $cheque->id,
                'from_status' => 'pending',
                'to_status' => 'cancelled',
                'action_date' => $date,
                'reason' => "Supplier payment {$payment->Payment_no} changed: {$reason}",
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $this->chequeEntryService->reverseSupplierWithdrawal(
                $cheque,
                "Supplier payment {$payment->Payment_no} changed: {$reason}",
                $user
            );
        }

        if ($cheques->isNotEmpty()) {
            $this->documentReversalService->reverseGl(
                $cheques->map(fn (TSupCheque $cheque) => "SUP-CHQ-{$cheque->id}-ISSUE")->all(),
                $reversalNo,
                $date,
                $user
            );
        }
    }

    /** @return list<string> */
    private function paymentCorrectionBlockers(TSupplierPayment $payment, User $user): array
    {
        $blockers = [];

        if ($payment->status === TSupplierPayment::STATUS_CANCELLED) {
            $blockers[] = 'This payment is already cancelled.';
        }

        TSupCheque::query()
            ->where('BC', $user->BC)
            ->where('trans_type', 'SUPPLIER_PAYMENT')
            ->where('trans_no', $payment->Payment_no)
            ->whereNotIn('status', ['pending', 'cancelled'])
            ->get(['cheques_no', 'status'])
            ->each(function (TSupCheque $cheque) use (&$blockers) {
                $blockers[] = "Cheque {$cheque->cheques_no} is already {$cheque->status}.";
            });

        return $blockers;
    }

    private function assertPaymentCorrectable(TSupplierPayment $payment, User $user): void
    {
        $blockers = $this->paymentCorrectionBlockers($payment, $user);
        if ($blockers !== []) {
            throw ValidationException::withMessages(['payment' => implode(' ', $blockers)]);
        }
    }

    private function lockPayment(int $paymentId, User $user): TSupplierPayment
    {
        return TSupplierPayment::query()
            ->whereKey($paymentId)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->firstOrFail();
    }

    private function loadPayment(TSupplierPayment $payment): TSupplierPayment
    {
        return $payment->refresh()->load([
            'supplier',
            'allocations.purchase',
            'bankAccount',
            'cheques.sourceBranch',
            'revisions',
        ]);
    }

    /**
     * Accepts `cheques` (list, each with its own amount) or the legacy single `cheque`
     * object that takes the whole `cheque_payment`.
     *
     * @return list<array<string, mixed>>
     */
    private function normalizeCheques(array $data): array
    {
        $cheques = collect($data['cheques'] ?? [])
            ->filter(fn ($cheque) => is_array($cheque))
            ->values();

        if ($cheques->isEmpty() && (float) ($data['cheque_payment'] ?? 0) > 0) {
            $cheques = collect([array_merge($data['cheque'] ?? [], [
                'amount' => (float) $data['cheque_payment'],
            ])]);
        }

        foreach ($cheques as $index => $cheque) {
            if ((float) ($cheque['amount'] ?? 0) <= 0) {
                throw ValidationException::withMessages([
                    "cheques.{$index}.amount" => 'Each cheque needs an amount greater than zero.',
                ]);
            }
        }

        $duplicate = $cheques
            ->map(fn ($cheque) => ($cheque['bank_id'] ?? '').'|'.trim((string) ($cheque['cheque_no'] ?? '')))
            ->duplicates()
            ->keys()
            ->first();
        if ($duplicate !== null) {
            throw ValidationException::withMessages([
                "cheques.{$duplicate}.cheque_no" => 'The same cheque number is entered twice.',
            ]);
        }

        return $cheques
            ->map(fn ($cheque) => array_merge($cheque, ['amount' => round((float) $cheque['amount'], 2)]))
            ->all();
    }

    private function paymentSnapshot(TSupplierPayment $payment): array
    {
        $payment->loadMissing(['bankAccount']);
        $allocations = TSupplierInvoicePayment::query()
            ->where('payment_no', $payment->Payment_no)
            ->where('BC', $payment->BC)
            ->orderBy('id')
            ->get();
        $cheques = TSupCheque::query()
            ->where('trans_type', 'SUPPLIER_PAYMENT')
            ->where('trans_no', $payment->Payment_no)
            ->where('BC', $payment->BC)
            ->orderBy('id')
            ->get();

        return [
            'payment_no' => $payment->Payment_no,
            'payment_date' => $payment->Payment_date?->format('Y-m-d'),
            'status' => $payment->status,
            'note' => $payment->Payment_note,
            'amount' => round((float) $payment->Payment_Amount, 2),
            'cash' => round((float) $payment->cash_payment, 2),
            'card' => round((float) $payment->card_payment, 2),
            'cheque' => round((float) $payment->cheque_payment, 2),
            'bank_transfer' => round((float) $payment->bank_transfer, 2),
            'bank_account' => $payment->bankAccount
                ? "{$payment->bankAccount->bank_name} {$payment->bankAccount->account_no}"
                : null,
            'allocations' => $allocations->map(fn (TSupplierInvoicePayment $allocation) => [
                'invoice_no' => $allocation->purchase_invoice_no,
                'amount' => round((float) $allocation->amount_allocated, 2),
            ])->all(),
            'cheques' => $cheques->map(fn (TSupCheque $cheque) => [
                'bank' => $cheque->bank,
                'branch_code' => $cheque->branch_code,
                'cheque_no' => $cheque->cheques_no,
                'account_no' => $cheque->acc_no,
                'release_date' => $cheque->release_date?->format('Y-m-d'),
                'amount' => round((float) $cheque->amount, 2),
                'status' => $cheque->status,
            ])->all(),
        ];
    }

    private function recordPaymentRevision(TSupplierPayment $payment, string $action, ?string $reason, User $user): void
    {
        TSupplierPaymentRevision::create([
            'payment_no' => $payment->Payment_no,
            'revision_no' => (int) $payment->edit_count,
            'action' => $action,
            'reason' => $reason,
            'snapshot' => $this->paymentSnapshot($payment),
            'BC' => $user->BC,
            'UID' => $user->username,
            'created_at' => now(),
        ]);
    }

    public function createReturn(array $data, User $user): TPurchaseReturnSum
    {
        return DB::transaction(function () use ($data, $user) {
            $purchase = TPurchasesSum::query()
                ->where('Invoice_no', $data['grn_no'])
                ->where('BC', $user->BC)
                ->with(['details.item'])
                ->lockForUpdate()
                ->firstOrFail();
            if ($purchase->is_opening) {
                throw ValidationException::withMessages([
                    'grn_no' => 'Opening balances from the old system have no items to return.',
                ]);
            }

            $returnNo = $this->nextNumber('PR', $user->BC, TPurchaseReturnSum::class, 'return_no');
            // The header discount is not stored per line, so spread it across lines by net value.
            $linesNet = (float) $purchase->details->sum('Net_value');
            $headerFactor = $linesNet > 0 ? (float) $purchase->Net_Amount / $linesNet : 0.0;
            $preparedLines = [];
            $returnTotal = 0.0;

            foreach ($data['items'] as $index => $line) {
                $detail = $purchase->details->firstWhere('id', (int) $line['purchase_detail_id']);
                if (! $detail) {
                    throw ValidationException::withMessages([
                        "items.{$index}.purchase_detail_id" => 'The selected line does not belong to this GRN.',
                    ]);
                }

                $previousReturns = TPurchaseReturnDetail::query()
                    ->where('purchase_detail_id', $detail->id)
                    ->get(['qty', 'serial_numbers']);
                $receivedQty = (int) $detail->QTY + (int) $detail->free_qty;
                $returnable = $receivedQty - (int) $previousReturns->sum('qty');
                $qty = (int) $line['qty'];

                if ($qty > $returnable) {
                    throw ValidationException::withMessages([
                        "items.{$index}.qty" => "Only {$returnable} units remain returnable.",
                    ]);
                }

                $serialNumbers = $line['serial_numbers'] ?? [];
                if ($detail->item?->is_serialized) {
                    $returnedSerials = $previousReturns->pluck('serial_numbers')->flatten()->filter();
                    $availableSerials = collect($detail->serial_numbers ?? [])->diff($returnedSerials);
                    if (collect($serialNumbers)->diff($availableSerials)->isNotEmpty()) {
                        throw ValidationException::withMessages([
                            "items.{$index}.serial_numbers" => 'Returned serial numbers must belong to this GRN line and not be returned already.',
                        ]);
                    }
                }

                $unitCost = round((float) $detail->Net_value / max(1, $receivedQty) * $headerFactor, 2);
                $amount = round($unitCost * $qty, 2);
                $preparedLines[] = [
                    'index' => $index,
                    'detail' => $detail,
                    'qty' => $qty,
                    'unit_cost' => $unitCost,
                    'amount' => $amount,
                    'serial_numbers' => $serialNumbers,
                ];
                $returnTotal += $amount;
            }

            $returnTotal = round($returnTotal, 2);
            $payableAdjustment = min($returnTotal, $this->purchaseOutstanding($purchase));
            $refundAmount = round($returnTotal - $payableAdjustment, 2);

            $return = TPurchaseReturnSum::create([
                'return_no' => $returnNo,
                'return_date' => $data['return_date'],
                'grn_no' => $purchase->Invoice_no,
                'supplier_code' => $purchase->supplier_code,
                'store_id' => $purchase->store_id,
                'reason' => $data['reason'] ?? null,
                'total_amount' => $returnTotal,
                'payable_adjustment' => $payableAdjustment,
                'refund_amount' => $refundAmount,
                'refund_method' => $refundAmount > 0 ? ($data['refund_method'] ?? 'cash') : null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            foreach ($preparedLines as $line) {
                $detail = $line['detail'];
                TPurchaseReturnDetail::create([
                    'return_no' => $returnNo,
                    'purchase_detail_id' => $detail->id,
                    'item_code' => $detail->Item_code,
                    'batch_no' => $detail->batch_no,
                    'store_id' => $detail->store_id,
                    'qty' => $line['qty'],
                    'unit_cost' => $line['unit_cost'],
                    'amount' => $line['amount'],
                    'serial_numbers' => $line['serial_numbers'],
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);

                try {
                    $this->stockService->dispatchStock(
                        $returnNo,
                        'PUR-RET',
                        $detail->Item_code,
                        $detail->batch_no,
                        (int) $detail->store_id,
                        $line['qty'],
                        $user->BC,
                        $user->username,
                        $line['serial_numbers'] ?: null
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages([
                        "items.{$line['index']}.qty" => $exception->getMessage(),
                    ]);
                }

                $this->warrantyService->recordSupplierReturn(
                    $detail->item,
                    $line['serial_numbers'],
                    $user->BC,
                    $user->username
                );
            }

            $purchase->returned_amount = round((float) $purchase->returned_amount + $returnTotal, 2);
            $purchase->payment_status = $this->purchaseOutstanding($purchase) <= 0.009
                ? 'paid'
                : ((float) $purchase->paid_amount > 0 ? 'partial' : 'unpaid');
            $purchase->save();

            $this->recordSupplierLedger(
                $returnNo,
                $purchase->supplier_code,
                $returnTotal,
                0,
                'PURCHASE_RETURN',
                $data['return_date'],
                $user
            );

            if ($refundAmount > 0) {
                $this->recordSupplierLedger(
                    $returnNo.'-REFUND',
                    $purchase->supplier_code,
                    0,
                    $refundAmount,
                    'PUR_RETURN_REFUND',
                    $data['return_date'],
                    $user
                );
            }

            $this->inventoryLedger->postPurchaseReturn(
                $returnNo,
                $data['return_date'],
                $returnTotal,
                $refundAmount,
                $refundAmount > 0 ? ($data['refund_method'] ?? 'cash') : null,
                $user
            );

            return $return->load(['purchase', 'supplier', 'store', 'details.item']);
        });
    }

    public function supplierOutstanding(string $supplierCode, string $BC): array
    {
        $supplier = $this->findSupplier($supplierCode, $BC);
        $purchases = TPurchasesSum::query()
            ->where('supplier_code', $supplierCode)
            ->where('BC', $BC)
            ->orderBy('Invoice_date')
            ->get()
            ->map(function (TPurchasesSum $purchase) {
                $outstanding = $this->purchaseOutstanding($purchase);

                return [
                    'invoice_no' => $purchase->Invoice_no,
                    'invoice_date' => $purchase->Invoice_date?->toDateString(),
                    'reference_no' => $purchase->Ref_no,
                    'net_amount' => (float) $purchase->Net_Amount,
                    'paid_amount' => (float) $purchase->paid_amount,
                    'returned_amount' => (float) $purchase->returned_amount,
                    'outstanding' => $outstanding,
                    'payment_status' => $purchase->payment_status,
                ];
            })
            ->filter(fn (array $purchase) => $purchase['outstanding'] > 0.009)
            ->values();

        return [
            'supplier' => $supplier,
            'total_outstanding' => round($purchases->sum('outstanding'), 2),
            'invoices' => $purchases,
        ];
    }

    private function prepareOrderLines(array $requestLines, Collection $items): array
    {
        $grossAmount = 0.0;
        $lines = [];

        foreach ($requestLines as $line) {
            $item = $items->get($line['item_code']);
            $qty = (int) $line['qty'];
            $unitPrice = round((float) $line['unit_price'], 2);
            $netValue = round($qty * $unitPrice, 2);
            $grossAmount += $netValue;
            $lines[] = [
                'item_code' => $item->item_code,
                'item_description' => $item->item_description,
                'qty' => $qty,
                'received_qty' => 0,
                'unit_price' => $unitPrice,
                'net_value' => $netValue,
            ];
        }

        return [round($grossAmount, 2), $lines];
    }

    private function findSupplier(string $supplierCode, string $BC): Supplier
    {
        return Supplier::query()
            ->where('Code', $supplierCode)
            ->where('BC', $BC)
            ->firstOrFail();
    }

    private function findItems(array $lines, string $BC): Collection
    {
        $itemCodes = collect($lines)->pluck('item_code')->unique()->values();
        $items = Item::query()
            ->where('BC', $BC)
            ->whereIn('item_code', $itemCodes)
            ->get()
            ->keyBy('item_code');

        if ($items->count() !== $itemCodes->count()) {
            throw ValidationException::withMessages([
                'items' => 'One or more selected items do not belong to this branch.',
            ]);
        }

        return $items;
    }

    private function purchaseOutstanding(TPurchasesSum $purchase): float
    {
        return max(
            0,
            round(
                (float) $purchase->Net_Amount - (float) $purchase->paid_amount - (float) $purchase->returned_amount,
                2
            )
        );
    }

    private function resolveDiscountAmount(
        float $baseAmount,
        float $discountValue,
        string $discountType,
        string $field
    ): float {
        if ($discountValue <= 0) {
            return 0.0;
        }

        if ($discountType === 'percent') {
            if ($discountValue > 100) {
                throw ValidationException::withMessages([
                    $field => 'Percentage discount cannot exceed 100%.',
                ]);
            }

            return round($baseAmount * $discountValue / 100, 2);
        }

        if ($discountValue > $baseAmount + 0.009) {
            throw ValidationException::withMessages([
                $field => 'Discount cannot exceed the applicable amount.',
            ]);
        }

        return round($discountValue, 2);
    }

    private function refreshOrderStatus(TPurchaseOrderSum $order): void
    {
        $order->load('details');
        $ordered = $order->details->sum('qty');
        $received = $order->details->sum('received_qty');
        $order->status = $received >= $ordered ? 'received' : 'partially_received';
        $order->save();
    }

    private function recordSupplierLedger(
        string $number,
        string $supplierCode,
        float $debit,
        float $credit,
        string $type,
        string $date,
        User $user
    ): void {
        TSupPurchaseTrance::create([
            'no' => $number,
            'supplier' => $supplierCode,
            'dr_trnce_code' => $debit > 0 ? $type : '',
            'dr_trnce_no' => $debit > 0 ? $number : '',
            'dr_amount' => $debit,
            'cr_trnce_code' => $credit > 0 ? $type : '',
            'cr_trnce_no' => $credit > 0 ? $number : '',
            'cr_amount' => $credit,
            'trance_type' => $type,
            'trance_no' => $number,
            'dDate' => $date,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);
    }

    private function createSupplierCheque(
        string $transactionNumber,
        string $transactionType,
        string $transactionDate,
        float $amount,
        array $cheque,
        User $user
    ): void {
        $this->chequeEntryService->createSupplier(
            $transactionNumber,
            $transactionType,
            $transactionDate,
            $amount,
            $cheque,
            $user
        );
    }

    private function resolveBankDetailId(array $data, User $user): ?int
    {
        $nonChequeBankTotal = round(
            (float) ($data['card_payment'] ?? 0) + (float) ($data['bank_transfer'] ?? 0),
            2
        );

        if ($nonChequeBankTotal <= 0) {
            return null;
        }

        $bank = BankDetail::query()
            ->whereKey($data['bank_detail_id'] ?? null)
            ->where('BC', $user->BC)
            ->first();

        if (! $bank) {
            throw ValidationException::withMessages([
                'bank_detail_id' => 'Select the internal bank account used for card or transfer payments.',
            ]);
        }

        return (int) $bank->id;
    }

    private function nextNumber(
        string $prefix,
        string $BC,
        string $modelClass,
        string $column
    ): string {
        $date = now()->format('Ymd');
        $base = "{$prefix}-{$BC}-{$date}-";
        $sequence = $modelClass::query()
            ->where($column, 'like', $base.'%')
            ->count() + 1;

        do {
            $number = $base.str_pad((string) $sequence, 4, '0', STR_PAD_LEFT);
            $sequence++;
        } while ($modelClass::query()->where($column, $number)->exists());

        return $number;
    }
}
