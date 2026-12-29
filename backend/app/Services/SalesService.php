<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\TAdvancCusPayment;
use App\Models\TCustomerAccountTrance;
use App\Models\TCustomerAdvanceAllocation;
use App\Models\TCustomerInvoicePayment;
use App\Models\TCustomerPayment;
use App\Models\TInvoiceDeil;
use App\Models\TInvoiceSum;
use App\Models\THirePurchaseSum;
use App\Models\TSalesReturnDetail;
use App\Models\TSalesReturnSum;
use App\Models\User;
use App\Support\Discount;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use App\Support\DayEnd;
use App\Support\Features;
use App\Support\Nic;

class SalesService
{
    public function __construct(
        private readonly StockService $stockService,
        private readonly AccountingService $accountingService,
        private readonly ChequeEntryService $chequeEntryService,
        private readonly WarrantyService $warrantyService,
        private readonly ItemPricingService $pricingService,
        private readonly DocumentReversalService $reversalService,
        private readonly DocumentNumberService $documentNumbers,
        private readonly InventoryLedgerService $inventoryLedger,
        private readonly SeizedStockService $seizedStock
    ) {}

    public function createAdvance(array $data, User $user): TAdvancCusPayment
    {
        return DB::transaction(function () use ($data, $user) {
            $customer = $this->findCustomer($data['customer_code'], $user->BC, true);
            $amount = round((float) $data['amount'], 2);
            $methodTotal = $this->paymentMethodTotal($data);
            $bankDetailId = $this->resolveBankDetailId($data, $user);

            if (abs($amount - $methodTotal) > 0.009) {
                throw ValidationException::withMessages([
                    'amount' => 'Payment methods must add up to the advance amount.',
                ]);
            }

            $paymentNo = $this->nextNumber('ADV', $user->BC, TAdvancCusPayment::class, 'payment_no');
            $advance = TAdvancCusPayment::create([
                'payment_no' => $paymentNo,
                'payment_date' => $data['payment_date'],
                'customer_code' => $customer->Code,
                'customer_nic' => $customer->NIC,
                'customer_name' => $customer->name,
                'customer_phone' => $customer->phone,
                'payment_note' => $data['payment_note'] ?? null,
                'amount' => $amount,
                'remaining_amount' => $amount,
                'cash_payment' => $data['cash_payment'] ?? 0,
                'card_payment' => $data['card_payment'] ?? 0,
                'cheque_payment' => $data['cheque_payment'] ?? 0,
                'bank_transfer' => $data['bank_transfer'] ?? 0,
                'bank_detail_id' => $bankDetailId,
                'is_carried_forward' => false,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $customer->advance_balance = round((float) $customer->advance_balance + $amount, 2);
            $customer->save();

            TCustomerAccountTrance::record(
                $paymentNo,
                $customer->Code,
                0,
                $amount,
                'CUSTOMER_ADVANCE',
                $data['payment_date'],
                $user
            );

            $this->postAdvanceReceiptMethods($paymentNo, $data['payment_date'], $data, $user);

            if ((float) ($data['cheque_payment'] ?? 0) > 0) {
                $this->createCustomerCheque(
                    $paymentNo,
                    'CUSTOMER_ADVANCE',
                    $data['payment_date'],
                    (float) $data['cheque_payment'],
                    $data['cheque'] ?? [],
                    $user
                );
            }

            return $advance->load(['customer', 'allocations', 'bankAccount']);
        });
    }

    public function createInvoice(array $data, User $user): TInvoiceSum
    {
        return DB::transaction(fn () => $this->persistInvoice($data, $user));
    }

    /**
     * Posts an invoice. With $existing the header row and number are reused (invoice edit) and
     * the GL / customer ledger postings go under $postingNo ({invoice}-E{n}) on $postingDate,
     * because the original numbers are already taken by the reversed version.
     */
    private function persistInvoice(
        array $data,
        User $user,
        ?TInvoiceSum $existing = null,
        ?string $postingNo = null,
        ?string $postingDate = null
    ): TInvoiceSum {
        $customer = $this->findCustomer($data['customer_code'], $user->BC, true);
        $items = $this->findItems($data['items'], $user->BC);
        $invoiceNo = $existing?->Invoice_no ?? $this->documentNumbers->next(
            'sales_invoice',
            $user->BC,
            TInvoiceSum::class,
            'Invoice_no',
            fn () => $this->nextNumber('INV', $user->BC, TInvoiceSum::class, 'Invoice_no')
        );
        $postingNo ??= $invoiceNo;
        $postingDate ??= $data['invoice_date'];
        $preparedLines = [];
        $grossAmount = 0.0;
        $bankDetailId = $this->resolveBankDetailId($data, $user);

        foreach ($data['items'] as $index => $line) {
            $item = $items->get($line['item_code']);
            $qty = (int) $line['qty'];
            $batchNo = $item->is_batch ? ($line['batch_no'] ?? null) : null;
            $priceType = $this->pricingService->normalizePriceType($item, $line['price_type'] ?? null);
            // Repossessed units sell at their own resale price, outside the item's price rules.
            $seizedMatches = $this->seizedStock->resolveLine(
                $user->BC,
                $item,
                $batchNo,
                $line['serial_numbers'] ?? [],
                $qty,
                isset($line['seizure_detail_id']) ? (int) $line['seizure_detail_id'] : null,
                $index
            );
            $isSeized = $seizedMatches !== [];

            if ($item->sales_criteria_enabled && ! $item->wholesale_enabled) {
                if ($item->min_sales_qty !== null && $qty < (int) $item->min_sales_qty) {
                    throw ValidationException::withMessages([
                        "items.{$index}.qty" => "Minimum sales quantity for {$item->item_description} is {$item->min_sales_qty}.",
                    ]);
                }

                if ($item->max_sales_qty !== null && $qty > (int) $item->max_sales_qty) {
                    throw ValidationException::withMessages([
                        "items.{$index}.qty" => "Maximum sales quantity for {$item->item_description} is {$item->max_sales_qty}.",
                    ]);
                }
            }

            if ($item->is_batch) {
                $batch = ItemBatch::query()
                    ->where('batch_no', $batchNo)
                    ->where('item_code', $item->item_code)
                    ->where('store_id', $data['store_id'])
                    ->where('BC', $user->BC)
                    ->lockForUpdate()
                    ->first();

                if (! $batch) {
                    throw ValidationException::withMessages([
                        "items.{$index}.batch_no" => 'The selected batch is not available in this store.',
                    ]);
                }

                $priceMode = $isSeized ? 'batch' : ($item->default_batch_price_mode ?: 'batch');
                $rangeBatch = $batch;

                if ($priceMode === 'average') {
                    $availableBatches = ItemBatch::query()
                        ->where('item_code', $item->item_code)
                        ->where('store_id', $data['store_id'])
                        ->where('BC', $user->BC)
                        ->where('qty_in_hand', '>', 0)
                        ->lockForUpdate()
                        ->get();

                    $totalQty = (int) $availableBatches->sum('qty_in_hand');
                    $unitPrice = $totalQty > 0
                        ? round(
                            $availableBatches->sum(fn (ItemBatch $candidate) => $this->pricingService->batchPrice($candidate, $priceType) * (int) $candidate->qty_in_hand) / $totalQty,
                            2
                        )
                        : round($this->pricingService->batchPrice($batch, $priceType), 2);
                    $rangeBatch = $availableBatches->sortByDesc('id')->first() ?? $batch;
                } elseif ($priceMode === 'last') {
                    $latestBatch = ItemBatch::query()
                        ->where('item_code', $item->item_code)
                        ->where('store_id', $data['store_id'])
                        ->where('BC', $user->BC)
                        ->where('qty_in_hand', '>', 0)
                        ->orderByDesc('id')
                        ->lockForUpdate()
                        ->first();

                    $unitPrice = round($this->pricingService->batchPrice($latestBatch ?? $batch, $priceType), 2);
                    $rangeBatch = $latestBatch ?? $batch;
                } else {
                    $unitPrice = round($this->pricingService->batchPrice($batch, $priceType), 2);
                }
            } else {
                $unitPrice = round(
                    (float) ($line['unit_price'] ?? ($isSeized
                        ? $seizedMatches[0]['detail']->resale_price
                        : $this->pricingService->standardPrice($item, $priceType))),
                    2
                );
            }

            if (! $isSeized) {
                $this->pricingService->assertTierRules(
                    $item,
                    $priceType,
                    $qty,
                    $unitPrice,
                    $index,
                    $item->is_batch ? $rangeBatch ?? $batch ?? null : null
                );
            }

            if (! $isSeized && $item->sales_criteria_enabled && ! $item->wholesale_enabled) {
                if ($item->min_sales_price !== null && $unitPrice < (float) $item->min_sales_price) {
                    throw ValidationException::withMessages([
                        "items.{$index}.unit_price" => "Minimum sales price for {$item->item_description} is {$item->min_sales_price}.",
                    ]);
                }

                if ($item->max_sales_price !== null && $unitPrice > (float) $item->max_sales_price) {
                    if (! Features::enabled(Features::SELL_ABOVE_MAX_PRICE)) {
                        throw ValidationException::withMessages([
                            "items.{$index}.unit_price" => "Maximum sales price for {$item->item_description} is {$item->max_sales_price}.",
                        ]);
                    }
                }
            }

            $lineGross = round($qty * $unitPrice, 2);
            $lineDiscountType = $line['discount_type'] ?? 'amount';
            $lineDiscountValue = round((float) ($line['discount'] ?? 0), 2);
            $lineDiscount = Discount::resolve(
                $lineGross,
                $lineDiscountValue,
                $lineDiscountType,
                "items.{$index}.discount"
            );
            $netValue = round($lineGross - $lineDiscount, 2);

            if ($netValue < 0) {
                throw ValidationException::withMessages([
                    "items.{$index}.discount" => 'Line discount cannot exceed the line value.',
                ]);
            }

            $preparedLines[] = [
                'index' => $index,
                'item' => $item,
                'qty' => $qty,
                'unit_price' => $unitPrice,
                'price_type' => $priceType,
                'discount' => $lineDiscount,
                'discount_type' => $lineDiscountType,
                'discount_value' => $lineDiscountValue,
                'net_value' => $netValue,
                'batch_no' => $batchNo,
                'serial_numbers' => $line['serial_numbers'] ?? [],
                'seized' => $seizedMatches,
            ];
            $grossAmount += $lineGross;
        }

        $lineDiscounts = collect($preparedLines)->sum('discount');
        $headerDiscountType = $data['discount_type'] ?? 'amount';
        $headerDiscountValue = round((float) ($data['discount'] ?? 0), 2);
        $headerDiscount = Discount::resolve(
            round($grossAmount - $lineDiscounts, 2),
            $headerDiscountValue,
            $headerDiscountType,
            'discount'
        );
        $netAmount = round($grossAmount - $lineDiscounts - $headerDiscount, 2);

        if ($netAmount < 0) {
            throw ValidationException::withMessages([
                'discount' => 'Discount cannot exceed the invoice gross amount.',
            ]);
        }

        $advanceApplied = round((float) ($data['advance_amount'] ?? 0), 2);
        if ($advanceApplied > $customer->advanceBalanceIn($user->BC) + 0.009) {
            throw ValidationException::withMessages([
                'advance_amount' => 'Advance applied exceeds the customer advance balance.',
            ]);
        }
        if ($advanceApplied > $netAmount + 0.009) {
            throw ValidationException::withMessages([
                'advance_amount' => 'Advance applied cannot exceed the invoice net amount.',
            ]);
        }

        $methodTotal = $this->paymentMethodTotal($data);
        $paidAmount = round($advanceApplied + $methodTotal, 2);
        if ($paidAmount > $netAmount + 0.009) {
            throw ValidationException::withMessages([
                'cash_payment' => 'Invoice payments cannot exceed the invoice net amount.',
            ]);
        }

        $creditAmount = round($netAmount - $paidAmount, 2);

        // Customers may be created without a NIC (cash customers), but
        // anything left on credit needs a valid NIC.
        if ($creditAmount > 0.009 && ! Nic::isValid($customer->NIC)) {
            throw ValidationException::withMessages([
                'customer_code' => blank($customer->NIC)
                    ? "Customer {$customer->Code} has no NIC. Take full payment, or add a valid NIC on the Customers page before a credit sale."
                    : "Customer {$customer->Code} has an invalid NIC ({$customer->NIC}). Take full payment, or correct the NIC on the Customers page before a credit sale.",
            ]);
        }

        $paymentStatus = $creditAmount <= 0.009
            ? 'paid'
            : ($paidAmount > 0 ? 'partial' : 'unpaid');

        $header = [
            'Invoice_no' => $invoiceNo,
            'reference_no' => $data['reference_no'] ?? null,
            'invoice_note' => array_key_exists('invoice_note', $data) ? $data['invoice_note'] : $existing?->invoice_note,
            'Invoice_date' => $data['invoice_date'],
            'customer_code' => $customer->Code,
            'store_id' => $data['store_id'],
            'salesman_id' => $data['salesman_id'] ?? null,
            'Customer_NIC' => $customer->NIC,
            'Customer_Name' => $customer->name,
            'Customer_Phone' => $customer->phone,
            'Customer_Address' => $customer->address,
            'Gross_Amount' => $grossAmount,
            'Discount' => $lineDiscounts + $headerDiscount,
            'discount_type' => $headerDiscountType,
            'discount_value' => $headerDiscountValue,
            'Net_Amount' => $netAmount,
            'Cash_Pay' => $data['cash_payment'] ?? 0,
            'card_payment' => $data['card_payment'] ?? 0,
            'Credite' => $creditAmount,
            'Cheque' => $data['cheque_payment'] ?? 0,
            'bank_transfer' => $data['bank_transfer'] ?? 0,
            'bank_detail_id' => $bankDetailId,
            'advance_applied' => $advanceApplied,
            'paid_amount' => $paidAmount,
            'payment_status' => $paymentStatus,
            'status' => 'posted',
            'BC' => $user->BC,
            'UID' => $user->username,
        ];
        $invoice = $existing ? tap($existing)->update($header) : TInvoiceSum::create($header);
        $costOfSales = 0.0;

        foreach ($preparedLines as $line) {
            TInvoiceDeil::create([
                'Invoice_no' => $invoiceNo,
                'Invoice_date' => $data['invoice_date'],
                'Item_code' => $line['item']->item_code,
                'Item_description' => $line['item']->item_description,
                'batch_no' => $line['batch_no'],
                'store_id' => $data['store_id'],
                'serial_numbers' => $line['serial_numbers'],
                'QTY' => $line['qty'],
                'Unit_price' => $line['unit_price'],
                'price_type' => $line['price_type'],
                'Discount' => $line['discount'],
                'discount_type' => $line['discount_type'],
                'discount_value' => $line['discount_value'],
                'Net_value' => $line['net_value'],
                'seizure_detail_id' => $line['seized'][0]['detail']->id ?? null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $this->seizedStock->recordSale($line['seized'], $invoiceNo, 'SALE', $data['invoice_date'], $user->username);

            try {
                $costOfSales += $this->stockService->dispatchStock(
                    $invoiceNo,
                    'SALE',
                    $line['item']->item_code,
                    $line['batch_no'],
                    (int) $data['store_id'],
                    $line['qty'],
                    $user->BC,
                    $user->username,
                    $line['serial_numbers']
                );
            } catch (\InvalidArgumentException|\RuntimeException $exception) {
                throw ValidationException::withMessages([
                    "items.{$line['index']}.item_code" => $exception->getMessage(),
                ]);
            }

            $this->warrantyService->recordSale(
                'SALE',
                $invoiceNo,
                $data['invoice_date'],
                $customer->Code,
                $customer->name,
                $customer->phone,
                $line['item'],
                $line['serial_numbers'],
                $line['batch_no'],
                (int) $line['qty'],
                $user->BC,
                $user->username
            );
        }

        TCustomerAccountTrance::record(
            $postingNo,
            $customer->Code,
            $netAmount,
            0,
            'SALE',
            $postingDate,
            $user
        );
        $this->accountingService->postBalanced(
            'SALES_INVOICE',
            $postingNo,
            $postingDate,
            AccountingService::ACCOUNTS_RECEIVABLE,
            AccountingService::SALES_INCOME,
            $netAmount,
            $user
        );
        // Under the posting number, so an invoice edit reverses it with the rest of the invoice.
        $this->inventoryLedger->post(
            InventoryLedgerService::SALES_COGS,
            $postingNo,
            $postingDate,
            -$costOfSales,
            AccountingService::COST_OF_SALES,
            $user
        );

        if ($advanceApplied > 0) {
            $this->allocateAdvance($customer, $invoiceNo, $advanceApplied, $user);
            $this->accountingService->postBalanced(
                'CUSTOMER_ADVANCE_APPLIED',
                $postingNo.'-ADV',
                $postingDate,
                AccountingService::CUSTOMER_ADVANCES,
                AccountingService::ACCOUNTS_RECEIVABLE,
                $advanceApplied,
                $user
            );
            TCustomerAccountTrance::record(
                $postingNo.'-ADV',
                $customer->Code,
                0,
                $advanceApplied,
                'ADVANCE_APPLIED',
                $postingDate,
                $user
            );
        }

        if ($methodTotal > 0) {
            TCustomerAccountTrance::record(
                $postingNo.'-PAID',
                $customer->Code,
                0,
                $methodTotal,
                'SALE_PAYMENT',
                $postingDate,
                $user
            );
            $this->postReceivableReceiptMethods('SALES_INVOICE_RECEIPT', $postingNo, $postingDate, $data, $user);
        }

        if ((float) ($data['cheque_payment'] ?? 0) > 0) {
            $this->createCustomerCheque(
                $invoiceNo,
                'SALE',
                $postingDate,
                (float) $data['cheque_payment'],
                $data['cheque'] ?? [],
                $user
            );
        }

        return $invoice->load([
            'customer',
            'store',
            'salesman',
            'bankAccount',
            'details.item',
            'advanceAllocations.advance',
        ]);
    }

    /** Whether this invoice can be edited now, and why not. */
    public function invoiceEditCheck(int $invoiceId, User $user): array
    {
        $invoice = $this->findInvoice($invoiceId, $user);
        $blockers = $this->invoiceEditBlockers($invoice, $user);
        $date = $invoice->Invoice_date->format('Y-m-d');
        $dayClosed = DayEnd::isClosed($user->BC, $date);
        $canOverride = $dayClosed && $user->isSuperAdmin();
        if ($dayClosed && ! $canOverride) {
            $blockers[] = DayEnd::closedMessage($date);
        }

        return [
            'invoice_no' => $invoice->Invoice_no,
            'can_edit' => $blockers === [],
            'blockers' => $blockers,
            'day_closed' => $dayClosed,
            'can_override_closed_day' => $canOverride,
            'edit_count' => (int) $invoice->edit_count,
        ];
    }

    /**
     * Edit a posted invoice: reverse everything the current version posted (stock, warranty,
     * GL, customer ledger, advance, pending cheque) and post the new version under the same
     * invoice number. A closed day needs a Super Admin override; the reversal and re-post are
     * then dated today so the closed day's figures stay as they were.
     */
    public function editInvoice(int $invoiceId, array $data, User $user): TInvoiceSum
    {
        $reason = trim($data['reason']);
        $override = (bool) ($data['override_closed_day'] ?? false);

        $result = DB::transaction(function () use ($invoiceId, $data, $reason, $override, $user) {
            $invoice = $this->findInvoice($invoiceId, $user, true);
            $invoice->load('details.item');
            $blockers = $this->invoiceEditBlockers($invoice, $user);
            if ($blockers !== []) {
                throw ValidationException::withMessages(['invoice' => $blockers]);
            }

            $oldDate = $invoice->Invoice_date->format('Y-m-d');
            $overrideUsed = DayEnd::assertOpenOrOverride($oldDate, $user, $override);
            $overrideUsed = DayEnd::assertOpenOrOverride($data['invoice_date'], $user, $override) || $overrideUsed;
            $today = today()->format('Y-m-d');
            $before = $this->invoiceSnapshot($invoice);

            $invoiceNo = $invoice->Invoice_no;
            $edit = (int) $invoice->edit_count + 1;
            $current = $edit > 1 ? $invoiceNo.'-E'.($edit - 1) : $invoiceNo;
            $reversalDate = $overrideUsed ? $today : $oldDate;

            foreach ($invoice->details as $index => $detail) {
                $item = $detail->item;
                $purchasePrice = (float) $item->standard_purchase_price;
                $salesPrice = (float) $item->standard_sales_price;
                if ($item->is_batch) {
                    $batch = ItemBatch::query()
                        ->where('batch_no', $detail->batch_no)
                        ->where('item_code', $detail->Item_code)
                        ->where('store_id', $detail->store_id)
                        ->where('BC', $user->BC)
                        ->first();
                    $purchasePrice = (float) ($batch?->purchase_price ?? $purchasePrice);
                    $salesPrice = (float) ($batch?->sales_price ?? $salesPrice);
                }

                try {
                    $this->stockService->receiveStock(
                        $invoiceNo,
                        'SALE-EDIT-REV',
                        $detail->Item_code,
                        $detail->batch_no,
                        (int) $detail->store_id,
                        (int) $detail->QTY,
                        $purchasePrice,
                        $salesPrice,
                        $user->BC,
                        $user->username,
                        $detail->serial_numbers ?: null
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages([
                        'invoice' => 'Line '.($index + 1).': '.$exception->getMessage(),
                    ]);
                }
            }
            $this->warrantyService->reverseSale($invoiceNo, $user->BC, $user->username);
            $this->seizedStock->reverseDocument($user->BC, $invoiceNo, $user->username);

            $cheque = $this->reversalService->cancelPendingCheque(
                'SALE',
                $invoiceNo,
                "Invoice {$invoiceNo} edited: {$reason}",
                $reversalDate,
                $user
            );
            $glNumbers = [
                $current,
                $current.'-ADV',
                $current.'-CASH_PAYMENT',
                $current.'-CARD_PAYMENT',
                $current.'-BANK_TRANSFER',
            ];
            if ($cheque) {
                $glNumbers[] = "CUS-CHQ-{$cheque->id}-RECEIPT";
            }
            $this->reversalService->reverseGl($glNumbers, $edit, $reversalDate, $user);
            $this->reversalService->reverseCustomerLedger(
                [$current, $current.'-ADV', $current.'-PAID'],
                $edit,
                $reversalDate,
                $user
            );
            $this->reversalService->releaseAdvance(
                TCustomerAdvanceAllocation::class,
                'sales_invoice_no',
                $invoiceNo,
                $invoice->customer_code,
                $user
            );
            TInvoiceDeil::query()
                ->where('Invoice_no', $invoiceNo)
                ->where('BC', $user->BC)
                ->delete();

            $invoice = $this->persistInvoice(
                $data,
                $user,
                $invoice,
                $invoiceNo.'-E'.$edit,
                $overrideUsed ? $today : $data['invoice_date']
            );
            $invoice->update([
                'edit_count' => $edit,
                'last_edited_at' => now(),
                'last_edited_by' => $user->username,
            ]);

            return [
                'invoice' => $invoice,
                'before' => $before,
                'after' => $this->invoiceSnapshot($invoice->load('details.item')),
                'closed_day_override' => $overrideUsed,
            ];
        });

        app(ActivityLogger::class)->log(
            'invoice_edited',
            'sales',
            $result['invoice']->Invoice_no,
            [
                'old' => $result['before'],
                'new' => $result['after'] + [
                    'reason' => $reason,
                    'closed_day_override' => $result['closed_day_override'],
                ],
            ],
            'SalesInvoice',
            $result['invoice']->Invoice_no
        );

        return $result['invoice'];
    }

    /** @return list<string> human readable reasons the invoice cannot be edited */
    private function invoiceEditBlockers(TInvoiceSum $invoice, User $user): array
    {
        if ($invoice->is_opening) {
            return ['This is an opening balance from the old system. Void it under Opening Balances → Customer Outstanding and enter it again.'];
        }
        $blockers = [];
        if ($invoice->status !== 'posted') {
            $blockers[] = "This invoice is {$invoice->status}; only posted invoices can be edited.";
        }
        if ((float) $invoice->returned_amount > 0 || $invoice->returns()->exists()) {
            $blockers[] = 'Items were returned against this invoice.';
        }
        if ($invoice->paymentAllocations()->exists()) {
            $blockers[] = 'Customer payments were received against this invoice. Cancel them first.';
        }
        $cheque = $this->reversalService->findCheque('SALE', $invoice->Invoice_no, $user);
        if ($cheque && $cheque->status !== 'pending') {
            $blockers[] = "The cheque for this invoice is already {$cheque->status}.";
        }
        $claimNo = $this->warrantyService->saleClaimNo($invoice->Invoice_no, $user->BC);
        if ($claimNo) {
            $blockers[] = "Warranty claim {$claimNo} was raised on this invoice.";
        }

        return $blockers;
    }

    private function findInvoice(int $invoiceId, User $user, bool $lock = false): TInvoiceSum
    {
        return TInvoiceSum::query()
            ->whereKey($invoiceId)
            ->where('BC', $user->BC)
            ->when($lock, fn ($query) => $query->lockForUpdate())
            ->firstOrFail();
    }

    /** Compact, log-friendly description of an invoice. */
    private function invoiceSnapshot(TInvoiceSum $invoice): array
    {
        return [
            'invoice_date' => $invoice->Invoice_date?->format('Y-m-d'),
            'customer_code' => $invoice->customer_code,
            'net_amount' => (float) $invoice->Net_Amount,
            'paid_amount' => (float) $invoice->paid_amount,
            'credit' => (float) $invoice->Credite,
            'lines' => $invoice->details->map(fn (TInvoiceDeil $detail) => sprintf(
                '%s x%d @ %.2f%s',
                $detail->Item_code,
                (int) $detail->QTY,
                (float) $detail->Unit_price,
                $detail->batch_no ? " ({$detail->batch_no})" : ''
            ))->implode('; '),
        ];
    }

    public function createCustomerPayment(array $data, User $user): TCustomerPayment
    {
        return DB::transaction(function () use ($data, $user) {
            $customer = $this->findCustomer($data['customer_code'], $user->BC);
            $paymentAmount = round((float) $data['payment_amount'], 2);
            $methodTotal = $this->paymentMethodTotal($data);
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

            $paymentNo = $this->nextNumber('CP', $user->BC, TCustomerPayment::class, 'Payment_no');
            $invoices = collect();

            foreach ($data['allocations'] as $index => $allocation) {
                $invoice = TInvoiceSum::query()
                    ->where('Invoice_no', $allocation['sales_invoice_no'])
                    ->where('customer_code', $customer->Code)
                    ->where('BC', $user->BC)
                    ->whereIn('status', ['posted', 'partially_returned'])
                    ->lockForUpdate()
                    ->first();

                if (! $invoice) {
                    throw ValidationException::withMessages([
                        "allocations.{$index}.sales_invoice_no" => 'Sales invoice not found for this customer.',
                    ]);
                }

                $outstanding = $this->invoiceOutstanding($invoice);
                if ((float) $allocation['amount'] > $outstanding + 0.009) {
                    throw ValidationException::withMessages([
                        "allocations.{$index}.amount" => "Only {$outstanding} remains outstanding on {$invoice->Invoice_no}.",
                    ]);
                }

                $invoices->put($invoice->Invoice_no, $invoice);
            }

            $payment = TCustomerPayment::create([
                'Payment_no' => $paymentNo,
                'Payment_date' => $data['payment_date'],
                'customer_code' => $customer->Code,
                'Customer_NIC' => $customer->NIC,
                'Customer_Name' => $customer->name,
                'Customer_Phone' => $customer->phone,
                'Payment_note' => $data['payment_note'] ?? null,
                'Payment_Amount' => $paymentAmount,
                'cash_payment' => $data['cash_payment'] ?? 0,
                'card_payment' => $data['card_payment'] ?? 0,
                'cheque_payment' => $data['cheque_payment'] ?? 0,
                'bank_transfer' => $data['bank_transfer'] ?? 0,
                'bank_detail_id' => $bankDetailId,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            foreach ($data['allocations'] as $allocation) {
                TCustomerInvoicePayment::create([
                    'payment_no' => $paymentNo,
                    'sales_invoice_no' => $allocation['sales_invoice_no'],
                    'amount_allocated' => $allocation['amount'],
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);

                $invoice = $invoices->get($allocation['sales_invoice_no']);
                $invoice->paid_amount = round(
                    (float) $invoice->paid_amount + (float) $allocation['amount'],
                    2
                );
                $outstandingAfter = $this->invoiceOutstanding($invoice);
                $invoice->Credite = $outstandingAfter;
                $invoice->payment_status = $outstandingAfter <= 0.009 ? 'paid' : 'partial';
                $invoice->save();
            }

            TCustomerAccountTrance::record(
                $paymentNo,
                $customer->Code,
                0,
                $paymentAmount,
                'CUSTOMER_PAYMENT',
                $data['payment_date'],
                $user
            );
            $this->postReceivableReceiptMethods('CUSTOMER_PAYMENT_RECEIPT', $paymentNo, $data['payment_date'], $data, $user);

            if ((float) ($data['cheque_payment'] ?? 0) > 0) {
                $this->createCustomerCheque(
                    $paymentNo,
                    'CUSTOMER_PAYMENT',
                    $data['payment_date'],
                    (float) $data['cheque_payment'],
                    $data['cheque'] ?? [],
                    $user
                );
            }

            return $payment->load(['customer', 'allocations.invoice', 'bankAccount']);
        });
    }

    public function customerOutstanding(string $customerCode, string $BC): array
    {
        $customer = $this->findCustomer($customerCode, $BC);
        $invoices = TInvoiceSum::query()
            ->where('customer_code', $customerCode)
            ->where('BC', $BC)
            ->whereIn('status', ['posted', 'partially_returned'])
            ->orderBy('Invoice_date')
            ->get()
            ->map(function (TInvoiceSum $invoice) {
                return [
                    'invoice_no' => $invoice->Invoice_no,
                    'invoice_date' => $invoice->Invoice_date?->toDateString(),
                    'reference_no' => $invoice->reference_no,
                    'net_amount' => (float) $invoice->Net_Amount,
                    'paid_amount' => (float) $invoice->paid_amount,
                    'outstanding' => $this->invoiceOutstanding($invoice),
                    'payment_status' => $invoice->payment_status,
                ];
            })
            ->filter(fn (array $invoice) => $invoice['outstanding'] > 0.009)
            ->values();
        $hpAgreements = THirePurchaseSum::query()
            ->where('customer_code', $customerCode)
            ->where('BC', $BC)
            ->whereIn('status', ['active', 'completed'])
            ->orderBy('invoice_date')
            ->get()
            ->map(function (THirePurchaseSum $agreement) {
                $outstanding = round(
                    (float) $agreement->outstanding_amount
                    + (float) $agreement->down_payment_outstanding,
                    2
                );

                return [
                    'invoice_no' => $agreement->invoice_no,
                    'agreement_no' => $agreement->agreement_no,
                    'invoice_date' => $agreement->invoice_date?->toDateString(),
                    'contract_amount' => (float) $agreement->contract_amount,
                    'paid_amount' => (float) $agreement->paid_amount,
                    'down_payment_outstanding' => (float) $agreement->down_payment_outstanding,
                    'outstanding' => $outstanding,
                    'status' => $agreement->status,
                ];
            })
            ->filter(fn (array $agreement) => $agreement['outstanding'] > 0.009)
            ->values();
        $salesOutstanding = round($invoices->sum('outstanding'), 2);
        $hpOutstanding = round($hpAgreements->sum('outstanding'), 2);
        $advanceBalance = $customer->advanceBalanceIn($BC);

        return [
            'customer' => $customer,
            'advance_balance' => $advanceBalance,
            'total_outstanding' => $salesOutstanding,
            'sales_outstanding' => $salesOutstanding,
            'hp_outstanding' => $hpOutstanding,
            'total_account_outstanding' => round($salesOutstanding + $hpOutstanding, 2),
            'net_balance' => round($salesOutstanding + $hpOutstanding - $advanceBalance, 2),
            'invoices' => $invoices,
            'hp_agreements' => $hpAgreements,
            // Customers are shared by every branch; their dues stay with the branch that sold to them.
            'other_branches' => $this->otherBranchDues($customerCode, $BC),
        ];
    }

    /**
     * Credit-sale and HP dues this customer owes to other branches (read-only, for credit checks).
     *
     * @return array<int, array{BC: string, branch_name: ?string, sales_outstanding: float, hp_outstanding: float, total_outstanding: float}>
     */
    public function otherBranchDues(string $customerCode, string $BC): array
    {
        $sales = TInvoiceSum::query()
            ->where('customer_code', $customerCode)
            ->where('BC', '!=', $BC)
            ->whereIn('status', ['posted', 'partially_returned'])
            ->get()
            ->groupBy('BC')
            ->map(fn ($invoices) => round($invoices->sum(fn (TInvoiceSum $invoice) => $this->invoiceOutstanding($invoice)), 2));
        $hp = THirePurchaseSum::query()
            ->where('customer_code', $customerCode)
            ->where('BC', '!=', $BC)
            ->whereIn('status', ['active', 'completed'])
            ->get(['BC', 'outstanding_amount', 'down_payment_outstanding'])
            ->groupBy('BC')
            ->map(fn ($agreements) => round($agreements->sum(fn (THirePurchaseSum $agreement) => (float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding), 2));

        $branches = $sales->keys()->merge($hp->keys())->unique()->sort()->values();
        $names = DB::table('branch_dels')->whereIn('bccode', $branches)->pluck('name', 'bccode');

        return $branches
            ->map(fn (string $bc) => [
                'BC' => $bc,
                'branch_name' => $names[$bc] ?? null,
                'sales_outstanding' => (float) ($sales[$bc] ?? 0),
                'hp_outstanding' => (float) ($hp[$bc] ?? 0),
                'total_outstanding' => round((float) ($sales[$bc] ?? 0) + (float) ($hp[$bc] ?? 0), 2),
            ])
            ->filter(fn (array $row) => $row['total_outstanding'] > 0.009)
            ->values()
            ->all();
    }

    /**
     * Customers who owe money on sales invoices (credit sales not yet settled),
     * one row per customer with totals and the age of their oldest unpaid invoice.
     * HP balances are not included; they are tracked in the HP module.
     */
    public function creditCustomers(string|array $BC): Collection
    {
        $openInvoices = TInvoiceSum::query()
            ->whereIn('BC', (array) $BC)
            ->whereIn('status', ['posted', 'partially_returned'])
            ->whereRaw('(COALESCE(Net_Amount, 0) - COALESCE(returned_amount, 0) - COALESCE(paid_amount, 0)) > 0.009')
            ->orderBy('Invoice_date')
            ->get(['Invoice_no', 'Invoice_date', 'customer_code', 'Net_Amount', 'returned_amount', 'paid_amount']);

        if ($openInvoices->isEmpty()) {
            return collect();
        }

        $codes = $openInvoices->pluck('customer_code')->unique()->values();
        $customers = Customer::query()
            ->whereIn('Code', $codes)
            ->with(['area:id,name', 'route:id,name'])
            ->get()
            ->keyBy('Code');
        $advances = Customer::advanceBalancesIn($BC, $codes);
        $lastPayments = TCustomerPayment::query()
            ->whereIn('BC', (array) $BC)
            ->whereIn('customer_code', $codes)
            ->groupBy('customer_code')
            ->selectRaw('customer_code, MAX(Payment_date) as last_payment_date')
            ->pluck('last_payment_date', 'customer_code');
        $today = now()->startOfDay();

        return $openInvoices
            ->groupBy('customer_code')
            ->map(function (Collection $invoices, string $code) use ($customers, $advances, $lastPayments, $today) {
                $customer = $customers->get($code);
                $oldest = $invoices->first()->Invoice_date;
                $outstanding = round($invoices->sum(fn (TInvoiceSum $invoice) => $this->invoiceOutstanding($invoice)), 2);
                $lastPayment = $lastPayments->get($code);

                return [
                    'customer_code' => $code,
                    'name' => $customer?->name,
                    'nic' => $customer?->NIC,
                    'phone' => $customer?->phone,
                    'address' => $customer?->address,
                    'area' => $customer?->area?->name,
                    'route' => $customer?->route?->name,
                    'open_invoices' => $invoices->count(),
                    'invoice_total' => round($invoices->sum(fn ($invoice) => (float) $invoice->Net_Amount - (float) $invoice->returned_amount), 2),
                    'paid_amount' => round($invoices->sum(fn ($invoice) => (float) $invoice->paid_amount), 2),
                    'outstanding' => $outstanding,
                    'advance_balance' => $advances[$code] ?? 0.0,
                    'oldest_invoice_date' => $oldest?->toDateString(),
                    'latest_invoice_date' => $invoices->last()->Invoice_date?->toDateString(),
                    'days_outstanding' => $oldest ? max(0, (int) $oldest->copy()->startOfDay()->diffInDays($today, false)) : 0,
                    'last_payment_date' => $lastPayment ? substr((string) $lastPayment, 0, 10) : null,
                ];
            })
            ->sortByDesc('outstanding')
            ->values();
    }

    public function createReturn(array $data, User $user): TSalesReturnSum
    {
        return DB::transaction(function () use ($data, $user) {
            $invoice = TInvoiceSum::query()
                ->where('Invoice_no', $data['invoice_no'])
                ->where('BC', $user->BC)
                ->where('status', '!=', 'returned')
                ->with(['customer', 'details.item'])
                ->lockForUpdate()
                ->firstOrFail();
            if ($invoice->is_opening) {
                throw ValidationException::withMessages([
                    'invoice_no' => 'Opening balances from the old system have no items to return.',
                ]);
            }

            $returnNo = $this->nextNumber('SR', $user->BC, TSalesReturnSum::class, 'return_no');
            $preparedLines = [];
            $returnTotal = 0.0;

            foreach ($data['items'] as $index => $line) {
                $detail = $invoice->details->firstWhere('id', (int) $line['invoice_detail_id']);
                if (! $detail) {
                    throw ValidationException::withMessages([
                        "items.{$index}.invoice_detail_id" => 'The selected line does not belong to this invoice.',
                    ]);
                }

                $alreadyReturned = (int) TSalesReturnDetail::query()
                    ->where('invoice_detail_id', $detail->id)
                    ->sum('qty');
                $returnable = (int) $detail->QTY - $alreadyReturned;
                $qty = (int) $line['qty'];

                if ($qty > $returnable) {
                    throw ValidationException::withMessages([
                        "items.{$index}.qty" => "Only {$returnable} units remain returnable.",
                    ]);
                }

                $serialNumbers = $line['serial_numbers'] ?? [];
                if ($detail->item?->is_serialized) {
                    $soldSerials = collect($detail->serial_numbers ?? []);
                    if (collect($serialNumbers)->diff($soldSerials)->isNotEmpty()) {
                        throw ValidationException::withMessages([
                            "items.{$index}.serial_numbers" => 'Returned serial numbers must belong to the original sale.',
                        ]);
                    }
                }

                $netUnit = round((float) $detail->Net_value / max(1, (int) $detail->QTY), 2);
                $netValue = round($netUnit * $qty, 2);
                $preparedLines[] = [
                    'index' => $index,
                    'detail' => $detail,
                    'qty' => $qty,
                    'unit_price' => $netUnit,
                    'net_value' => $netValue,
                    'serial_numbers' => $serialNumbers,
                ];
                $returnTotal += $netValue;
            }

            $outstandingBefore = $this->invoiceOutstanding($invoice);
            $creditAdjustment = min($returnTotal, $outstandingBefore);
            $refundAmount = round($returnTotal - $creditAdjustment, 2);

            $return = TSalesReturnSum::create([
                'return_no' => $returnNo,
                'return_date' => $data['return_date'],
                'invoice_no' => $invoice->Invoice_no,
                'customer_nic' => $invoice->Customer_NIC,
                'reason_id' => $data['reason_id'],
                'store_id' => $invoice->store_id,
                'gross_amount' => $returnTotal,
                'net_amount' => $returnTotal,
                'credit_adjustment' => $creditAdjustment,
                'refund_amount' => $refundAmount,
                'refund_method' => $data['refund_method'] ?? 'cash',
                'status' => 'posted',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $returnedCost = 0.0;

            foreach ($preparedLines as $line) {
                $detail = $line['detail'];
                TSalesReturnDetail::create([
                    'return_no' => $returnNo,
                    'invoice_detail_id' => $detail->id,
                    'item_code' => $detail->Item_code,
                    'batch_no' => $detail->batch_no,
                    'store_id' => $detail->store_id,
                    'serial_numbers' => $line['serial_numbers'],
                    'qty' => $line['qty'],
                    'unit_price' => $line['unit_price'],
                    'net_value' => $line['net_value'],
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);

                $item = $detail->item;
                $purchasePrice = (float) $item->standard_purchase_price;
                $salesPrice = (float) $item->standard_sales_price;
                if ($item->is_batch) {
                    $batch = ItemBatch::query()
                        ->where('batch_no', $detail->batch_no)
                        ->where('item_code', $detail->Item_code)
                        ->where('store_id', $detail->store_id)
                        ->where('BC', $user->BC)
                        ->firstOrFail();
                    $purchasePrice = (float) $batch->purchase_price;
                    $salesPrice = (float) $batch->sales_price;
                }

                try {
                    $returnedCost += $this->stockService->receiveStock(
                        $returnNo,
                        'SALE-RETURN',
                        $detail->Item_code,
                        $detail->batch_no,
                        (int) $detail->store_id,
                        $line['qty'],
                        $purchasePrice,
                        $salesPrice,
                        $user->BC,
                        $user->username,
                        $line['serial_numbers']
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages([
                        "items.{$line['index']}.invoice_detail_id" => $exception->getMessage(),
                    ]);
                }
                // A returned repossessed unit is back in stock as seized goods.
                $this->seizedStock->recordReturn(
                    $user->BC,
                    $invoice->Invoice_no,
                    $returnNo,
                    $detail->seizure_detail_id ? (int) $detail->seizure_detail_id : null,
                    (int) $line['qty'],
                    $line['serial_numbers'] ?? [],
                    $data['return_date'],
                    $user->username
                );

                $this->warrantyService->recordReturn(
                    $invoice->Invoice_no,
                    $item,
                    $detail->batch_no,
                    (int) $line['qty'],
                    $line['serial_numbers'],
                    $user->BC,
                    $user->username
                );
            }

            $invoice->returned_amount = round((float) $invoice->returned_amount + $returnTotal, 2);
            $invoice->Credite = $this->invoiceOutstanding($invoice);
            $invoice->payment_status = $invoice->Credite <= 0.009 ? 'paid' : 'partial';
            $invoice->status = $invoice->returned_amount >= (float) $invoice->Net_Amount - 0.009
                ? 'returned'
                : 'partially_returned';
            $invoice->save();

            TCustomerAccountTrance::record(
                $returnNo,
                $invoice->customer_code,
                0,
                $returnTotal,
                'SALE_RETURN',
                $data['return_date'],
                $user
            );

            if ($refundAmount > 0) {
                $refundType = 'SALE_RETURN_REFUND';

                if (($data['refund_method'] ?? 'cash') === 'store_credit') {
                    $customer = $this->findCustomer($invoice->customer_code, $user->BC, true);
                    $advanceNo = $this->nextNumber(
                        'ADV',
                        $user->BC,
                        TAdvancCusPayment::class,
                        'payment_no'
                    );
                    TAdvancCusPayment::create([
                        'payment_no' => $advanceNo,
                        'payment_date' => $data['return_date'],
                        'customer_code' => $customer->Code,
                        'customer_nic' => $customer->NIC,
                        'customer_name' => $customer->name,
                        'customer_phone' => $customer->phone,
                        'payment_note' => "Store credit from sales return {$returnNo}",
                        'amount' => $refundAmount,
                        'remaining_amount' => $refundAmount,
                        'cash_payment' => 0,
                        'card_payment' => 0,
                        'cheque_payment' => 0,
                        'bank_transfer' => 0,
                        'is_carried_forward' => false,
                        'BC' => $user->BC,
                        'UID' => $user->username,
                    ]);
                    $customer->advance_balance = round(
                        (float) $customer->advance_balance + $refundAmount,
                        2
                    );
                    $customer->save();
                    $refundType = 'SALE_RETURN_STORE_CREDIT';
                }

                TCustomerAccountTrance::record(
                    $returnNo.'-REFUND',
                    $invoice->customer_code,
                    $refundAmount,
                    0,
                    $refundType,
                    $data['return_date'],
                    $user
                );
            }

            $this->inventoryLedger->postSalesReturn(
                $returnNo,
                $data['return_date'],
                $returnTotal,
                $refundAmount,
                $data['refund_method'] ?? 'cash',
                $refundAmount > 0 && ($data['refund_method'] ?? 'cash') === 'store_credit' ? 'SALE_RETURN_STORE_CREDIT' : 'SALE_RETURN_REFUND',
                $user
            );
            $this->inventoryLedger->post(
                InventoryLedgerService::SALE_RETURN_COGS,
                $returnNo,
                $data['return_date'],
                $returnedCost,
                AccountingService::COST_OF_SALES,
                $user
            );

            return $return->load(['invoice.customer', 'reason', 'store', 'details.item']);
        });
    }

    private function allocateAdvance(
        Customer $customer,
        string $invoiceNo,
        float $amount,
        User $user
    ): void {
        $remaining = $amount;
        $advances = TAdvancCusPayment::query()
            ->where('customer_code', $customer->Code)
            ->where('BC', $user->BC)
            ->where('remaining_amount', '>', 0)
            ->orderBy('payment_date')
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        if ((float) $advances->sum('remaining_amount') + 0.009 < $amount) {
            throw ValidationException::withMessages([
                'advance_amount' => 'The customer advance records do not cover the requested amount.',
            ]);
        }

        foreach ($advances as $advance) {
            if ($remaining <= 0.009) {
                break;
            }

            $allocated = min($remaining, (float) $advance->remaining_amount);
            TCustomerAdvanceAllocation::create([
                'advance_payment_no' => $advance->payment_no,
                'sales_invoice_no' => $invoiceNo,
                'amount_allocated' => $allocated,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $advance->remaining_amount = round((float) $advance->remaining_amount - $allocated, 2);
            $advance->is_carried_forward = $advance->remaining_amount <= 0.009;
            $advance->carried_forward_invoice_no = $invoiceNo;
            $advance->save();
            $remaining = round($remaining - $allocated, 2);
        }

        $customer->advance_balance = round((float) $customer->advance_balance - $amount, 2);
        $customer->save();
    }

    private function findCustomer(string $customerCode, string $BC, bool $lock = false): Customer
    {
        return Customer::query()
            ->where('Code', $customerCode)
            ->when($lock, fn ($query) => $query->lockForUpdate())
            ->firstOrFail();
    }

    private function findItems(array $lines, string $BC): Collection
    {
        $itemCodes = collect($lines)->pluck('item_code')->unique()->values();
        $items = Item::query()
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

    private function paymentMethodTotal(array $data): float
    {
        return round(
            (float) ($data['cash_payment'] ?? 0)
            + (float) ($data['card_payment'] ?? 0)
            + (float) ($data['cheque_payment'] ?? 0)
            + (float) ($data['bank_transfer'] ?? 0),
            2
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
                'bank_detail_id' => 'Select the internal bank account used for card or transfer receipts.',
            ]);
        }

        return (int) $bank->id;
    }

    private function invoiceOutstanding(TInvoiceSum $invoice): float
    {
        return max(
            0,
            round(
                (float) $invoice->Net_Amount
                - (float) $invoice->returned_amount
                - (float) $invoice->paid_amount,
                2
            )
        );
    }

    private function createCustomerCheque(
        string $transactionNumber,
        string $transactionType,
        string $transactionDate,
        float $amount,
        array $cheque,
        User $user
    ): void {
        $this->chequeEntryService->createCustomer(
            $transactionNumber,
            $transactionType,
            $transactionDate,
            $amount,
            $cheque,
            $user,
            $transactionType === 'CUSTOMER_ADVANCE'
                ? AccountingService::CUSTOMER_ADVANCES
                : AccountingService::ACCOUNTS_RECEIVABLE
        );
    }

    private function postAdvanceReceiptMethods(
        string $paymentNo,
        string $date,
        array $data,
        User $user
    ): void {
        foreach ([
            'cash_payment' => AccountingService::CASH,
            'card_payment' => AccountingService::BANK,
            'bank_transfer' => AccountingService::BANK,
        ] as $field => $account) {
            $amount = round((float) ($data[$field] ?? 0), 2);
            if ($amount <= 0) {
                continue;
            }

            $this->accountingService->postBalanced(
                'CUSTOMER_ADVANCE_RECEIPT',
                $paymentNo.'-'.strtoupper($field),
                $date,
                $account,
                AccountingService::CUSTOMER_ADVANCES,
                $amount,
                $user
            );
        }
    }

    private function postReceivableReceiptMethods(
        string $type,
        string $number,
        string $date,
        array $data,
        User $user
    ): void {
        foreach ([
            'cash_payment' => AccountingService::CASH,
            'card_payment' => AccountingService::BANK,
            'bank_transfer' => AccountingService::BANK,
        ] as $field => $account) {
            $amount = round((float) ($data[$field] ?? 0), 2);
            if ($amount <= 0) {
                continue;
            }

            $this->accountingService->postBalanced(
                $type,
                $number.'-'.strtoupper($field),
                $date,
                $account,
                AccountingService::ACCOUNTS_RECEIVABLE,
                $amount,
                $user
            );
        }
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
