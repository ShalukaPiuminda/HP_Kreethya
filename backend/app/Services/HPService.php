<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\ChequeStatusHistory;
use App\Models\Customer;
use App\Models\HpSeizure;
use App\Models\HpStatusHistory;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Store;
use App\Models\TAdvancCusPayment;
use App\Models\TCusCheque;
use App\Models\TCustomerAccountTrance;
use App\Models\TCustomerHpAdvanceAllocation;
use App\Models\THirePurchaseDetail;
use App\Models\THirePurchaseReturnDetail;
use App\Models\THirePurchaseReturnSum;
use App\Models\THirePurchaseSum;
use App\Models\THirePurchaseToSale;
use App\Models\THpDownPayment;
use App\Models\THpInstallmentPayment;
use App\Models\TInstalment;
use App\Models\User;
use App\Support\Discount;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use App\Support\DayEnd;
use App\Support\Features;
use App\Support\Nic;

class HPService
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

    public function calculate(array $data, string $branchCode): array
    {
        $schema = MSchema::query()
            ->with('documentChargeRanges')
            ->where('SchemaType', $data['schema_type'])
            ->where('BC', $branchCode)
            ->availableForHp()
            ->firstOrFail()
            // Custom scheme: the agreement's own terms from the HP form.
            ->withOverrides($data['scheme'] ?? null);

        $netAmount = round((float) $data['net_amount'], 2);
        $downPaymentRequired = (bool) ($schema->DownpaymentRequired ?? true);
        $documentChargeInCapital = (bool) ($schema->IncludeDocumentCharge ?? true);
        // Schemes without a down payment ignore whatever amount was sent.
        $downPayment = $downPaymentRequired ? round((float) ($data['down_payment'] ?? 0), 2) : 0.0;
        if ($downPayment > $netAmount) {
            throw ValidationException::withMessages([
                'down_payment' => 'Down payment cannot exceed the item net amount.',
            ]);
        }

        $principal = round($netAmount - $downPayment, 2);
        $installmentCount = max(1, (int) $schema->NoOfInstallment);
        // Set on the scheme; only a Custom agreement may choose for itself. The charge then joins
        // the balance, so it is always financed, even on schemes that collect it upfront.
        $ownChoice = $schema->is_custom ? ($data['interest_on_document_charge'] ?? null) : null;
        $interestOnDocumentCharge = Features::enabled(Features::HP_INTEREST_ON_DOCUMENT_CHARGE)
            && (bool) ($ownChoice ?? $schema->InterestOnDocumentCharge ?? false);
        if ($interestOnDocumentCharge) {
            $documentChargeInCapital = true;
        }

        $docChargeType = $schema->DocumentChargeType ?? 'percentage';
        $appliedRate = 0.0;
        $documentCharge = 0.0;

        if ($docChargeType === 'fixed') {
            $documentCharge = round((float) ($schema->DocumentChargeAmount ?? 0), 2);
        } elseif ($docChargeType === 'range') {
            $ranges = $schema->relationLoaded('documentChargeRanges')
                ? $schema->documentChargeRanges
                : $schema->documentChargeRanges()->get();

            $matchedRange = $ranges->first(function ($range) use ($netAmount) {
                return $netAmount >= (float) $range->from_amount && $netAmount <= (float) $range->to_amount;
            });

            if (! $matchedRange) {
                throw ValidationException::withMessages([
                    'schema_type' => "No document charge range configured for item amount LKR {$netAmount} under scheme {$schema->SchemaType}.",
                ]);
            }

            if ($matchedRange->charge_type === 'percentage') {
                $appliedRate = (float) $matchedRange->charge_value;
                $documentCharge = round($principal * ($appliedRate / 100), 2);
            } else {
                $documentCharge = round((float) $matchedRange->charge_value, 2);
            }
        } else {
            $appliedRate = (float) $schema->DocumentCharagePrecentage;
            $documentCharge = round($principal * ($appliedRate / 100), 2);
        }
        $interestBase = round($principal + ($interestOnDocumentCharge ? $documentCharge : 0), 2);
        // Monthly-rate installations: one month's interest times the number of installments.
        // Otherwise (feature off) InstallmentRate is a flat rate for the whole agreement.
        $interestMonths = Features::enabled(Features::HP_MONTHLY_INTEREST) ? $installmentCount : 1;
        $interestAmount = round($interestBase * (float) $schema->InstallmentRate * $interestMonths / 100, 2);
        // When the scheme keeps the document charge out of capital it is collected upfront.
        $financedDocumentCharge = $documentChargeInCapital ? $documentCharge : 0.0;
        $upfrontDocumentCharge = $documentChargeInCapital ? 0.0 : $documentCharge;
        $transport = round((float) ($data['transport'] ?? 0), 2);
        $rawGrossHpAmount = round($principal + $interestAmount + $financedDocumentCharge + $transport, 2);
        // Installments are always whole numbers: round the monthly amount up and
        // let the HP total grow by the difference (shown as the round-up adjustment).
        // Done in integer cents: rounding to 2 decimals before ceil() could round down
        // (e.g. 88000.01 / 4 = 22000.0025 -> 22000) and undercharge the agreement.
        $rawCents = (int) round($rawGrossHpAmount * 100);
        $perInstallmentCents = $installmentCount * 100;
        $installmentMonthly = (float) intdiv($rawCents + $perInstallmentCents - 1, $perInstallmentCents);
        $grossHpAmount = round($installmentMonthly * $installmentCount, 2);
        $roundingAdjustment = round($grossHpAmount - $rawGrossHpAmount, 2);
        $contractAmount = round($downPayment + $upfrontDocumentCharge + $grossHpAmount, 2);

        return [
            'principal' => $principal,
            'down_payment' => $downPayment,
            'interest_base' => $interestBase,
            'interest_amount' => $interestAmount,
            'interest_on_document_charge' => $interestOnDocumentCharge,
            'document_charge' => $documentCharge,
            'document_charge_type' => $docChargeType,
            'document_charge_rate' => $appliedRate,
            'upfront_document_charge' => $upfrontDocumentCharge,
            'document_charge_in_capital' => $documentChargeInCapital,
            'down_payment_required' => $downPaymentRequired,
            'collect_first_installment' => (bool) ($schema->CollectFirstInstallment ?? false),
            'transport' => $transport,
            'rounding_adjustment' => $roundingAdjustment,
            'gross_hp_amount' => $grossHpAmount,
            'contract_amount' => $contractAmount,
            'installment_monthly' => $installmentMonthly,
            'no_of_installments' => $installmentCount,
            'recommended_down_payment' => $downPaymentRequired
                ? round($netAmount * ((float) $schema->DownpaymentPrecentage / 100), 2)
                : 0.0,
            'penalty_rate' => (float) $schema->PanaltyCharage,
            'grace_period_days' => (int) $schema->GracePeriodDays,
            'schema' => $schema,
        ];
    }

    public function createAgreement(array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(fn () => $this->persistAgreement($data, $user));
    }

    /**
     * Posts an agreement. With $existing the header row and numbers are reused (agreement edit)
     * and the GL / customer ledger postings go under $postingNo ({invoice}-E{n}) on $postingDate,
     * because the original numbers are already taken by the reversed version.
     */
    private function persistAgreement(
        array $data,
        User $user,
        ?THirePurchaseSum $existing = null,
        ?string $postingNo = null,
        ?string $postingDate = null
    ): THirePurchaseSum {
        $customer = Customer::query()
            ->where('Code', $data['customer_code'])
            ->lockForUpdate()
            ->firstOrFail();
        $this->assertCustomerHasValidNic($customer);
        $store = Store::query()
            ->whereKey($data['store_id'])
            ->where('BC', $user->BC)
            ->firstOrFail();
        $items = Item::query()
            ->whereIn('item_code', collect($data['items'])->pluck('item_code'))
            ->get()
            ->keyBy('item_code');

        $preparedLines = $this->prepareLines($data['items'], $items, $store, $user);
        $grossAmount = round(collect($preparedLines)->sum('gross_value'), 2);
        $lineDiscount = round(collect($preparedLines)->sum('discount'), 2);
        $headerDiscountType = $data['discount_type'] ?? 'amount';
        $headerDiscountValue = round((float) ($data['discount'] ?? 0), 2);
        $headerDiscount = Discount::resolve(
            round($grossAmount - $lineDiscount, 2),
            $headerDiscountValue,
            $headerDiscountType,
            'discount'
        );
        $netAmount = round($grossAmount - $lineDiscount - $headerDiscount, 2);
        if ($netAmount <= 0) {
            throw ValidationException::withMessages([
                'discount' => 'The agreement net amount must be greater than zero.',
            ]);
        }

        $calc = $this->calculate([
            'schema_type' => $data['schema_type'],
            'net_amount' => $netAmount,
            'down_payment' => $data['down_payment'] ?? 0,
            'transport' => $data['transport'] ?? 0,
            'scheme' => $data['scheme'] ?? null,
            // An edit that does not send the choice keeps the agreement's saved one (Custom scheme only).
            'interest_on_document_charge' => $data['interest_on_document_charge'] ?? $existing?->interest_on_document_charge,
        ], $user->BC);
        $downPayment = (float) $calc['down_payment'];
        if ($calc['down_payment_required'] && $downPayment <= 0) {
            throw ValidationException::withMessages([
                'down_payment' => 'Down payment is required for this scheme.',
            ]);
        }
        $upfrontDocumentCharge = (float) $calc['upfront_document_charge'];
        if ($upfrontDocumentCharge > 0 && ! filter_var($data['document_charge_confirmed'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
            throw ValidationException::withMessages([
                'document_charge_confirmed' => 'Confirm the document charge has been received from the customer.',
            ]);
        }
        // The customer may pay only part of the agreed down payment today;
        // the rest stays on the agreement as down_payment_outstanding.
        // Split down payment is part of the "split down payment" feature; otherwise it is paid in full.
        $downPaymentReceived = Features::enabled(Features::SPLIT_DOWN_PAYMENT)
            && isset($data['down_payment_received']) && $data['down_payment_received'] !== ''
            ? round(min(max((float) $data['down_payment_received'], 0), $downPayment), 2)
            : $downPayment;
        $downPaymentOutstanding = round($downPayment - $downPaymentReceived, 2);
        // Collected now, outside the installment schedule.
        $upfrontAmount = round($downPaymentReceived + $upfrontDocumentCharge, 2);
        $advanceApplied = round((float) ($data['advance_amount'] ?? 0), 2);
        if ($advanceApplied > $customer->advanceBalanceIn($user->BC) + 0.009) {
            throw ValidationException::withMessages([
                'advance_amount' => 'Advance applied exceeds the customer advance balance.',
            ]);
        }
        if ($advanceApplied > $upfrontAmount + 0.009) {
            throw ValidationException::withMessages([
                'advance_amount' => $upfrontDocumentCharge > 0
                    ? 'Advance applied cannot exceed the down payment plus document charge.'
                    : 'Advance applied cannot exceed the down payment.',
            ]);
        }
        $firstInstallment = 0.0;
        if ($calc['collect_first_installment']) {
            $firstInstallment = round((float) ($data['first_installment_amount'] ?? 0), 2);
            if ($firstInstallment <= 0) {
                throw ValidationException::withMessages([
                    'first_installment_amount' => 'Enter the 1st installment amount collected at sale.',
                ]);
            }
            if ($firstInstallment > (float) $calc['installment_monthly'] + 0.009) {
                throw ValidationException::withMessages([
                    'first_installment_amount' => 'The 1st installment payment cannot exceed the monthly installment.',
                ]);
            }
        }
        $upfrontTender = round($upfrontAmount - $advanceApplied, 2);
        $tenderAmount = round($upfrontTender + $firstInstallment, 2);
        $this->validatePaymentMethod(
            $tenderAmount,
            $data['down_payment_method'] ?? 'cash',
            $data,
            $user
        );

        $invoiceNo = $existing?->invoice_no ?? $this->hpNumber('hp_invoice', 'HP', $user->BC, 'invoice_no');
        $agreementNo = $existing?->agreement_no ?? $this->hpNumber('hp_agreement', 'AGR', $user->BC, 'agreement_no');
        $postingNo ??= $invoiceNo;
        $postingDate ??= $data['invoice_date'];
        $schema = $calc['schema'];

        $header = [
            'invoice_no' => $invoiceNo,
            'reference_no' => $data['reference_no'] ?? null,
            'agreement_no' => $agreementNo,
            // An edit that does not send the note keeps the saved one.
            'agreement_note' => array_key_exists('agreement_note', $data) ? $data['agreement_note'] : $existing?->agreement_note,
            'invoice_date' => $data['invoice_date'],
            'customer_code' => $customer->Code,
            'customer_name' => $customer->name,
            'customer_nic' => $customer->NIC,
            'customer_phone' => $customer->phone,
            'customer_address' => $customer->address,
            'guarantor_1_code' => $data['guarantor_1_code'] ?? null,
            'guarantor_2_code' => $data['guarantor_2_code'] ?? null,
            'schema_type' => $schema->SchemaType,
            'store_id' => $store->id,
            'document_charge_type' => $calc['document_charge_type'] ?? 'percentage',
            'document_charge_rate' => $calc['document_charge_rate'] ?? 0,
            'document_charge' => $calc['document_charge'],
            'down_payment_rate' => $schema->DownpaymentPrecentage,
            'down_payment' => $downPayment,
            'advance_applied' => $advanceApplied,
            'down_payment_outstanding' => $downPaymentOutstanding,
            'transport' => $calc['transport'],
            'instalment_rate' => $schema->InstallmentRate,
            'instalment_amount' => round($calc['interest_amount'] + $calc['rounding_adjustment'], 2),
            'no_of_instalment' => $schema->NoOfInstallment,
            'instalment_due_date' => $data['instalment_due_date'] ?? 1,
            'instalment' => $calc['installment_monthly'],
            'due_amount' => $calc['gross_hp_amount'],
            'gross_amount' => $grossAmount,
            'discount' => $lineDiscount + $headerDiscount,
            'discount_type' => $headerDiscountType,
            'discount_value' => $headerDiscountValue,
            'net_amount' => $netAmount,
            'contract_amount' => $calc['contract_amount'],
            'paid_amount' => $upfrontAmount,
            'outstanding_amount' => $calc['gross_hp_amount'],
            'returned_amount' => 0,
            'is_cash_converted' => false,
            'document_charge_in_capital' => $calc['document_charge_in_capital'],
            'interest_on_document_charge' => $calc['interest_on_document_charge'],
            'first_installment_collected' => $firstInstallment,
            // Kept on the agreement so later scheme edits do not change its penalties.
            'penalty_rate' => $calc['penalty_rate'],
            'grace_period_days' => $calc['grace_period_days'],
            'status' => 'active',
            'collector_id' => $data['collector_id'] ?? null,
            'BC' => $user->BC,
            'UID' => $user->username,
        ];
        $agreement = $existing ? tap($existing)->update($header) : THirePurchaseSum::create($header);
        $costOfSales = 0.0;

        foreach ($preparedLines as $line) {
            THirePurchaseDetail::create([
                'invoice_no' => $invoiceNo,
                'invoice_date' => $data['invoice_date'],
                'item_code' => $line['item']->item_code,
                'Item_s_code' => null,
                'item_description' => $line['item']->item_description,
                'batch_no' => $line['batch_no'],
                'store_id' => $store->id,
                'serial_numbers' => $line['serial_numbers'],
                'qty' => $line['qty'],
                'returned_qty' => 0,
                'unit_price' => $line['unit_price'],
                'price_type' => $line['price_type'],
                'discount_precentage' => 0,
                'discount' => $line['discount'],
                'discount_type' => $line['discount_type'],
                'discount_value' => $line['discount_value'],
                'net_value' => $line['net_value'],
                'is_cash_converted' => false,
                'seizure_detail_id' => $line['seized'][0]['detail']->id ?? null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $this->seizedStock->recordSale($line['seized'], $invoiceNo, 'HP-SALE', $data['invoice_date'], $user->username);

            try {
                $costOfSales += $this->stockService->dispatchStock(
                    $invoiceNo,
                    'HP-SALE',
                    $line['item']->item_code,
                    $line['batch_no'],
                    $store->id,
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
                'HP',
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

        $this->createSchedule($agreement, $calc, $user);
        $this->postAgreementJournal($agreement, $calc, $postingNo, $postingDate, $user);
        // Under the posting number, so an agreement edit reverses it with the rest of the agreement.
        $this->inventoryLedger->post(
            InventoryLedgerService::HP_COGS,
            $postingNo,
            $postingDate,
            -$costOfSales,
            AccountingService::COST_OF_SALES,
            $user
        );
        TCustomerAccountTrance::record(
            $postingNo,
            $customer->Code,
            $calc['contract_amount'],
            0,
            'HP_AGREEMENT',
            $postingDate,
            $user
        );
        if ($advanceApplied > 0) {
            $this->allocateAdvance($customer, $invoiceNo, $advanceApplied, $user);
            $this->accountingService->postBalanced(
                'CUSTOMER_ADVANCE_APPLIED_HP',
                $postingNo.'-ADV',
                $postingDate,
                AccountingService::CUSTOMER_ADVANCES,
                AccountingService::HP_RECEIVABLE,
                $advanceApplied,
                $user
            );
        }
        if ($upfrontAmount > 0) {
            // Down payment plus any document charge kept out of capital.
            TCustomerAccountTrance::record(
                $postingNo.'-DP',
                $customer->Code,
                0,
                $upfrontAmount,
                'HP_DOWN_PAYMENT',
                $postingDate,
                $user
            );
        }
        $this->postReceipt(
            'HP_DOWN_PAYMENT',
            $postingNo.'-DP',
            $postingDate,
            $upfrontTender,
            $data['down_payment_method'] ?? 'cash',
            AccountingService::HP_RECEIVABLE,
            $user
        );
        $this->recordDownPayment(
            $postingNo.'-DP',
            $invoiceNo,
            $postingDate,
            $upfrontTender,
            $data['down_payment_method'] ?? 'cash',
            $data,
            $user
        );

        // One cheque covers everything collected at sale, including the 1st installment.
        if (($data['down_payment_method'] ?? 'cash') === 'cheque' && $tenderAmount > 0) {
            $this->createCustomerCheque(
                $invoiceNo.'-DP',
                'HP_DOWN_PAYMENT',
                $postingDate,
                $tenderAmount,
                $data['cheque'] ?? [],
                $user
            );
        }

        $this->recordHistory(
            $agreement,
            'agreement_created',
            null,
            'active',
            "Agreement created with {$schema->NoOfInstallment} installments."
                .($downPaymentOutstanding > 0
                    ? ' Down payment received '.number_format($downPaymentReceived, 2)
                        .', balance '.number_format($downPaymentOutstanding, 2).' due.'
                    : ''),
            $data['invoice_date'],
            $user
        );

        if ($firstInstallment > 0) {
            $firstRow = TInstalment::query()
                ->where('invoice_no', $invoiceNo)
                ->where('BC', $user->BC)
                ->orderBy('instalment_no')
                ->lockForUpdate()
                ->firstOrFail();
            $this->applyInstallmentPayment($agreement, $firstRow, [
                'amount' => $firstInstallment,
                'discount' => 0,
                'payment_date' => $postingDate,
                'payment_method' => $data['down_payment_method'] ?? 'cash',
                'bank_detail_id' => $data['bank_detail_id'] ?? null,
                'waive_penalty' => true,
                'note' => '1st installment collected at sale.',
                'source' => 'agreement',
            ], $user, false);
        }

        return $this->loadAgreement($agreement->id, $user->BC);
    }

    /** Whether this agreement can be edited now, and why not. */
    public function agreementEditCheck(int $agreementId, User $user): array
    {
        $agreement = $this->findAgreement($agreementId, $user);
        $blockers = $this->agreementEditBlockers($agreement, $user);
        $date = $agreement->invoice_date->format('Y-m-d');
        $dayClosed = DayEnd::isClosed($user->BC, $date);
        $canOverride = $dayClosed && $user->isSuperAdmin();
        if ($dayClosed && ! $canOverride) {
            $blockers[] = DayEnd::closedMessage($date);
        }

        return [
            'invoice_no' => $agreement->invoice_no,
            'can_edit' => $blockers === [],
            'blockers' => $blockers,
            'day_closed' => $dayClosed,
            'can_override_closed_day' => $canOverride,
            'edit_count' => (int) $agreement->edit_count,
        ];
    }

    /**
     * Edit an agreement that has had no collections since it was made: reverse everything the
     * current version posted (stock, warranty, schedule incl. the 1st installment taken at sale,
     * GL, customer ledger, advance, pending cheque) and post the new version under the same
     * invoice / agreement numbers. A closed day needs a Super Admin override; the reversal and
     * re-post are then dated today so the closed day's figures stay as they were.
     */
    public function editAgreement(int $agreementId, array $data, User $user): THirePurchaseSum
    {
        $reason = trim($data['reason']);
        $override = (bool) ($data['override_closed_day'] ?? false);

        $result = DB::transaction(function () use ($agreementId, $data, $reason, $override, $user) {
            $agreement = $this->findAgreement($agreementId, $user, true);
            $agreement->load(['details.item']);
            $blockers = $this->agreementEditBlockers($agreement, $user);
            if ($blockers !== []) {
                throw ValidationException::withMessages(['agreement' => $blockers]);
            }

            $oldDate = $agreement->invoice_date->format('Y-m-d');
            $overrideUsed = DayEnd::assertOpenOrOverride($oldDate, $user, $override);
            $overrideUsed = DayEnd::assertOpenOrOverride($data['invoice_date'], $user, $override) || $overrideUsed;
            $today = today()->format('Y-m-d');
            $before = $this->agreementSnapshot($agreement);

            $invoiceNo = $agreement->invoice_no;
            $edit = (int) $agreement->edit_count + 1;
            $current = $edit > 1 ? $invoiceNo.'-E'.($edit - 1) : $invoiceNo;
            $reversalDate = $overrideUsed ? $today : $oldDate;

            foreach ($agreement->details as $index => $detail) {
                $item = $detail->item;
                $purchasePrice = (float) $item->standard_purchase_price;
                $salesPrice = (float) $item->standard_sales_price;
                if ($item->is_batch) {
                    $batch = ItemBatch::query()
                        ->where('batch_no', $detail->batch_no)
                        ->where('item_code', $detail->item_code)
                        ->where('store_id', $detail->store_id)
                        ->where('BC', $user->BC)
                        ->first();
                    $purchasePrice = (float) ($batch?->purchase_price ?? $purchasePrice);
                    $salesPrice = (float) ($batch?->sales_price ?? $salesPrice);
                }

                try {
                    $this->stockService->receiveStock(
                        $invoiceNo,
                        'HP-EDIT-REV',
                        $detail->item_code,
                        $detail->batch_no,
                        (int) $detail->store_id,
                        (int) $detail->qty,
                        $purchasePrice,
                        $salesPrice,
                        $user->BC,
                        $user->username,
                        $detail->serial_numbers ?: null
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages([
                        'agreement' => 'Line '.($index + 1).': '.$exception->getMessage(),
                    ]);
                }
            }
            $this->warrantyService->reverseSale($invoiceNo, $user->BC, $user->username);
            $this->seizedStock->reverseDocument($user->BC, $invoiceNo, $user->username);

            // The 1st installment taken at sale is part of the agreement: its GL / ledger go too.
            $atSale = THpInstallmentPayment::query()
                ->where('BC', $user->BC)
                ->where('invoice_no', $invoiceNo)
                ->where('status', 'posted')
                ->get(['payment_no', 'collection_no']);
            $collectionNos = $atSale->pluck('collection_no')->filter()->unique();

            $this->reversalService->cancelPendingCheque(
                'HP_DOWN_PAYMENT',
                $invoiceNo.'-DP',
                "Agreement {$invoiceNo} edited: {$reason}",
                $reversalDate,
                $user
            );
            $this->reversalService->reverseGl(
                array_merge([$current, $current.'-ADV', $current.'-DP'], $atSale->pluck('payment_no')->all()),
                $edit,
                $reversalDate,
                $user
            );
            THpDownPayment::query()
                ->where('BC', $user->BC)
                ->where('receipt_no', $current.'-DP')
                ->where('status', THpDownPayment::STATUS_POSTED)
                ->update(['status' => THpDownPayment::STATUS_CANCELLED, 'updated_at' => now()]);
            $this->reversalService->reverseCustomerLedger(
                array_merge(
                    [$current, $current.'-DP'],
                    $collectionNos->all(),
                    $collectionNos->map(fn (string $no) => $no.'-PENALTY')->all()
                ),
                $edit,
                $reversalDate,
                $user
            );
            $this->reversalService->releaseAdvance(
                TCustomerHpAdvanceAllocation::class,
                'hp_invoice_no',
                $invoiceNo,
                $agreement->customer_code,
                $user
            );

            // Schedule, the at-sale payment rows and the lines are rebuilt.
            THpInstallmentPayment::query()->where('BC', $user->BC)->where('invoice_no', $invoiceNo)->delete();
            TInstalment::query()->where('BC', $user->BC)->where('invoice_no', $invoiceNo)->delete();
            THirePurchaseDetail::query()->where('BC', $user->BC)->where('invoice_no', $invoiceNo)->delete();

            $agreement = $this->persistAgreement(
                $data,
                $user,
                $agreement,
                $invoiceNo.'-E'.$edit,
                $overrideUsed ? $today : $data['invoice_date']
            );
            $agreement->update([
                'edit_count' => $edit,
                'last_edited_at' => now(),
                'last_edited_by' => $user->username,
            ]);
            $this->recordHistory(
                $agreement,
                'agreement_edited',
                'active',
                $agreement->status,
                "Agreement edited (edit #{$edit}). Reason: {$reason}".($overrideUsed ? ' [closed day override]' : ''),
                $overrideUsed ? $today : $data['invoice_date'],
                $user
            );

            return [
                'agreement_id' => $agreement->id,
                'invoice_no' => $invoiceNo,
                'before' => $before,
                'after' => $this->agreementSnapshot($agreement->fresh(['details.item'])),
                'closed_day_override' => $overrideUsed,
            ];
        });

        app(ActivityLogger::class)->log(
            'agreement_edited',
            'hire-purchase',
            $result['invoice_no'],
            [
                'old' => $result['before'],
                'new' => $result['after'] + [
                    'reason' => $reason,
                    'closed_day_override' => $result['closed_day_override'],
                ],
            ],
            'HirePurchaseAgreement',
            $result['invoice_no']
        );

        return $this->loadAgreement($result['agreement_id'], $user->BC);
    }

    /** @return list<string> human readable reasons the agreement cannot be edited */
    private function agreementEditBlockers(THirePurchaseSum $agreement, User $user): array
    {
        $blockers = [];
        if ($agreement->is_opening) {
            $blockers[] = 'Opening (migrated) agreements cannot be edited.';
        }
        if ($agreement->rescheduled_from_invoice_no) {
            // The goods never left stock on this agreement, so an edit (stock reversal + re-dispatch) would be wrong.
            $blockers[] = "Rescheduled agreements cannot be edited (created from {$agreement->rescheduled_from_invoice_no}).";
        }
        if ($agreement->status !== 'active') {
            $blockers[] = "The agreement is {$agreement->status}; only active agreements can be edited.";
        }
        if ($agreement->returns()->exists() || $agreement->conversions()->exists()) {
            $blockers[] = 'The agreement was returned or paid at once.';
        }

        $collection = THpInstallmentPayment::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $agreement->invoice_no)
            ->where('status', 'posted')
            ->where('source', '!=', 'agreement')
            ->value('collection_no');
        if ($collection) {
            $blockers[] = "Installment receipt {$collection} was collected on this agreement. Cancel the receipts first.";
        }

        $laterDownPayment = TCustomerAccountTrance::query()
            ->where('BC', $user->BC)
            ->where('trance_type', 'HP_DOWN_PAYMENT')
            ->where('no', 'like', $agreement->invoice_no.'-DP_%')
            ->exists();
        if ($laterDownPayment) {
            $blockers[] = 'A later down payment balance was collected on this agreement.';
        }

        $cheque = $this->reversalService->findCheque('HP_DOWN_PAYMENT', $agreement->invoice_no.'-DP', $user);
        if ($cheque && $cheque->status !== 'pending') {
            $blockers[] = "The down payment cheque is already {$cheque->status}.";
        }
        $claimNo = $this->warrantyService->saleClaimNo($agreement->invoice_no, $user->BC);
        if ($claimNo) {
            $blockers[] = "Warranty claim {$claimNo} was raised on this agreement.";
        }

        return $blockers;
    }

    private function findAgreement(int $agreementId, User $user, bool $lock = false): THirePurchaseSum
    {
        return THirePurchaseSum::query()
            ->whereKey($agreementId)
            ->where('BC', $user->BC)
            ->when($lock, fn ($query) => $query->lockForUpdate())
            ->firstOrFail();
    }

    /** Compact, log-friendly description of an agreement. */
    private function agreementSnapshot(THirePurchaseSum $agreement): array
    {
        return [
            'invoice_date' => $agreement->invoice_date?->format('Y-m-d'),
            'customer_code' => $agreement->customer_code,
            'agreement_note' => $agreement->agreement_note,
            'schema_type' => $agreement->schema_type,
            'net_amount' => (float) $agreement->net_amount,
            'down_payment' => (float) $agreement->down_payment,
            'interest_on_document_charge' => (bool) $agreement->interest_on_document_charge,
            'contract_amount' => (float) $agreement->contract_amount,
            'instalment' => (float) $agreement->instalment,
            'no_of_instalment' => (int) $agreement->no_of_instalment,
            'lines' => $agreement->details->map(fn (THirePurchaseDetail $detail) => sprintf(
                '%s x%d @ %.2f%s',
                $detail->item_code,
                (int) $detail->qty,
                (float) $detail->unit_price,
                $detail->batch_no ? " ({$detail->batch_no})" : ''
            ))->implode('; '),
        ];
    }

    public function createOpeningAgreement(array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(function () use ($data, $user) {
            $customer = Customer::query()
                ->where('Code', $data['customer_code'])
                ->lockForUpdate()
                ->firstOrFail();
            $this->assertCustomerHasValidNic($customer);
            $store = Store::query()
                ->whereKey($data['store_id'])
                ->where('BC', $user->BC)
                ->firstOrFail();
            $schema = MSchema::query()
                ->where('SchemaType', $data['schema_type'])
                ->where('BC', $user->BC)
                ->availableForHp()
                ->firstOrFail();
            $items = Item::query()
                ->whereIn('item_code', collect($data['items'])->pluck('item_code'))
                ->get()
                ->keyBy('item_code');

            $preparedLines = [];
            foreach ($data['items'] as $index => $line) {
                $item = $items->get($line['item_code']);
                if (! $item) {
                    throw ValidationException::withMessages(["items.{$index}.item_code" => 'Item is not available in this branch.']);
                }

                $qty = (int) $line['qty'];
                $unitPrice = round((float) ($line['unit_price'] ?? $item->standard_sales_price ?? 0), 2);
                $netValue = round((float) ($line['net_value'] ?? ($unitPrice * $qty)), 2);
                if ($unitPrice <= 0 || $netValue <= 0) {
                    throw ValidationException::withMessages(["items.{$index}.unit_price" => 'Opening item price and value must be greater than zero.']);
                }

                $preparedLines[] = [
                    'item' => $item,
                    'qty' => $qty,
                    'batch_no' => $line['batch_no'] ?? null,
                    'serial_numbers' => $line['serial_numbers'] ?? [],
                    'unit_price' => $unitPrice,
                    'discount' => 0,
                    'net_value' => $netValue,
                ];
            }

            $installments = collect($data['installments'])
                ->map(function (array $row, int $index) {
                    $baseAmount = round((float) $row['base_amount'], 2);
                    $paidAmount = round((float) ($row['amount_pay'] ?? 0), 2);
                    $balanceAmount = round((float) ($row['balance_amount'] ?? max(0, $baseAmount - $paidAmount)), 2);
                    if (abs($baseAmount - $paidAmount - $balanceAmount) > 0.009) {
                        throw ValidationException::withMessages([
                            "installments.{$index}.balance_amount" => 'Installment paid plus balance must equal the installment amount.',
                        ]);
                    }

                    return [
                        'instalment_no' => (int) $row['instalment_no'],
                        'instalment_date' => $row['instalment_date'],
                        'base_amount' => $baseAmount,
                        'amount_pay' => $paidAmount,
                        'balance_amount' => $balanceAmount,
                        'status' => $balanceAmount <= 0.009 ? 'paid' : ($paidAmount > 0 ? 'partial' : 'pending'),
                    ];
                })
                ->sortBy('instalment_no')
                ->values();

            $grossAmount = round(collect($preparedLines)->sum('net_value'), 2);
            $scheduleAmount = round($installments->sum('base_amount'), 2);
            $outstandingAmount = round($installments->sum('balance_amount'), 2);
            if ($scheduleAmount <= 0 || $outstandingAmount <= 0) {
                throw ValidationException::withMessages(['installments' => 'Opening agreement must have an outstanding installment balance.']);
            }

            // Generated opening: the HP terms come from the scheme like a normal agreement;
            // the down payment (and any upfront document charge) were collected before migration.
            $calc = array_key_exists('down_payment', $data) && $data['down_payment'] !== null
                ? $this->calculate([
                    'schema_type' => $schema->SchemaType,
                    'net_amount' => $grossAmount,
                    'down_payment' => $data['down_payment'],
                    // Custom scheme: the agreement's own terms from the form.
                    'scheme' => $data['scheme'] ?? null,
                    'interest_on_document_charge' => $data['interest_on_document_charge'] ?? null,
                ], $user->BC)
                : null;
            // With custom terms the rates come from the overridden scheme.
            $terms = $calc ? $calc['schema'] : $schema;
            $downPayment = $calc ? (float) $calc['down_payment'] : 0.0;
            $upfrontDocumentCharge = $calc ? (float) $calc['upfront_document_charge'] : 0.0;
            $contractAmount = round($downPayment + $upfrontDocumentCharge + $scheduleAmount, 2);
            $paidAmount = round($contractAmount - $outstandingAmount, 2);
            $penaltyRate = isset($data['penalty_rate']) && $data['penalty_rate'] !== null
                ? round((float) $data['penalty_rate'], 2)
                : ($calc ? (float) $calc['penalty_rate'] : null);
            $postingDate = $data['opening_date'] ?? $data['invoice_date'];
            // Penalty still owed from the old system; collected before installments (as penalty income).
            $previousPenalty = round(max(0, (float) ($data['previous_penalty'] ?? 0)), 2);

            $invoiceNo = $this->hpNumber('hp_opening_invoice', 'OHP', $user->BC, 'invoice_no');
            // Opening agreements have their own series (Number Formats: HP Opening Agreement No).
            $agreementNo = $this->hpNumber('hp_opening_agreement', 'OAGR', $user->BC, 'agreement_no');

            $agreement = THirePurchaseSum::create([
                'invoice_no' => $invoiceNo,
                'reference_no' => $data['reference_no'] ?? null,
                'opening_reference_no' => $data['opening_reference_no'] ?? null,
                'opening_note' => $data['opening_note'] ?? null,
                'opening_penalty' => $previousPenalty,
                'opening_penalty_balance' => $previousPenalty,
                'agreement_no' => $agreementNo,
                'invoice_date' => $data['invoice_date'],
                'customer_code' => $customer->Code,
                'customer_name' => $customer->name,
                'customer_nic' => $customer->NIC,
                'customer_phone' => $customer->phone,
                'customer_address' => $customer->address,
                'guarantor_1_code' => $data['guarantor_1_code'] ?? null,
                'guarantor_2_code' => $data['guarantor_2_code'] ?? null,
                'schema_type' => $schema->SchemaType,
                'store_id' => $store->id,
                'document_charge_type' => $calc['document_charge_type'] ?? 'percentage',
                'document_charge_rate' => $calc['document_charge_rate'] ?? 0,
                'document_charge' => $calc['document_charge'] ?? 0,
                'document_charge_in_capital' => $calc['document_charge_in_capital'] ?? true,
                'interest_on_document_charge' => $calc['interest_on_document_charge'] ?? false,
                'down_payment_rate' => $calc ? $terms->DownpaymentPrecentage : 0,
                'down_payment' => $downPayment,
                'advance_applied' => 0,
                'down_payment_outstanding' => 0,
                'transport' => 0,
                'instalment_rate' => $terms->InstallmentRate,
                'instalment_amount' => $calc ? round($calc['interest_amount'] + $calc['rounding_adjustment'], 2) : 0,
                'no_of_instalment' => $installments->count(),
                'instalment_due_date' => $calc
                    ? (int) Carbon::parse($data['invoice_date'])->day
                    : (int) Carbon::parse($installments->first()['instalment_date'])->day,
                'instalment' => $calc
                    ? (float) $calc['installment_monthly']
                    : round($scheduleAmount / max(1, $installments->count()), 2),
                'due_amount' => $scheduleAmount,
                'penalty_rate' => $penaltyRate,
                'grace_period_days' => $calc['grace_period_days'] ?? null,
                'gross_amount' => $grossAmount,
                'discount' => 0,
                'discount_type' => 'amount',
                'discount_value' => 0,
                'net_amount' => $grossAmount,
                'contract_amount' => $contractAmount,
                'paid_amount' => $paidAmount,
                'outstanding_amount' => $outstandingAmount,
                'returned_amount' => 0,
                'is_cash_converted' => false,
                'is_opening' => true,
                'status' => 'active',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            foreach ($preparedLines as $line) {
                THirePurchaseDetail::create([
                    'invoice_no' => $invoiceNo,
                    'invoice_date' => $data['invoice_date'],
                    'item_code' => $line['item']->item_code,
                    'Item_s_code' => null,
                    'item_description' => $line['item']->item_description,
                    'batch_no' => $line['batch_no'],
                    'store_id' => $store->id,
                    'serial_numbers' => $line['serial_numbers'],
                    'qty' => $line['qty'],
                    'returned_qty' => 0,
                    'unit_price' => $line['unit_price'],
                    'discount_precentage' => 0,
                    'discount' => 0,
                    'discount_type' => 'amount',
                    'discount_value' => 0,
                    'net_value' => $line['net_value'],
                    'is_cash_converted' => false,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);
            }

            foreach ($installments as $installment) {
                TInstalment::create([
                    'invoice_no' => $agreement->invoice_no,
                    'agreement_no' => $agreement->agreement_no,
                    'invoice_date' => $agreement->invoice_date,
                    'customer_code' => $agreement->customer_code,
                    'customer_name' => $agreement->customer_name,
                    'instalment_no' => $installment['instalment_no'],
                    'instalment_date' => $installment['instalment_date'],
                    'instalment_amount' => $installment['base_amount'],
                    'base_amount' => $installment['base_amount'],
                    'instalment' => $installment['base_amount'],
                    'amount_pay' => $installment['amount_pay'],
                    'balance_amount' => $installment['balance_amount'],
                    'status' => $installment['status'],
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);
            }

            $this->accountingService->postBalanced(
                'HP_OPENING',
                $invoiceNo,
                $postingDate,
                AccountingService::HP_RECEIVABLE,
                AccountingService::OPENING_BALANCE_EQUITY,
                $outstandingAmount,
                $user
            );
            TCustomerAccountTrance::record(
                $invoiceNo,
                $customer->Code,
                $outstandingAmount,
                0,
                'HP_OPENING',
                $postingDate,
                $user
            );
            $this->recordHistory(
                $agreement,
                'opening_agreement_created',
                null,
                'active',
                "Opening hire purchase imported with {$installments->count()} installment rows."
                    .($previousPenalty > 0 ? ' Previous penalty due: '.number_format($previousPenalty, 2).'.' : ''),
                $postingDate,
                $user
            );

            return $this->loadAgreement($agreement->id, $user->BC);
        });
    }

    public function calculatePenalty(
        float $principalBalance,
        string $instalmentDate,
        float $penaltyRate,
        int $graceDays = 5,
        ?string $asOfDate = null
    ): array {
        $principalBalance = round(max(0, $principalBalance), 2);
        $asOf = $asOfDate ? Carbon::parse($asOfDate)->startOfDay() : Carbon::today();
        $dueDate = Carbon::parse($instalmentDate)->startOfDay();
        $graceDeadline = $dueDate->copy()->addDays($graceDays);

        if ($principalBalance <= 0 || $asOf->lte($graceDeadline)) {
            return [
                'penalty_amount' => 0.0,
                'penalty_total_amount' => $principalBalance,
                'months_overdue' => 0,
            ];
        }

        $monthsOverdue = max(1, $dueDate->diffInMonths($asOf));
        $running = $principalBalance * pow(1 + ($penaltyRate / 100), $monthsOverdue);
        $penalty = round($running - $principalBalance, 2);

        return [
            'penalty_amount' => $penalty,
            'penalty_total_amount' => round($principalBalance + $penalty, 2),
            'months_overdue' => $monthsOverdue,
        ];
    }

    public function payInstallment(int $instalmentId, array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(function () use ($instalmentId, $data, $user) {
            $first = TInstalment::query()
                ->whereKey($instalmentId)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $agreement = THirePurchaseSum::query()
                ->where('invoice_no', $first->invoice_no)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();

            if ($agreement->status !== 'active') {
                throw ValidationException::withMessages([
                    'instalment' => 'Only active agreements can receive installment payments.',
                ]);
            }

            $amount = round((float) $data['amount'], 2);
            $discount = round((float) ($data['discount'] ?? 0), 2);
            $this->validatePaymentMethod($amount, $data['payment_method'], $data, $user);
            if ($amount <= 0 && $discount <= 0) {
                throw ValidationException::withMessages(['amount' => 'Payment or discount must be greater than zero.']);
            }

            // The collection number groups this payment's rows; it is the receipt number.
            $receiptNo = $this->applyInstallmentPayment($agreement, $first, $data, $user);

            return $this->loadAgreement($agreement->id, $user->BC)
                ->setAttribute('receipt_no', $receiptNo);
        });
    }

    /**
     * Undoes every posted THpInstallmentPayment row under one collection_no —
     * restores each instalment's balance/status, recomputes the agreement's
     * paid/outstanding totals, and posts a reversing journal entry (the exact
     * debit/credit flip of postInstallmentJournal()). Modeled on
     * ChequeService::reverseHpInstallmentCheque(), simplified for the
     * cash-only recovery-collection case (no cheque-in-hand bookkeeping).
     */
    public function reverseInstallmentPayments(string $collectionNo, string $reason, User $user): void
    {
        DB::transaction(function () use ($collectionNo, $reason, $user) {
            $payments = THpInstallmentPayment::query()
                ->where('BC', $user->BC)
                ->where('collection_no', $collectionNo)
                ->where('status', 'posted')
                ->orderBy('id')
                ->lockForUpdate()
                ->get();

            if ($payments->isEmpty()) {
                throw ValidationException::withMessages([
                    'collection_no' => 'No posted installment payments were found for this collection.',
                ]);
            }

            $journalLines = [];
            $totalForMethod = 0.0;
            $method = null;

            foreach ($payments as $payment) {
                $instalment = TInstalment::query()
                    ->whereKey($payment->instalment_id)
                    ->where('BC', $user->BC)
                    ->lockForUpdate()
                    ->firstOrFail();

                $principal = (float) $payment->principal_amount;
                $penalty = (float) $payment->penalty_amount;
                $discount = (float) $payment->discount_amount;
                $method = $payment->payment_method;

                $instalment->amount_pay = max(0, round((float) $instalment->amount_pay - $principal, 2));
                $instalment->balance_amount = round((float) $instalment->balance_amount + $principal + $discount, 2);
                $methodColumn = match ($method) {
                    'card' => 'card_payment',
                    'cheque' => 'cheque_payment',
                    'bank_transfer' => 'bank_transfer',
                    default => 'cash_payment',
                };
                $instalment->{$methodColumn} = max(0, round((float) $instalment->{$methodColumn} - $principal - $penalty, 2));
                $instalment->discount = max(0, round((float) $instalment->discount - $discount, 2));
                $instalment->penalty_amount = max(0, round((float) $instalment->penalty_amount - $penalty, 2));
                $instalment->status = $instalment->balance_amount <= 0.009
                    ? 'paid'
                    : (($instalment->amount_pay > 0 || $instalment->discount > 0) ? 'partial' : 'pending');
                $instalment->last_payment_at = now();
                $instalment->UID = $user->username;
                $instalment->save();

                $payment->update([
                    'status' => 'returned',
                    'returned_at' => now(),
                    'return_reason' => $reason,
                    'UID' => $user->username,
                ]);

                $totalForMethod += $principal + $penalty;
                $this->addDebit($journalLines, AccountingService::HP_RECEIVABLE, $principal + $discount);
                $this->addDebit($journalLines, AccountingService::PENALTY_INCOME, $penalty);
                if ($discount > 0) {
                    $journalLines[] = ['account' => AccountingService::SALES_DISCOUNT, 'credit' => $discount];
                }
            }

            $agreement = THirePurchaseSum::query()
                ->where('invoice_no', $payments->first()->invoice_no)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $agreement->paid_amount = max(0, round((float) $agreement->paid_amount - $totalForMethod, 2));
            $agreement->outstanding_amount = round((float) $agreement->instalments()->sum('balance_amount'), 2);
            $agreement->status = 'active';
            $agreement->completed_at = null;
            $agreement->save();

            if ($totalForMethod > 0) {
                $journalLines[] = ['account' => $this->paymentMethodAccount($method ?? 'cash'), 'credit' => $totalForMethod];
            }

            $this->accountingService->postJournal('HP_INSTALLMENT_REVERSAL', $collectionNo, now()->toDateString(), $journalLines, $user);
        });
    }

    private function addDebit(array &$lines, string $account, float $amount): void
    {
        if ($amount > 0) {
            $lines[] = ['account' => $account, 'debit' => $amount];
        }
    }

    /**
     * Everything needed to print (or reprint) one installment collection receipt.
     * $receiptNo is the collection number; older payments without one use the payment number.
     */
    public function installmentReceipt(string $receiptNo, string $branchCode): array
    {
        $payments = THpInstallmentPayment::query()
            ->where('BC', $branchCode)
            ->where(function ($query) use ($receiptNo) {
                $query->where('collection_no', $receiptNo)
                    ->orWhere(fn ($legacy) => $legacy->whereNull('collection_no')->where('payment_no', $receiptNo));
            })
            ->with(['instalment:id,instalment_no,instalment_date,base_amount', 'bankAccount'])
            ->orderBy('id')
            ->get();
        if ($payments->isEmpty()) {
            throw (new \Illuminate\Database\Eloquent\ModelNotFoundException())->setModel(THpInstallmentPayment::class, [$receiptNo]);
        }

        $agreement = THirePurchaseSum::query()
            ->where('invoice_no', $payments->first()->invoice_no)
            ->where('BC', $branchCode)
            ->firstOrFail();

        // Balance right after this receipt: today's balance plus what later receipts paid off.
        $laterReduction = (float) THpInstallmentPayment::query()
            ->where('BC', $branchCode)
            ->where('invoice_no', $agreement->invoice_no)
            ->where('id', '>', $payments->max('id'))
            ->where(fn ($query) => $query->whereNull('status')->orWhereNotIn('status', self::VOID_PAYMENT_STATUSES))
            ->sum(DB::raw('principal_amount + discount_amount'));
        $returned = $payments->every(fn ($payment) => $payment->status === 'returned');
        $cancelled = $payments->every(fn ($payment) => $payment->status === 'cancelled');
        $head = $payments->first();

        $nextDue = TInstalment::query()
            ->where('invoice_no', $agreement->invoice_no)
            ->where('BC', $branchCode)
            ->whereIn('status', ['pending', 'partial'])
            ->orderBy('instalment_no')
            ->first(['instalment_no', 'instalment_date', 'balance_amount']);

        return [
            'receipt_no' => $receiptNo,
            'payment_date' => $payments->first()->payment_date?->format('Y-m-d'),
            'payment_method' => $payments->first()->payment_method,
            'bank_account' => $payments->first()->bankAccount,
            'note' => $payments->first()->note,
            'collected_by' => $payments->first()->UID,
            'status' => $cancelled ? 'cancelled' : ($returned ? 'returned' : 'active'),
            'source' => $head->source ?? 'collection',
            'cancel_reason' => $head->cancel_reason,
            'cancelled_by' => $head->cancelled_by,
            'cancelled_at' => $head->cancelled_at?->format('Y-m-d H:i:s'),
            'replaced_by_receipt' => $head->replaced_by_receipt,
            'replaces_receipt' => $head->replaces_receipt,
            'closed_day_override' => (bool) $head->closed_day_override,
            'lines' => $payments->map(fn ($payment) => [
                'payment_no' => $payment->payment_no,
                'instalment_no' => $payment->instalment?->instalment_no,
                'instalment_date' => $payment->instalment?->instalment_date?->format('Y-m-d'),
                'principal_amount' => (float) $payment->principal_amount,
                'penalty_amount' => (float) $payment->penalty_amount,
                'discount_amount' => (float) $payment->discount_amount,
                'total_amount' => (float) $payment->total_amount,
            ])->values(),
            'totals' => [
                'principal' => round((float) $payments->sum('principal_amount'), 2),
                'penalty' => round((float) $payments->sum('penalty_amount'), 2),
                'discount' => round((float) $payments->sum('discount_amount'), 2),
                'total' => round((float) $payments->sum('total_amount'), 2),
                'balance_after' => round((float) $agreement->outstanding_amount + $laterReduction, 2),
                'down_payment_outstanding' => (float) $agreement->down_payment_outstanding,
            ],
            'next_due' => $nextDue,
            'agreement' => $agreement->only([
                'id', 'invoice_no', 'agreement_no', 'invoice_date', 'customer_code', 'customer_name',
                'customer_nic', 'customer_phone', 'customer_address', 'schema_type', 'instalment',
                'no_of_instalment', 'contract_amount', 'status',
            ]),
            'company' => \App\Models\Company::query()->orderBy('id')->first(),
            'branch' => \App\Models\BranchDel::query()->where('bccode', $branchCode)->first(),
        ];
    }

    // ─── Installment receipt corrections ─────────────────────────────────
    // Edit = cancel (full reversal) + re-post as a new linked receipt.
    // Delete = cancel with a reason. Rows are never removed, so receipt
    // numbers are never reused and the audit trail stays complete.
    // Only the latest posted receipt of an agreement can be changed, because
    // penalty / principal splits of later receipts depend on earlier ones.

    /** Payment statuses that no longer count as a collection. */
    public const VOID_PAYMENT_STATUSES = ['returned', 'cancelled'];

    /** Schedule row columns captured before a payment is applied. */
    private const INSTALMENT_SNAPSHOT_FIELDS = [
        'amount_pay', 'balance_amount', 'cash_payment', 'card_payment', 'cheque_payment',
        'bank_transfer', 'discount', 'penalty_amount', 'penalty_total_amount', 'is_waived',
        'status', 'up_date', 'last_payment_at',
    ];

    private const METHOD_COLUMNS = [
        'cash' => 'cash_payment',
        'card' => 'card_payment',
        'cheque' => 'cheque_payment',
        'bank_transfer' => 'bank_transfer',
    ];

    /** Whether this receipt can be edited / cancelled now, and why not. */
    public function receiptCorrectionCheck(string $receiptNo, User $user): array
    {
        $payments = $this->receiptPayments($receiptNo, $user->BC);
        $agreement = THirePurchaseSum::query()
            ->where('invoice_no', $payments->first()->invoice_no)
            ->where('BC', $user->BC)
            ->firstOrFail();
        $blockers = $this->correctionBlockers($receiptNo, $payments, $agreement, $user);
        $dayClosed = DayEnd::isClosed($user->BC, $payments->first()->payment_date->format('Y-m-d'));
        $canOverride = $dayClosed && $user->isSuperAdmin();
        $allowed = $blockers === [] && (! $dayClosed || $canOverride);

        return [
            'receipt_no' => $receiptNo,
            'can_edit' => $allowed,
            'can_cancel' => $allowed,
            'blockers' => $dayClosed && ! $canOverride
                ? array_merge($blockers, [DayEnd::closedMessage($payments->first()->payment_date->format('Y-m-d'))])
                : $blockers,
            'day_closed' => $dayClosed,
            'can_override_closed_day' => $canOverride,
        ];
    }

    /** Cancel (void) a receipt and reverse every effect it had. */
    public function cancelInstallmentReceipt(string $receiptNo, string $reason, bool $overrideClosedDay, User $user): array
    {
        $result = DB::transaction(function () use ($receiptNo, $reason, $overrideClosedDay, $user) {
            [$payments, $agreement] = $this->lockReceipt($receiptNo, $user);
            $before = $this->receiptSnapshot($payments);
            $reversal = $this->reverseReceipt($receiptNo, $payments, $agreement, $reason, $overrideClosedDay, $user);

            return compact('before', 'reversal') + ['agreement_id' => $agreement->id];
        });

        app(ActivityLogger::class)->log(
            'receipt_cancelled',
            'installments',
            $receiptNo,
            [
                'old' => $result['before'] + ['status' => 'posted'],
                'new' => [
                    'status' => 'cancelled',
                    'reason' => $reason,
                    'reversal_date' => $result['reversal']['reversal_date'],
                    'closed_day_override' => $result['reversal']['closed_day_override'],
                ],
            ],
            'InstallmentReceipt',
            $receiptNo
        );

        return [
            'receipt_no' => $receiptNo,
            'status' => 'cancelled',
            'agreement' => $this->loadAgreement($result['agreement_id'], $user->BC),
        ];
    }

    /**
     * Correct a receipt: cancel it and post the corrected collection as a new receipt.
     * With $data['preview'] the whole thing runs and is rolled back, returning the
     * would-be receipt (penalty is recalculated for the new payment date).
     */
    public function editInstallmentReceipt(string $receiptNo, array $data, User $user): array
    {
        $preview = (bool) ($data['preview'] ?? false);
        $override = (bool) ($data['override_closed_day'] ?? false);

        $run = function () use ($receiptNo, $data, $override, $user) {
            [$payments, $agreement] = $this->lockReceipt($receiptNo, $user);
            $before = $this->receiptSnapshot($payments);
            $firstInstalmentId = (int) $payments->min('instalment_id');

            $reversal = $this->reverseReceipt($receiptNo, $payments, $agreement, $data['reason'], $override, $user);

            $amount = round((float) $data['amount'], 2);
            $discount = round((float) ($data['discount'] ?? 0), 2);
            $this->validatePaymentMethod($amount, $data['payment_method'], $data, $user);
            if ($amount <= 0 && $discount <= 0) {
                throw ValidationException::withMessages(['amount' => 'Payment or discount must be greater than zero.']);
            }
            $newDayOverride = DayEnd::assertOpenOrOverride($data['payment_date'], $user, $override);

            $first = TInstalment::query()
                ->whereKey($firstInstalmentId)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $newReceiptNo = $this->applyInstallmentPayment($agreement, $first, array_merge($data, [
                'source' => 'collection',
                'replaces_receipt' => $receiptNo,
            ]), $user);

            THpInstallmentPayment::query()
                ->where('BC', $user->BC)
                ->whereIn('id', $payments->pluck('id'))
                ->get()
                ->each(fn (THpInstallmentPayment $payment) => $payment->update(['replaced_by_receipt' => $newReceiptNo]));
            if ($newDayOverride) {
                THpInstallmentPayment::query()
                    ->where('BC', $user->BC)
                    ->where('collection_no', $newReceiptNo)
                    ->update(['closed_day_override' => true]);
            }

            $after = $this->receiptSnapshot($this->receiptPayments($newReceiptNo, $user->BC));

            return [
                'before' => $before,
                'after' => $after,
                'reversal' => $reversal,
                'new_receipt_no' => $newReceiptNo,
                'agreement_id' => $agreement->id,
                'closed_day_override' => $reversal['closed_day_override'] || $newDayOverride,
            ];
        };

        if ($preview) {
            DB::beginTransaction();
            try {
                $result = $run();
            } finally {
                DB::rollBack();
            }

            return [
                'preview' => true,
                'receipt_no' => $receiptNo,
                'before' => $result['before'],
                'after' => $result['after'],
            ];
        }

        $result = DB::transaction($run);

        app(ActivityLogger::class)->log(
            'receipt_edited',
            'installments',
            $receiptNo,
            [
                'old' => $result['before'] + ['receipt_no' => $receiptNo, 'status' => 'posted'],
                'new' => $result['after'] + [
                    'receipt_no' => $result['new_receipt_no'],
                    'status' => 'posted',
                    'reason' => $data['reason'],
                    'closed_day_override' => $result['closed_day_override'],
                ],
            ],
            'InstallmentReceipt',
            $receiptNo
        );

        return [
            'preview' => false,
            'receipt_no' => $receiptNo,
            'new_receipt_no' => $result['new_receipt_no'],
            'before' => $result['before'],
            'after' => $result['after'],
            'agreement' => $this->loadAgreement($result['agreement_id'], $user->BC),
        ];
    }

    /** Payment rows of one receipt (collection number, or legacy payment number). */
    private function receiptPayments(string $receiptNo, string $branchCode, bool $lock = false): Collection
    {
        $query = THpInstallmentPayment::query()
            ->where('BC', $branchCode)
            ->where(function ($query) use ($receiptNo) {
                $query->where('collection_no', $receiptNo)
                    ->orWhere(fn ($legacy) => $legacy->whereNull('collection_no')->where('payment_no', $receiptNo));
            })
            ->orderBy('id');
        if ($lock) {
            $query->lockForUpdate();
        }
        $payments = $query->get();
        if ($payments->isEmpty()) {
            throw (new \Illuminate\Database\Eloquent\ModelNotFoundException())->setModel(THpInstallmentPayment::class, [$receiptNo]);
        }

        return $payments;
    }

    /** @return array{0: Collection, 1: THirePurchaseSum} */
    private function lockReceipt(string $receiptNo, User $user): array
    {
        $invoiceNo = $this->receiptPayments($receiptNo, $user->BC)->first()->invoice_no;
        // Lock order matches payInstallment: agreement first, then its rows.
        $agreement = THirePurchaseSum::query()
            ->where('invoice_no', $invoiceNo)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->firstOrFail();
        TInstalment::query()
            ->where('invoice_no', $invoiceNo)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->get(['id']);

        return [$this->receiptPayments($receiptNo, $user->BC, true), $agreement];
    }

    /** @return list<string> human readable reasons the receipt cannot be changed */
    private function correctionBlockers(string $receiptNo, Collection $payments, THirePurchaseSum $agreement, User $user): array
    {
        $blockers = [];

        $notPosted = $payments->first(fn (THpInstallmentPayment $payment) => $payment->status !== 'posted');
        if ($notPosted) {
            $blockers[] = "This receipt is already {$notPosted->status}.";
        }
        if ($payments->contains(fn (THpInstallmentPayment $payment) => $payment->source === 'agreement')) {
            $blockers[] = 'This 1st installment was collected with the agreement at sale; it cannot be changed here.';
        }
        if (! in_array($agreement->status, ['active', 'completed'], true)) {
            $blockers[] = "The agreement is {$agreement->status}; its receipts can no longer be changed.";
        }

        $newer = THpInstallmentPayment::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $agreement->invoice_no)
            ->where('status', 'posted')
            ->where('id', '>', $payments->max('id'))
            ->orderByDesc('id')
            ->first(['collection_no', 'payment_no']);
        if ($newer) {
            $blockers[] = 'Receipt '.($newer->collection_no ?: $newer->payment_no)
                .' was collected after this one. Cancel the newer receipts first (latest first).';
        }

        $cheque = TCusCheque::query()
            ->where('BC', $user->BC)
            ->where('trans_type', 'HP_INSTALLMENT')
            ->where('trans_no', $receiptNo)
            ->first(['status']);
        if ($cheque && $cheque->status !== 'pending') {
            $blockers[] = "The cheque for this receipt is already {$cheque->status}.";
        }

        return $blockers;
    }

    /** Compact, log-friendly description of a receipt. */
    private function receiptSnapshot(Collection $payments): array
    {
        $head = $payments->first();
        $instalmentNos = TInstalment::query()
            ->whereIn('id', $payments->pluck('instalment_id'))
            ->pluck('instalment_no', 'id');

        return [
            'payment_date' => $head->payment_date?->format('Y-m-d'),
            'payment_method' => $head->payment_method,
            'amount' => round((float) $payments->sum('total_amount'), 2),
            'principal' => round((float) $payments->sum('principal_amount'), 2),
            'penalty' => round((float) $payments->sum('penalty_amount'), 2),
            'discount' => round((float) $payments->sum('discount_amount'), 2),
            'note' => $head->note,
            'lines' => $payments->map(fn (THpInstallmentPayment $payment) => sprintf(
                '%s #%s P %.2f / Pen %.2f / Disc %.2f',
                $payment->payment_no,
                $instalmentNos[$payment->instalment_id] ?? '?',
                (float) $payment->principal_amount,
                (float) $payment->penalty_amount,
                (float) $payment->discount_amount
            ))->implode('; '),
        ];
    }

    /**
     * Reverse every effect of a posted receipt. Caller holds the locks and the transaction.
     */
    private function reverseReceipt(
        string $receiptNo,
        Collection $payments,
        THirePurchaseSum $agreement,
        string $reason,
        bool $overrideClosedDay,
        User $user
    ): array {
        $blockers = $this->correctionBlockers($receiptNo, $payments, $agreement, $user);
        if ($blockers !== []) {
            throw ValidationException::withMessages(['receipt' => $blockers]);
        }

        $paymentDate = $payments->first()->payment_date->format('Y-m-d');
        $overrideUsed = DayEnd::assertOpenOrOverride($paymentDate, $user, $overrideClosedDay);
        // A closed day's cash is frozen: post the reversal today instead.
        $reversalDate = $overrideUsed ? today()->format('Y-m-d') : $paymentDate;

        foreach ($payments->sortByDesc('id') as $payment) {
            $instalment = TInstalment::query()
                ->whereKey($payment->instalment_id)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $this->restoreInstalment($instalment, $payment);

            $payment->update([
                'status' => 'cancelled',
                'cancelled_at' => now(),
                'cancelled_by' => $user->username,
                'cancel_reason' => $reason,
                'closed_day_override' => $overrideUsed || $payment->closed_day_override,
            ]);

            $principal = (float) $payment->principal_amount;
            $penalty = (float) $payment->penalty_amount;
            $discount = (float) $payment->discount_amount;
            // Mirror of postInstallmentJournal.
            $this->accountingService->postJournal('HP_INSTALLMENT_CANCEL', $payment->payment_no, $reversalDate, [
                ['account' => AccountingService::HP_RECEIVABLE, 'debit' => $principal + $discount],
                ['account' => AccountingService::PENALTY_INCOME, 'debit' => $penalty],
                ['account' => $this->paymentMethodAccount($payment->payment_method), 'credit' => $principal + $penalty],
                ['account' => AccountingService::SALES_DISCOUNT, 'credit' => $discount],
            ], $user);
        }

        $amount = round((float) $payments->sum('total_amount'), 2);
        $discountTotal = round((float) $payments->sum('discount_amount'), 2);
        $penaltyTotal = round((float) $payments->sum('penalty_amount'), 2);

        // Customer ledger: undo the HP_INSTALLMENT credit and the HP_PENALTY debit.
        TCustomerAccountTrance::record(
            $receiptNo.'-CANCEL',
            $agreement->customer_code,
            $amount + $discountTotal,
            0,
            'HP_INSTALLMENT_CANCEL',
            $reversalDate,
            $user
        );
        if ($penaltyTotal > 0) {
            TCustomerAccountTrance::record(
                $receiptNo.'-PENALTY-CANCEL',
                $agreement->customer_code,
                0,
                $penaltyTotal,
                'HP_PENALTY_CANCEL',
                $reversalDate,
                $user
            );
        }

        $cheque = TCusCheque::query()
            ->where('BC', $user->BC)
            ->where('trans_type', 'HP_INSTALLMENT')
            ->where('trans_no', $receiptNo)
            ->where('status', 'pending')
            ->lockForUpdate()
            ->first();
        if ($cheque) {
            $cheque->update([
                'status' => 'cancelled',
                'return_reason' => 'Receipt cancelled: '.$reason,
                'processed_by' => $user->id,
                'status_changed_at' => now(),
            ]);
            ChequeStatusHistory::create([
                'cheque_type' => 'customer',
                'cheque_id' => $cheque->id,
                'from_status' => 'pending',
                'to_status' => 'cancelled',
                'action_date' => $reversalDate,
                'reason' => 'Installment receipt '.$receiptNo.' cancelled: '.$reason,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
        }

        $fromStatus = $agreement->status;
        // Previous (opening) penalty this receipt collected or waived is owed again.
        $agreement->opening_penalty_balance = round(
            (float) $agreement->opening_penalty_balance
                + (float) $payments->sum('opening_penalty_amount')
                + (float) $payments->sum('opening_penalty_waived'),
            2
        );
        $agreement->paid_amount = max(0, round((float) $agreement->paid_amount - $amount, 2));
        $agreement->outstanding_amount = round((float) $agreement->instalments()->sum('balance_amount'), 2);
        if ($agreement->status === 'completed' && (float) $agreement->outstanding_amount > 0.009) {
            $agreement->status = 'active';
            $agreement->completed_at = null;
        }
        $agreement->save();
        $this->recordHistory(
            $agreement,
            'installment_cancelled',
            $fromStatus,
            $agreement->status,
            "Receipt {$receiptNo} cancelled ({$payments->pluck('payment_no')->implode(', ')}). Reason: {$reason}"
                .($overrideUsed ? ' [closed day override]' : ''),
            $reversalDate,
            $user
        );

        return [
            'reversal_date' => $reversalDate,
            'closed_day_override' => $overrideUsed,
        ];
    }

    private function instalmentSnapshot(TInstalment $instalment): array
    {
        $snapshot = [];
        foreach (self::INSTALMENT_SNAPSHOT_FIELDS as $field) {
            $snapshot[$field] = $instalment->getRawOriginal($field);
        }

        return $snapshot;
    }

    /** Put a schedule row back to how it was before $payment was applied. */
    private function restoreInstalment(TInstalment $instalment, THpInstallmentPayment $payment): void
    {
        $snapshot = $payment->instalment_before;
        if (is_array($snapshot) && $snapshot !== []) {
            $instalment->forceFill(array_intersect_key($snapshot, array_flip(self::INSTALMENT_SNAPSHOT_FIELDS)));
            $instalment->save();

            return;
        }

        // Legacy payment (no snapshot): subtract what it added.
        $principal = (float) $payment->principal_amount;
        $penalty = (float) $payment->penalty_amount;
        $discount = (float) $payment->discount_amount;
        $methodColumn = self::METHOD_COLUMNS[$payment->payment_method] ?? 'cash_payment';

        $instalment->amount_pay = max(0, round((float) $instalment->amount_pay - $principal, 2));
        $instalment->balance_amount = round((float) $instalment->balance_amount + $principal + $discount, 2);
        $instalment->{$methodColumn} = max(0, round((float) $instalment->{$methodColumn} - $principal - $penalty, 2));
        $instalment->discount = max(0, round((float) $instalment->discount - $discount, 2));
        $instalment->penalty_amount = max(0, round((float) $instalment->penalty_amount - $penalty, 2));
        $instalment->status = $instalment->balance_amount <= 0.009
            ? 'paid'
            : (($instalment->amount_pay > 0 || $instalment->discount > 0) ? 'partial' : 'pending');
        $instalment->save();
    }

    /**
     * Apply a collection to the agreement's open installments, starting at $first.
     * Callers lock the rows and validate the payment method beforehand.
     */
    private function applyInstallmentPayment(
        THirePurchaseSum $agreement,
        TInstalment $first,
        array $data,
        User $user,
        bool $recordCheque = true
    ): string {
        $amount = round((float) $data['amount'], 2);
        $discount = round((float) ($data['discount'] ?? 0), 2);
        $targets = TInstalment::query()
            ->where('invoice_no', $agreement->invoice_no)
            ->where('id', '>=', $first->id)
            ->whereIn('status', ['pending', 'partial'])
            ->orderBy('instalment_no')
            ->lockForUpdate()
            ->get();
        $remaining = $amount;
        $remainingDiscount = $discount;
        $paymentNumbers = [];
        $collectionNo = $this->nextNumber('HPCOL', $user->BC, THpInstallmentPayment::class, 'collection_no');

        // Previous penalty (opening HP) is settled first: collected from the payment, or written off on waive.
        // It rides on the first payment row as penalty, so receipts, the journal and penalty reports include it.
        $openingPenaltyBalance = round((float) $agreement->opening_penalty_balance, 2);
        $openingPenaltyApplied = 0.0;
        $openingPenaltyWaived = 0.0;
        if ($openingPenaltyBalance > 0.009) {
            if ($data['waive_penalty'] ?? false) {
                $openingPenaltyWaived = $openingPenaltyBalance;
            } else {
                $openingPenaltyApplied = round(min($remaining, $openingPenaltyBalance), 2);
                $remaining = round($remaining - $openingPenaltyApplied, 2);
            }
        }
        $openingPenaltyPending = $openingPenaltyApplied + $openingPenaltyWaived > 0.009;

        foreach ($targets as $target) {
            if ($remaining <= 0.009 && $remainingDiscount <= 0.009 && ! $openingPenaltyPending) {
                break;
            }

            $penalty = ($data['waive_penalty'] ?? false)
                ? ['penalty_amount' => 0.0, 'penalty_total_amount' => (float) $target->balance_amount]
                : $this->calculatePenalty(
                    (float) $target->balance_amount,
                    $target->instalment_date->format('Y-m-d'),
                    $agreement->penaltyRate(),
                    $agreement->gracePeriodDays(),
                    $data['payment_date']
                );

            $penaltyApplied = min($remaining, (float) $penalty['penalty_amount']);
            $remaining -= $penaltyApplied;
            $principalApplied = min($remaining, (float) $target->balance_amount);
            $remaining -= $principalApplied;
            $discountApplied = min($remainingDiscount, max(0, (float) $target->balance_amount - $principalApplied));
            $remainingDiscount -= $discountApplied;

            $rowOpeningPenalty = $openingPenaltyPending ? $openingPenaltyApplied : 0.0;
            $rowOpeningWaived = $openingPenaltyPending ? $openingPenaltyWaived : 0.0;
            if ($penaltyApplied + $principalApplied + $discountApplied + $rowOpeningPenalty + $rowOpeningWaived <= 0.009) {
                continue;
            }
            $penaltyApplied = round($penaltyApplied + $rowOpeningPenalty, 2);
            $openingPenaltyPending = false;

            $paymentNo = $this->nextNumber('HPP', $user->BC, THpInstallmentPayment::class, 'payment_no');
            $paymentNumbers[] = $paymentNo;
            THpInstallmentPayment::create([
                'payment_no' => $paymentNo,
                'collection_no' => $collectionNo,
                'instalment_id' => $target->id,
                'invoice_no' => $agreement->invoice_no,
                'payment_date' => $data['payment_date'],
                'principal_amount' => $principalApplied,
                'penalty_amount' => $penaltyApplied,
                'opening_penalty_amount' => $rowOpeningPenalty,
                'opening_penalty_waived' => $rowOpeningWaived,
                'discount_amount' => $discountApplied,
                'total_amount' => $principalApplied + $penaltyApplied,
                'payment_method' => $data['payment_method'],
                'bank_detail_id' => $data['bank_detail_id'] ?? null,
                'note' => $data['note'] ?? null,
                'status' => 'posted',
                'source' => $data['source'] ?? 'collection',
                'instalment_before' => $this->instalmentSnapshot($target),
                'replaces_receipt' => $data['replaces_receipt'] ?? null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $newBalance = round((float) $target->balance_amount - $principalApplied - $discountApplied, 2);
            $target->update([
                'amount_pay' => round((float) $target->amount_pay + $principalApplied, 2),
                'balance_amount' => $newBalance,
                'up_date' => $data['payment_date'],
                'cash_payment' => round((float) $target->cash_payment + ($data['payment_method'] === 'cash' ? $principalApplied + $penaltyApplied : 0), 2),
                'card_payment' => round((float) $target->card_payment + ($data['payment_method'] === 'card' ? $principalApplied + $penaltyApplied : 0), 2),
                'cheque_payment' => round((float) $target->cheque_payment + ($data['payment_method'] === 'cheque' ? $principalApplied + $penaltyApplied : 0), 2),
                'bank_transfer' => round((float) $target->bank_transfer + ($data['payment_method'] === 'bank_transfer' ? $principalApplied + $penaltyApplied : 0), 2),
                'discount' => round((float) $target->discount + $discountApplied, 2),
                'penalty_amount' => round((float) $target->penalty_amount + $penaltyApplied, 2),
                'penalty_total_amount' => $penalty['penalty_total_amount'],
                'is_waived' => (bool) ($data['waive_penalty'] ?? false),
                'status' => $newBalance <= 0.009 ? 'paid' : 'partial',
                'last_payment_at' => now(),
                'UID' => $user->username,
            ]);

            $this->postInstallmentJournal(
                $paymentNo,
                $data['payment_date'],
                $principalApplied,
                $penaltyApplied,
                $discountApplied,
                $data['payment_method'],
                $user
            );
        }

        if ($remaining > 0.009 || $remainingDiscount > 0.009 || $openingPenaltyPending) {
            throw ValidationException::withMessages([
                'amount' => 'Payment and discount exceed the remaining agreement balance.',
            ]);
        }
        if ($openingPenaltyApplied + $openingPenaltyWaived > 0.009) {
            $agreement->opening_penalty_balance = round($openingPenaltyBalance - $openingPenaltyApplied - $openingPenaltyWaived, 2);
        }

        if ($recordCheque && $data['payment_method'] === 'cheque' && $amount > 0) {
            $this->createCustomerCheque(
                $collectionNo,
                'HP_INSTALLMENT',
                $data['payment_date'],
                $amount,
                $data['cheque'] ?? [],
                $user
            );
        }

        $penaltyCollected = round(
            (float) THpInstallmentPayment::query()
                ->where('collection_no', $collectionNo)
                ->where('BC', $user->BC)
                ->sum('penalty_amount'),
            2
        );
        if ($penaltyCollected > 0) {
            TCustomerAccountTrance::record(
                $collectionNo.'-PENALTY',
                $agreement->customer_code,
                $penaltyCollected,
                0,
                'HP_PENALTY',
                $data['payment_date'],
                $user
            );
        }
        TCustomerAccountTrance::record(
            $collectionNo,
            $agreement->customer_code,
            0,
            $amount + $discount,
            'HP_INSTALLMENT',
            $data['payment_date'],
            $user
        );

        $agreement->paid_amount = round((float) $agreement->paid_amount + $amount, 2);
        $agreement->outstanding_amount = round(
            (float) $agreement->instalments()->sum('balance_amount'),
            2
        );
        if ((float) $agreement->outstanding_amount <= 0.009) {
            $from = $agreement->status;
            $agreement->status = 'completed';
            $agreement->completed_at = now();
            $this->recordHistory(
                $agreement,
                'agreement_completed',
                $from,
                'completed',
                'All installment principal balances were settled.',
                $data['payment_date'],
                $user
            );
        } else {
            $this->recordHistory(
                $agreement,
                'installment_payment',
                'active',
                'active',
                'Installment payment recorded: '.implode(', ', $paymentNumbers),
                $data['payment_date'],
                $user
            );
        }
        $agreement->save();

        return $collectionNo;
    }

    public function convertToCash(int $agreementId, array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(function () use ($agreementId, $data, $user) {
            $agreement = THirePurchaseSum::query()
                ->whereKey($agreementId)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            if ($agreement->status !== 'active') {
                throw ValidationException::withMessages(['agreement' => 'Only active agreements can be converted.']);
            }

            $discount = round((float) ($data['discount'] ?? 0), 2);
            // Any unpaid down payment is settled together with the installments.
            $outstanding = round(
                (float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding,
                2
            );
            $settlement = round($outstanding - $discount, 2);
            if ($settlement < 0) {
                throw ValidationException::withMessages(['discount' => 'Discount cannot exceed outstanding balance.']);
            }
            if (abs($settlement - round((float) $data['amount'], 2)) > 0.009) {
                throw ValidationException::withMessages(['amount' => 'Settlement amount must equal outstanding less discount.']);
            }
            $this->validatePaymentMethod($settlement, $data['payment_method'], $data, $user);

            $conversionNo = $this->nextNumber('HPC', $user->BC, THirePurchaseToSale::class, 'conversion_no');
            THirePurchaseToSale::create([
                'conversion_no' => $conversionNo,
                'conversion_date' => $data['conversion_date'],
                'invoice_no' => $agreement->invoice_no,
                'agreement_no' => $agreement->agreement_no,
                'invoice_date' => $agreement->invoice_date,
                'installment_pad_total' => $agreement->paid_amount,
                'customer_nic' => $agreement->customer_nic,
                'customer_name' => $agreement->customer_name,
                'customer_phone' => $agreement->customer_phone,
                'item_net_amount' => $agreement->net_amount,
                'down_payment' => $agreement->down_payment,
                'transport' => $agreement->transport,
                'total_instalment_amount' => $agreement->due_amount,
                'due_amount_as_discount' => $discount,
                'discount' => $discount,
                'Document_Charge' => $agreement->document_charge,
                'amount' => $settlement,
                'cash_payment' => $data['payment_method'] === 'cash' ? $settlement : 0,
                'card_payment' => $data['payment_method'] === 'card' ? $settlement : 0,
                'cheque_payment' => $data['payment_method'] === 'cheque' ? $settlement : 0,
                'bank_transfer' => $data['payment_method'] === 'bank_transfer' ? $settlement : 0,
                'bank_detail_id' => $data['bank_detail_id'] ?? null,
                'conversion_note' => $data['note'] ?? null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $this->postSettlementJournal(
                'HP_CONVERSION',
                $conversionNo,
                $data['conversion_date'],
                $outstanding,
                $settlement,
                $discount,
                $data['payment_method'],
                $user
            );
            TCustomerAccountTrance::record(
                $conversionNo,
                $agreement->customer_code,
                0,
                $outstanding,
                'HP_CONVERSION',
                $data['conversion_date'],
                $user
            );
            if ($data['payment_method'] === 'cheque' && $settlement > 0) {
                $this->createCustomerCheque(
                    $conversionNo,
                    'HP_CONVERSION',
                    $data['conversion_date'],
                    $settlement,
                    $data['cheque'] ?? [],
                    $user
                );
            }

            TInstalment::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->whereIn('status', ['pending', 'partial'])
                ->update(['balance_amount' => 0, 'status' => 'converted', 'UID' => $user->username]);
            THirePurchaseDetail::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->update(['is_cash_converted' => true]);

            $agreement->update([
                'is_cash_converted' => true,
                'status' => 'converted',
                'converted_at' => now(),
                'paid_amount' => round((float) $agreement->paid_amount + $settlement, 2),
                'outstanding_amount' => 0,
                'down_payment_outstanding' => 0,
                'UID' => $user->username,
            ]);
            $this->recordHistory(
                $agreement,
                'cash_conversion',
                'active',
                'converted',
                "Agreement converted with settlement {$settlement} and discount {$discount}.",
                $data['conversion_date'],
                $user
            );

            return $this->loadAgreement($agreement->id, $user->BC);
        });
    }

    /**
     * Collect part or all of a down payment the customer did not fully pay at sale.
     */
    public function collectDownPayment(int $agreementId, array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(function () use ($agreementId, $data, $user) {
            $agreement = THirePurchaseSum::query()
                ->whereKey($agreementId)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            if ($agreement->status !== 'active') {
                throw ValidationException::withMessages([
                    'agreement' => 'Only active agreements can receive down payment collections.',
                ]);
            }

            $balance = round((float) $agreement->down_payment_outstanding, 2);
            $amount = round((float) $data['amount'], 2);
            if ($balance <= 0) {
                throw ValidationException::withMessages(['amount' => 'This agreement has no down payment balance.']);
            }
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => 'Amount must be greater than zero.']);
            }
            if ($amount > $balance + 0.009) {
                throw ValidationException::withMessages([
                    'amount' => 'Amount cannot exceed the down payment balance of '.number_format($balance, 2).'.',
                ]);
            }
            $this->validatePaymentMethod($amount, $data['payment_method'], $data, $user);

            // The sale-time receipt is {invoice}-DP; later collections are -DP2, -DP3, ...
            $previous = TCustomerAccountTrance::query()
                ->where('BC', $user->BC)
                ->where('trance_type', 'HP_DOWN_PAYMENT')
                ->where('no', 'like', $agreement->invoice_no.'-DP%')
                ->count();
            $reference = $agreement->invoice_no.'-DP'.max(2, $previous + 1);
            $date = $data['payment_date'];

            TCustomerAccountTrance::record(
                $reference,
                $agreement->customer_code,
                0,
                $amount,
                'HP_DOWN_PAYMENT',
                $date,
                $user
            );
            $this->postReceipt(
                'HP_DOWN_PAYMENT',
                $reference,
                $date,
                $amount,
                $data['payment_method'],
                AccountingService::HP_RECEIVABLE,
                $user
            );
            $this->recordDownPayment(
                $reference,
                $agreement->invoice_no,
                $date,
                $amount,
                $data['payment_method'],
                $data,
                $user
            );
            if ($data['payment_method'] === 'cheque') {
                $this->createCustomerCheque(
                    $reference,
                    'HP_DOWN_PAYMENT',
                    $date,
                    $amount,
                    $data['cheque'] ?? [],
                    $user
                );
            }

            $remaining = max(0, round($balance - $amount, 2));
            $agreement->update([
                'down_payment_outstanding' => $remaining,
                'paid_amount' => round((float) $agreement->paid_amount + $amount, 2),
                'UID' => $user->username,
            ]);
            $this->recordHistory(
                $agreement,
                'down_payment_collected',
                'active',
                'active',
                'Down payment of '.number_format($amount, 2).' collected ('.str_replace('_', ' ', $data['payment_method']).'). '
                    .($remaining > 0 ? 'Balance '.number_format($remaining, 2).' due.' : 'Down payment fully paid.')
                    .(filled($data['note'] ?? null) ? ' '.$data['note'] : ''),
                $date,
                $user
            );

            return $this->loadAgreement($agreement->id, $user->BC);
        });
    }

    public function returnAgreement(int $agreementId, array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(function () use ($agreementId, $data, $user) {
            $agreement = THirePurchaseSum::query()
                ->whereKey($agreementId)
                ->where('BC', $user->BC)
                ->with('details.item')
                ->lockForUpdate()
                ->firstOrFail();
            if ($agreement->status !== 'active') {
                throw ValidationException::withMessages(['agreement' => 'Only active agreements can be returned.']);
            }

            $store = Store::query()
                ->whereKey($data['store_id'])
                ->where('BC', $user->BC)
                ->firstOrFail();
            $refund = round((float) ($data['refund_amount'] ?? 0), 2);
            if ($refund > (float) $agreement->paid_amount + 0.009) {
                throw ValidationException::withMessages(['refund_amount' => 'Refund cannot exceed collected agreement payments.']);
            }
            if ($refund > 0) {
                $this->validatePaymentMethod($refund, $data['refund_method'] ?? 'cash', $data, $user);
            }

            $returnNo = $this->nextNumber('HPR', $user->BC, THirePurchaseReturnSum::class, 'hpreturn_code', 'bc');
            $return = THirePurchaseReturnSum::create([
                'hpreturn_code' => $returnNo,
                'return_date' => $data['return_date'],
                'store_id' => $store->id,
                'invoice_no' => $agreement->invoice_no,
                'agreement_no' => $agreement->agreement_no,
                'customer_nic' => $agreement->customer_nic,
                'reason' => $data['reason'],
                'gross_amount' => $agreement->gross_amount,
                'net_amount' => $agreement->net_amount,
                'outstanding_written_off' => $agreement->outstanding_amount,
                'refund_amount' => $refund,
                'status' => 'posted',
                'bc' => $user->BC,
                'oc' => $user->username,
            ]);

            $returnedCost = 0.0;
            foreach ($agreement->details as $detail) {
                $qty = (int) $detail->qty - (int) $detail->returned_qty;
                if ($qty <= 0) {
                    continue;
                }
                $serialNumbers = $detail->serial_numbers ?? [];
                try {
                    $returnedCost += $this->stockService->receiveStock(
                        $returnNo,
                        'HP-RETURN',
                        $detail->item_code,
                        $detail->batch_no,
                        $store->id,
                        $qty,
                        (float) $detail->item->standard_purchase_price,
                        (float) $detail->unit_price,
                        $user->BC,
                        $user->username,
                        $serialNumbers
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages(['items' => $exception->getMessage()]);
                }
                // A returned repossessed unit is back in stock as seized goods.
                $this->seizedStock->recordReturn(
                    $user->BC,
                    $agreement->invoice_no,
                    $returnNo,
                    $detail->seizure_detail_id ? (int) $detail->seizure_detail_id : null,
                    $qty,
                    $serialNumbers,
                    $data['return_date'],
                    $user->username
                );

                $this->warrantyService->recordReturn(
                    $agreement->invoice_no,
                    $detail->item,
                    $detail->batch_no,
                    $qty,
                    $serialNumbers,
                    $user->BC,
                    $user->username
                );

                THirePurchaseReturnDetail::create([
                    'hpreturn_code' => $returnNo,
                    'item_code' => $detail->item_code,
                    'batch_no' => $detail->batch_no,
                    'store_id' => $store->id,
                    'serial_numbers' => $serialNumbers,
                    'qty' => $qty,
                    'unit_price' => $detail->unit_price,
                    'net_value' => $detail->net_value,
                    'bc' => $user->BC,
                    'oc' => $user->username,
                ]);
                $detail->update(['returned_qty' => $detail->qty]);
            }

            $this->inventoryLedger->post(
                InventoryLedgerService::HP_RETURN_COGS,
                $returnNo,
                $data['return_date'],
                $returnedCost,
                AccountingService::COST_OF_SALES,
                $user
            );

            $outstanding = (float) $agreement->outstanding_amount;
            if ($outstanding > 0) {
                $this->accountingService->postBalanced(
                    'HP_RETURN_WRITEOFF',
                    $returnNo.'-WO',
                    $data['return_date'],
                    AccountingService::SALES_DISCOUNT,
                    AccountingService::HP_RECEIVABLE,
                    $outstanding,
                    $user
                );
            }
            if ($refund > 0) {
                $this->accountingService->postBalanced(
                    'HP_RETURN_REFUND',
                    $returnNo.'-RF',
                    $data['return_date'],
                    AccountingService::SALES_DISCOUNT,
                    $this->paymentMethodAccount($data['refund_method'] ?? 'cash'),
                    $refund,
                    $user
                );
            }

            TInstalment::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->whereIn('status', ['pending', 'partial'])
                ->update(['balance_amount' => 0, 'status' => 'cancelled', 'UID' => $user->username]);
            $agreement->update([
                'status' => 'returned',
                'outstanding_amount' => 0,
                'returned_amount' => $agreement->net_amount,
                'completed_at' => now(),
                'UID' => $user->username,
            ]);
            $this->recordHistory(
                $agreement,
                'agreement_returned',
                'active',
                'returned',
                $data['reason'],
                $data['return_date'],
                $user
            );

            return $this->loadAgreement($agreement->id, $user->BC);
        });
    }

    public function getDashboardSummary(string $branchCode): array
    {
        $installments = TInstalment::query()->where('BC', $branchCode);

        // One grouped query instead of six separate count/sum queries.
        $byStatus = THirePurchaseSum::query()
            ->where('BC', $branchCode)
            ->toBase()
            ->selectRaw('status, COUNT(*) as total, COALESCE(SUM(outstanding_amount), 0) as outstanding, COALESCE(SUM(paid_amount), 0) as paid')
            ->groupBy('status')
            ->get()
            ->keyBy('status');
        $countFor = fn (string $status) => (int) ($byStatus->get($status)->total ?? 0);

        return [
            'active_agreements' => $countFor('active'),
            'completed_agreements' => $countFor('completed'),
            'converted_agreements' => $countFor('converted'),
            'returned_agreements' => $countFor('returned'),
            'seized_agreements' => $countFor('seized'),
            'rescheduled_agreements' => $countFor('rescheduled'),
            'total_outstanding' => round((float) ($byStatus->get('active')->outstanding ?? 0), 2),
            'total_collected' => round((float) $byStatus->sum('paid'), 2),
            'overdue_installments' => (clone $installments)
                ->whereIn('status', ['pending', 'partial'])
                ->whereDateIndexed('instalment_date', '<', today())
                ->count(),
            'overdue_amount' => round((float) (clone $installments)
                ->whereIn('status', ['pending', 'partial'])
                ->whereDateIndexed('instalment_date', '<', today())
                ->sum('balance_amount'), 2),
            'due_today' => (clone $installments)
                ->whereIn('status', ['pending', 'partial'])
                ->whereDateIndexed('instalment_date', today())
                ->count(),
        ];
    }

    public function options(User $user): array
    {
        if (MSchema::customEnabled()) {
            MSchema::ensureCustom($user->BC, $user->username);
        }

        return [
            'customers' => Customer::query()->with('route.area')->where('BC', $user->BC)->orderBy('name')->get(),
            'guarantors' => MGuarantor::query()->where('BC', $user->BC)->orderBy('name')->get(),
            'schemas' => MSchema::query()->with('documentChargeRanges')->where('BC', $user->BC)->availableForHp()->orderBy('SchemaType')->get(),
            'stores' => Store::query()->where('BC', $user->BC)->orderBy('name')->get(),
            'items' => $this->stockService->getInventorySnapshot($user->BC),
            'bank_accounts' => BankDetail::query()->where('BC', $user->BC)->orderBy('bank_name')->get(),
            'cheque_banks' => $this->chequeEntryService->options($user->BC),
        ];
    }

    /**
     * What a reschedule would look like: the customer's remaining balance financed again
     * under the chosen scheme. Nothing is saved.
     */
    public function previewReschedule(int $agreementId, array $data, User $user): array
    {
        $agreement = $this->findAgreement($agreementId, $user);
        $this->assertReschedulable($agreement, $user);
        $balance = $this->rescheduleBalance($agreement);
        $calc = $this->rescheduleCalculation($balance, $data, $user);
        unset($calc['schema']);

        return [
            'balance' => $balance,
            'installment_outstanding' => round((float) $agreement->outstanding_amount, 2),
            'down_payment_outstanding' => round((float) $agreement->down_payment_outstanding, 2),
            'unpaid_penalty' => $this->unpaidPenalty($agreement),
            'calculation' => $calc,
        ];
    }

    /**
     * Reschedule an agreement the customer cannot keep paying: the old agreement is closed as
     * "rescheduled" (its unpaid installments cancelled) and a new linked agreement finances the
     * remaining balance under the chosen scheme. The goods stay with the customer, so no stock moves.
     */
    public function rescheduleAgreement(int $agreementId, array $data, User $user): THirePurchaseSum
    {
        return DB::transaction(function () use ($agreementId, $data, $user) {
            $old = $this->findAgreement($agreementId, $user, true);
            $old->load('details');
            $this->assertReschedulable($old, $user);
            DayEnd::assertOpenOrOverride($data['invoice_date'], $user, false);

            $balance = $this->rescheduleBalance($old);
            $calc = $this->rescheduleCalculation($balance, $data, $user);
            $schema = $calc['schema'];
            $contract = (float) $calc['gross_hp_amount'];
            $documentCharge = $calc['document_charge_in_capital'] ? (float) $calc['document_charge'] : 0.0;

            $invoiceNo = $this->hpNumber('hp_reschedule_invoice', 'RHP', $user->BC, 'invoice_no');
            $agreementNo = $this->hpNumber('hp_agreement', 'AGR', $user->BC, 'agreement_no');

            $new = THirePurchaseSum::create([
                'invoice_no' => $invoiceNo,
                'reference_no' => $old->agreement_no,
                'agreement_no' => $agreementNo,
                'invoice_date' => $data['invoice_date'],
                'customer_code' => $old->customer_code,
                'customer_name' => $old->customer_name,
                'customer_nic' => $old->customer_nic,
                'customer_phone' => $old->customer_phone,
                'customer_address' => $old->customer_address,
                'guarantor_1_code' => array_key_exists('guarantor_1_code', $data) ? $data['guarantor_1_code'] : $old->guarantor_1_code,
                'guarantor_2_code' => array_key_exists('guarantor_2_code', $data) ? $data['guarantor_2_code'] : $old->guarantor_2_code,
                'schema_type' => $schema->SchemaType,
                'store_id' => $old->store_id,
                'document_charge_type' => $calc['document_charge_type'] ?? 'percentage',
                'document_charge_rate' => $calc['document_charge_rate'] ?? 0,
                'document_charge' => $documentCharge,
                'down_payment_rate' => 0,
                'down_payment' => 0,
                'advance_applied' => 0,
                'down_payment_outstanding' => 0,
                'transport' => 0,
                'instalment_rate' => $schema->InstallmentRate,
                'instalment_amount' => round($calc['interest_amount'] + $calc['rounding_adjustment'], 2),
                'no_of_instalment' => $calc['no_of_installments'],
                'instalment_due_date' => $data['instalment_due_date'] ?? (int) Carbon::parse($data['invoice_date'])->day,
                'instalment' => $calc['installment_monthly'],
                'due_amount' => $contract,
                'gross_amount' => $balance,
                'discount' => 0,
                'discount_type' => 'amount',
                'discount_value' => 0,
                'net_amount' => $balance,
                'contract_amount' => $contract,
                'paid_amount' => 0,
                'outstanding_amount' => $contract,
                'returned_amount' => 0,
                'is_cash_converted' => false,
                'is_opening' => false,
                'document_charge_in_capital' => true,
                'interest_on_document_charge' => $calc['interest_on_document_charge'],
                'first_installment_collected' => 0,
                'penalty_rate' => $calc['penalty_rate'],
                'grace_period_days' => $calc['grace_period_days'],
                'rescheduled_from_invoice_no' => $old->invoice_no,
                'status' => 'active',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            // Same goods, valued at their share of the balance being financed again.
            $lines = $old->details->filter(fn (THirePurchaseDetail $detail) => (int) $detail->qty - (int) $detail->returned_qty > 0)->values();
            $oldTotal = (float) $lines->sum('net_value');
            $allocated = 0.0;
            foreach ($lines as $index => $detail) {
                $qty = (int) $detail->qty - (int) $detail->returned_qty;
                $value = $index === $lines->count() - 1
                    ? round($balance - $allocated, 2)
                    : round($oldTotal > 0 ? $balance * (float) $detail->net_value / $oldTotal : $balance / $lines->count(), 2);
                $allocated = round($allocated + $value, 2);

                THirePurchaseDetail::create([
                    'invoice_no' => $invoiceNo,
                    'invoice_date' => $data['invoice_date'],
                    'item_code' => $detail->item_code,
                    'Item_s_code' => null,
                    'item_description' => $detail->item_description,
                    'batch_no' => $detail->batch_no,
                    'store_id' => $detail->store_id,
                    'serial_numbers' => $detail->serial_numbers ?? [],
                    'qty' => $qty,
                    'returned_qty' => 0,
                    'unit_price' => round($value / max(1, $qty), 2),
                    'discount_precentage' => 0,
                    'discount' => 0,
                    'discount_type' => 'amount',
                    'discount_value' => 0,
                    'net_value' => $value,
                    'is_cash_converted' => false,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);
            }

            $this->createSchedule($new, $calc, $user);

            // Old receivable moves onto the new agreement; the added interest and document charge are new income.
            $this->accountingService->postJournal('HP_RESCHEDULE', $invoiceNo, $data['invoice_date'], [
                ['account' => AccountingService::HP_RECEIVABLE, 'debit' => $contract],
                ['account' => AccountingService::HP_RECEIVABLE, 'credit' => $balance, 'reference' => $old->invoice_no],
                ['account' => AccountingService::HP_INTEREST_INCOME, 'credit' => round($calc['interest_amount'] + $calc['rounding_adjustment'], 2)],
                ['account' => AccountingService::DOCUMENT_CHARGE_INCOME, 'credit' => $documentCharge],
            ], $user);
            TCustomerAccountTrance::record($old->invoice_no.'-RS', $old->customer_code, 0, $balance, 'HP_RESCHEDULE', $data['invoice_date'], $user);
            TCustomerAccountTrance::record($invoiceNo, $old->customer_code, $contract, 0, 'HP_AGREEMENT', $data['invoice_date'], $user);

            TInstalment::query()
                ->where('invoice_no', $old->invoice_no)
                ->whereIn('status', ['pending', 'partial'])
                ->update(['balance_amount' => 0, 'status' => 'cancelled', 'UID' => $user->username]);
            $old->update([
                'status' => 'rescheduled',
                'outstanding_amount' => 0,
                'down_payment_outstanding' => 0,
                'rescheduled_to_invoice_no' => $invoiceNo,
                'completed_at' => now(),
                'UID' => $user->username,
            ]);

            $terms = "{$calc['no_of_installments']} installments of ".number_format((float) $calc['installment_monthly'], 2);
            $this->recordHistory(
                $old,
                'agreement_rescheduled',
                'active',
                'rescheduled',
                "Balance ".number_format($balance, 2)." rescheduled to {$agreementNo} ({$terms}). Reason: {$data['reason']}",
                $data['invoice_date'],
                $user
            );
            $this->recordHistory(
                $new,
                'created_from_reschedule',
                null,
                'active',
                "Created from {$old->agreement_no}: balance ".number_format($balance, 2).", {$terms}.",
                $data['invoice_date'],
                $user
            );

            return $this->loadAgreement($new->id, $user->BC);
        });
    }

    private function assertReschedulable(THirePurchaseSum $agreement, User $user): void
    {
        if ($agreement->status !== 'active') {
            throw ValidationException::withMessages(['agreement' => "The agreement is {$agreement->status}; only active agreements can be rescheduled."]);
        }
        if ($this->rescheduleBalance($agreement) <= 0) {
            throw ValidationException::withMessages(['agreement' => 'The agreement has no remaining balance to reschedule.']);
        }
        $openSeizure = HpSeizure::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $agreement->invoice_no)
            ->where('status', HpSeizure::STATUS_ORDERED)
            ->value('seizure_no');
        if ($openSeizure) {
            throw ValidationException::withMessages(['agreement' => "Seizing order {$openSeizure} is open on this agreement. Cancel it before rescheduling."]);
        }
    }

    /** Everything the customer still owes on the agreement: unpaid installments plus any unpaid down payment. */
    private function rescheduleBalance(THirePurchaseSum $agreement): float
    {
        return round((float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding, 2);
    }

    private function rescheduleCalculation(float $balance, array $data, User $user): array
    {
        return $this->calculate([
            'schema_type' => $data['schema_type'],
            'net_amount' => $balance,
            'down_payment' => 0,
            'transport' => 0,
            'scheme' => $data['scheme'] ?? null,
            'interest_on_document_charge' => $data['interest_on_document_charge'] ?? null,
        ], $user->BC);
    }

    /** Late charges on the agreement's overdue installments (not carried into a reschedule). */
    private function unpaidPenalty(THirePurchaseSum $agreement): float
    {
        $penalty = 0.0;
        TInstalment::query()
            ->where('invoice_no', $agreement->invoice_no)
            ->whereIn('status', ['pending', 'partial'])
            ->where('is_waived', false)
            ->whereDateIndexed('instalment_date', '<', today())
            ->where('balance_amount', '>', 0)
            ->get(['instalment_date', 'balance_amount'])
            ->each(function (TInstalment $instalment) use ($agreement, &$penalty) {
                $penalty += $this->calculatePenalty(
                    (float) $instalment->balance_amount,
                    $instalment->instalment_date->toDateString(),
                    $agreement->penaltyRate(),
                    $agreement->gracePeriodDays()
                )['penalty_amount'];
            });

        // Plus any previous (opening) penalty not yet collected.
        return round($penalty + (float) $agreement->opening_penalty_balance, 2);
    }

    public function loadAgreement(int $id, string $branchCode): THirePurchaseSum
    {
        return THirePurchaseSum::query()
            ->whereKey($id)
            ->where('BC', $branchCode)
            ->with([
                'customer',
                'store',
                'schema',
                'collector:id,name',
                'details.item',
                'details.store',
                'instalments.payments.bankAccount',
                'instalments.payments.submission.visit',
                'histories',
                'conversions',
                'returns.details',
                'advanceAllocations.advance',
                'downPayments.bankAccount',
                'warranties',
                'seizures.details',
                'rescheduledFrom',
                'rescheduledTo',
            ])
            ->firstOrFail();
    }

    private function prepareLines(array $lines, Collection $items, Store $store, User $user): array
    {
        $prepared = [];
        foreach ($lines as $index => $line) {
            $item = $items->get($line['item_code']);
            if (! $item) {
                throw ValidationException::withMessages(["items.{$index}.item_code" => 'Item is not available in this branch.']);
            }
            $qty = (int) $line['qty'];
            $batchNo = $item->is_batch ? ($line['batch_no'] ?? null) : null;
            $serialNumbers = $line['serial_numbers'] ?? [];
            $priceType = $this->pricingService->normalizePriceType($item, $line['price_type'] ?? null);
            // Repossessed units sell at their own resale price, outside the item's price rules.
            $seizedMatches = $this->seizedStock->resolveLine(
                $user->BC,
                $item,
                $batchNo,
                $serialNumbers,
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
                    ->where('store_id', $store->id)
                    ->where('BC', $user->BC)
                    ->first();
                if (! $batch) {
                    throw ValidationException::withMessages(["items.{$index}.batch_no" => 'Selected batch is not available in this store.']);
                }
                $unitPrice = round($this->pricingService->batchPrice($batch, $priceType), 2);
            } else {
                $unitPrice = round((float) ($line['unit_price'] ?? ($isSeized
                    ? $seizedMatches[0]['detail']->resale_price
                    : $this->pricingService->standardPrice($item, $priceType))), 2);
            }

            if (! $isSeized) {
                $this->pricingService->assertTierRules(
                    $item,
                    $priceType,
                    $qty,
                    $unitPrice,
                    $index,
                    $item->is_batch ? $batch ?? null : null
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

            $gross = round($unitPrice * $qty, 2);
            $discountType = $line['discount_type'] ?? 'amount';
            $discountValue = round((float) ($line['discount'] ?? 0), 2);
            $discount = Discount::resolve(
                $gross,
                $discountValue,
                $discountType,
                "items.{$index}.discount"
            );
            $net = round($gross - $discount, 2);
            if ($net < 0) {
                throw ValidationException::withMessages(["items.{$index}.discount" => 'Discount cannot exceed line value.']);
            }
            $prepared[] = compact('index', 'item', 'qty', 'batchNo', 'serialNumbers') + [
                'batch_no' => $batchNo,
                'serial_numbers' => $serialNumbers,
                'unit_price' => $unitPrice,
                'price_type' => $priceType,
                'gross_value' => $gross,
                'discount' => $discount,
                'discount_type' => $discountType,
                'discount_value' => $discountValue,
                'net_value' => $net,
                'seized' => $seizedMatches,
            ];
        }
        return $prepared;
    }

    private function createSchedule(THirePurchaseSum $agreement, array $calc, User $user): void
    {
        $remaining = (float) $calc['gross_hp_amount'];
        $invoiceDate = Carbon::parse($agreement->invoice_date);
        for ($number = 1; $number <= $calc['no_of_installments']; $number++) {
            $amount = $number === $calc['no_of_installments']
                ? round($remaining, 2)
                : min(round((float) $calc['installment_monthly'], 2), round($remaining, 2));
            $remaining = round($remaining - $amount, 2);
            $month = $invoiceDate->copy()->addMonthsNoOverflow($number);
            $dueDay = min((int) $agreement->instalment_due_date, $month->daysInMonth);
            $dueDate = $month->setDay($dueDay);

            TInstalment::create([
                'invoice_no' => $agreement->invoice_no,
                'agreement_no' => $agreement->agreement_no,
                'invoice_date' => $agreement->invoice_date,
                'customer_code' => $agreement->customer_code,
                'customer_name' => $agreement->customer_name,
                'instalment_no' => $number,
                'instalment_date' => $dueDate->format('Y-m-d'),
                'instalment_amount' => $amount,
                'base_amount' => $amount,
                'instalment' => $amount,
                'amount_pay' => 0,
                'balance_amount' => $amount,
                'status' => 'pending',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
        }
    }

    private function postAgreementJournal(THirePurchaseSum $agreement, array $calc, string $postingNo, string $postingDate, User $user): void
    {
        $lines = [
            ['account' => AccountingService::HP_RECEIVABLE, 'debit' => $calc['contract_amount']],
            ['account' => AccountingService::SALES_INCOME, 'credit' => $agreement->net_amount],
            ['account' => AccountingService::HP_INTEREST_INCOME, 'credit' => round($calc['interest_amount'] + ($calc['rounding_adjustment'] ?? 0), 2)],
            ['account' => AccountingService::DOCUMENT_CHARGE_INCOME, 'credit' => $calc['document_charge']],
            ['account' => AccountingService::TRANSPORT_INCOME, 'credit' => $calc['transport']],
        ];
        $this->accountingService->postJournal(
            'HP_AGREEMENT',
            $postingNo,
            $postingDate,
            $lines,
            $user
        );
    }

    private function postReceipt(
        string $type,
        string $number,
        string $date,
        float $amount,
        string $method,
        string $creditAccount,
        User $user
    ): void {
        if ($amount <= 0) {
            return;
        }
        $this->accountingService->postBalanced(
            $type,
            $number,
            $date,
            $this->paymentMethodAccount($method),
            $creditAccount,
            $amount,
            $user
        );
    }

    /** Keep the down payment receipt with the bank account that received it (for the bank books). */
    private function recordDownPayment(
        string $receiptNo,
        string $invoiceNo,
        string $date,
        float $amount,
        string $method,
        array $data,
        User $user
    ): void {
        if ($amount <= 0) {
            return;
        }

        THpDownPayment::create([
            'receipt_no' => $receiptNo,
            'invoice_no' => $invoiceNo,
            'payment_date' => $date,
            'amount' => round($amount, 2),
            'payment_method' => $method,
            'bank_detail_id' => in_array($method, ['card', 'bank_transfer'], true)
                ? (int) $data['bank_detail_id']
                : null,
            'status' => THpDownPayment::STATUS_POSTED,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);
    }

    private function postInstallmentJournal(
        string $paymentNo,
        string $date,
        float $principal,
        float $penalty,
        float $discount,
        string $method,
        User $user
    ): void {
        $lines = [
            ['account' => $this->paymentMethodAccount($method), 'debit' => $principal + $penalty],
            ['account' => AccountingService::SALES_DISCOUNT, 'debit' => $discount],
            ['account' => AccountingService::HP_RECEIVABLE, 'credit' => $principal + $discount],
            ['account' => AccountingService::PENALTY_INCOME, 'credit' => $penalty],
        ];
        $this->accountingService->postJournal('HP_INSTALLMENT', $paymentNo, $date, $lines, $user);
    }

    private function postSettlementJournal(
        string $type,
        string $number,
        string $date,
        float $outstanding,
        float $settlement,
        float $discount,
        string $method,
        User $user
    ): void {
        $this->accountingService->postJournal($type, $number, $date, [
            ['account' => $this->paymentMethodAccount($method), 'debit' => $settlement],
            ['account' => AccountingService::SALES_DISCOUNT, 'debit' => $discount],
            ['account' => AccountingService::HP_RECEIVABLE, 'credit' => $outstanding],
        ], $user);
    }

    private function paymentMethodAccount(string $method): string
    {
        return match ($method) {
            'bank_transfer', 'card' => AccountingService::BANK,
            'cheque' => AccountingService::CHEQUES_IN_HAND,
            default => AccountingService::CASH,
        };
    }

    private function validatePaymentMethod(float $amount, string $method, array $data, User $user): void
    {
        if (! in_array($method, ['cash', 'card', 'cheque', 'bank_transfer'], true)) {
            throw ValidationException::withMessages(['payment_method' => 'Select a valid payment method.']);
        }
        if ($amount <= 0) {
            return;
        }
        if (in_array($method, ['card', 'bank_transfer'], true)) {
            $exists = BankDetail::query()
                ->whereKey($data['bank_detail_id'] ?? null)
                ->where('BC', $user->BC)
                ->exists();
            if (! $exists) {
                throw ValidationException::withMessages(['bank_detail_id' => 'Select a valid branch bank account.']);
            }
        }
        if ($method === 'cheque') {
            foreach (['bank_id', 'bank_branch_id', 'cheque_no', 'account_no', 'due_date'] as $field) {
                if (blank($data['cheque'][$field] ?? null)) {
                    throw ValidationException::withMessages(["cheque.{$field}" => 'Cheque details are required.']);
                }
            }
            $this->chequeEntryService->validateSource($data['cheque'], $user);
        }
    }

    private function createCustomerCheque(
        string $transactionNo,
        string $transactionType,
        string $date,
        float $amount,
        array $chequeData,
        User $user
    ): void {
        $this->chequeEntryService->createCustomer(
            $transactionNo,
            $transactionType,
            $date,
            $amount,
            $chequeData,
            $user,
            AccountingService::HP_RECEIVABLE,
            false
        );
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
            TCustomerHpAdvanceAllocation::create([
                'advance_payment_no' => $advance->payment_no,
                'hp_invoice_no' => $invoiceNo,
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

    public function recordHistory(
        THirePurchaseSum $agreement,
        string $event,
        ?string $from,
        string $to,
        ?string $description,
        string $date,
        User $user
    ): void {
        HpStatusHistory::create([
            'invoice_no' => $agreement->invoice_no,
            'event' => $event,
            'from_status' => $from,
            'to_status' => $to,
            'description' => $description,
            'event_date' => $date,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);
    }

    /**
     * HP agreements need a valid NIC: customers may be created without one
     * (cash customers), but it must be added before an HP agreement.
     */
    private function assertCustomerHasValidNic(Customer $customer): void
    {
        if (! Nic::isValid($customer->NIC)) {
            throw ValidationException::withMessages([
                'customer_code' => blank($customer->NIC)
                    ? "Customer {$customer->Code} has no NIC. A valid NIC is required for HP agreements: add it on the Customers page first."
                    : "Customer {$customer->Code} has an invalid NIC ({$customer->NIC}). A valid NIC is required for HP agreements: correct it on the Customers page first.",
            ]);
        }
    }

    /** Agreement / invoice number: the user's format when set up, otherwise the standard {PREFIX}-{BC}-{Ymd}-{NNNN}. */
    private function hpNumber(string $document, string $prefix, string $branchCode, string $column): string
    {
        return $this->documentNumbers->next(
            $document,
            $branchCode,
            THirePurchaseSum::class,
            $column,
            fn () => $this->nextNumber($prefix, $branchCode, THirePurchaseSum::class, $column)
        );
    }

    public function nextNumber(
        string $prefix,
        string $branchCode,
        string $modelClass,
        string $column,
        string $branchColumn = 'BC'
    ): string {
        $sequence = $modelClass::query()
            ->where($branchColumn, $branchCode)
            ->whereBetween('created_at', [today(), today()->endOfDay()])
            ->count() + 1;

        return "{$prefix}-{$branchCode}-".now()->format('Ymd').'-'.str_pad($sequence, 4, '0', STR_PAD_LEFT);
    }
}
