<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\ChequeStatusHistory;
use App\Models\Customer;
use App\Models\HpSeizure;
use App\Models\HpSeizureDetail;
use App\Models\Item;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\TAccountTran;
use App\Models\TAdvancCusPayment;
use App\Models\TCusCheque;
use App\Models\TCustomerAccountTrance;
use App\Models\TCustomerInvoicePayment;
use App\Models\THirePurchaseSum;
use App\Models\TInvoiceSum;
use App\Models\TItemMovement;
use App\Models\TItemSerialMovement;
use App\Models\TPurchasesSum;
use App\Models\TSupplierInvoicePayment;
use App\Models\TSupPurchaseTrance;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Go-live opening balances brought in from the old system.
 *
 * Every entry posts against 3001 Opening Balance Equity and never moves stock or cash.
 * Customer and supplier balances are stored as detail-less invoice / purchase headers
 * flagged is_opening, so Customer Payments, Supplier Payments, outstanding lists and
 * statements settle them exactly like normal documents.
 */
class OpeningBalanceService
{
    public const CUSTOMER_TYPE = 'OPENING_AR';
    public const SUPPLIER_TYPE = 'OPENING_AP';
    public const CHEQUE_TYPE = 'OPENING_CHEQUE';
    public const ADVANCE_TYPE = 'OPENING_ADVANCE';
    public const BANK_TYPE = 'BANK_OPENING';
    public const SEIZED_TYPE = 'OPENING_SEIZED';

    public function __construct(
        private readonly AccountingService $accountingService,
        private readonly DocumentReversalService $reversalService,
        private readonly ChequeEntryService $chequeEntryService,
    ) {}

    public function createCustomerOpening(array $data, User $user): TInvoiceSum
    {
        return DB::transaction(function () use ($data, $user) {
            $customer = Customer::query()
                ->where('Code', $data['customer_code'])
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $amount = round((float) $data['amount'], 2);
            $date = $data['invoice_date'];
            $number = $this->nextNumber('OINV', $user->BC, TInvoiceSum::class);

            $invoice = TInvoiceSum::create([
                'Invoice_no' => $number,
                'reference_no' => $data['reference_no'] ?? null,
                'opening_reference_no' => $data['reference_no'] ?? null,
                'opening_note' => $data['note'] ?? null,
                'is_opening' => true,
                'Invoice_date' => $date,
                'due_date' => $data['due_date'] ?? null,
                'customer_code' => $customer->Code,
                'Customer_NIC' => $customer->NIC ?? '',
                'Customer_Name' => $customer->name,
                'Customer_Phone' => $customer->phone,
                'Customer_Address' => $customer->address,
                'Gross_Amount' => $amount,
                'Discount' => 0,
                'Net_Amount' => $amount,
                'Cash_Pay' => 0,
                'Credite' => $amount,
                'paid_amount' => 0,
                'payment_status' => 'unpaid',
                'status' => 'posted',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            TCustomerAccountTrance::create([
                'no' => $number,
                'customer_code' => $customer->Code,
                'dr_amount' => $amount,
                'cr_amount' => 0,
                'trance_type' => self::CUSTOMER_TYPE,
                'trance_no' => $number,
                'dDate' => $date,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $this->accountingService->postBalanced(
                self::CUSTOMER_TYPE,
                $number,
                $date,
                AccountingService::ACCOUNTS_RECEIVABLE,
                AccountingService::OPENING_BALANCE_EQUITY,
                $amount,
                $user
            );

            return $invoice->load('customer');
        });
    }

    public function createSupplierOpening(array $data, User $user): TPurchasesSum
    {
        return DB::transaction(function () use ($data, $user) {
            $supplier = Supplier::query()
                ->where('Code', $data['supplier_code'])
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $amount = round((float) $data['amount'], 2);
            $date = $data['invoice_date'];
            $number = $this->nextNumber('OPUR', $user->BC, TPurchasesSum::class);

            $purchase = TPurchasesSum::create([
                'Invoice_no' => $number,
                'Ref_no' => $data['reference_no'] ?? null,
                'opening_reference_no' => $data['reference_no'] ?? null,
                'opening_note' => $data['note'] ?? null,
                'is_opening' => true,
                'Invoice_date' => $date,
                'due_date' => $data['due_date'] ?? null,
                'supplier_code' => $supplier->Code,
                'Customer_NIC' => $supplier->Code,
                'Customer_Name' => $supplier->name,
                'Customer_Phone' => $supplier->phone,
                'Gross_Amount' => $amount,
                'Discount' => 0,
                'Net_Amount' => $amount,
                'cash_payment' => 0,
                'credit_payment' => $amount,
                'cheque_payment' => 0,
                'paid_amount' => 0,
                'payment_status' => 'unpaid',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            TSupPurchaseTrance::create([
                'no' => $number,
                'supplier' => $supplier->Code,
                'dr_trnce_code' => '',
                'dr_trnce_no' => '',
                'dr_amount' => 0,
                'cr_trnce_code' => self::SUPPLIER_TYPE,
                'cr_trnce_no' => $number,
                'cr_amount' => $amount,
                'trance_type' => self::SUPPLIER_TYPE,
                'trance_no' => $number,
                'dDate' => $date,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $this->accountingService->postBalanced(
                self::SUPPLIER_TYPE,
                $number,
                $date,
                AccountingService::OPENING_BALANCE_EQUITY,
                AccountingService::ACCOUNTS_PAYABLE,
                $amount,
                $user
            );

            return $purchase->load('supplier');
        });
    }

    /** Void an opening receivable entered by mistake. Only allowed before any payment is applied. */
    public function voidCustomerOpening(int $id, User $user): void
    {
        DB::transaction(function () use ($id, $user) {
            $invoice = TInvoiceSum::query()
                ->whereKey($id)
                ->where('BC', $user->BC)
                ->where('is_opening', true)
                ->lockForUpdate()
                ->firstOrFail();

            if ((float) $invoice->paid_amount > 0.009 || TCustomerInvoicePayment::query()->where('sales_invoice_no', $invoice->Invoice_no)->exists()) {
                throw ValidationException::withMessages([
                    'opening' => 'Payments were already applied to this opening balance. Cancel them first.',
                ]);
            }

            $today = today()->format('Y-m-d');
            $this->reversalService->reverseGl([$invoice->Invoice_no], 1, $today, $user);
            $this->reversalService->reverseCustomerLedger([$invoice->Invoice_no], 1, $today, $user);
            $invoice->delete();
        });
    }

    /** Void an opening payable entered by mistake. Only allowed before any payment is applied. */
    public function voidSupplierOpening(int $id, User $user): void
    {
        DB::transaction(function () use ($id, $user) {
            $purchase = TPurchasesSum::query()
                ->whereKey($id)
                ->where('BC', $user->BC)
                ->where('is_opening', true)
                ->lockForUpdate()
                ->firstOrFail();

            if ((float) $purchase->paid_amount > 0.009 || TSupplierInvoicePayment::query()->where('purchase_invoice_no', $purchase->Invoice_no)->exists()) {
                throw ValidationException::withMessages([
                    'opening' => 'Payments were already applied to this opening balance. Cancel them first.',
                ]);
            }

            $today = today()->format('Y-m-d');
            $this->reversalService->reverseGl([$purchase->Invoice_no], 1, $today, $user);
            TSupPurchaseTrance::query()
                ->where('BC', $user->BC)
                ->where('trance_no', $purchase->Invoice_no)
                ->delete();
            $purchase->delete();
        });
    }

    /**
     * A customer cheque the shop already holds (often post-dated). It sits in Cheques In Hand
     * against 3001 and is later passed or returned in Cheque Clearing like any other cheque.
     */
    public function createOpeningCheque(array $data, User $user): TCusCheque
    {
        return DB::transaction(function () use ($data, $user) {
            $customer = Customer::query()
                ->where('Code', $data['customer_code'])
                ->where('BC', $user->BC)
                ->firstOrFail();
            $amount = round((float) $data['amount'], 2);
            $date = $data['received_date'];
            $number = $this->nextDocumentNumber('OCHQ', $user->BC, TCusCheque::class, 'trans_no');

            $cheque = $this->chequeEntryService->createCustomer(
                $number,
                self::CHEQUE_TYPE,
                $date,
                $amount,
                [
                    'bank_id' => $data['bank_id'],
                    'bank_branch_id' => $data['bank_branch_id'],
                    'cheque_no' => $data['cheque_no'],
                    'account_no' => $data['account_no'],
                    'due_date' => $data['due_date'],
                ],
                $user,
                AccountingService::OPENING_BALANCE_EQUITY,
                false
            );
            $cheque->forceFill([
                'customer_code' => $customer->Code,
                'opening_reference_no' => $data['reference_no'] ?? null,
            ])->save();

            $this->accountingService->postBalanced(
                self::CHEQUE_TYPE,
                $number,
                $date,
                AccountingService::CHEQUES_IN_HAND,
                AccountingService::OPENING_BALANCE_EQUITY,
                $amount,
                $user
            );

            return $cheque->load(['sourceBank', 'sourceBranch']);
        });
    }

    public function voidOpeningCheque(int $id, User $user): void
    {
        DB::transaction(function () use ($id, $user) {
            $cheque = TCusCheque::query()
                ->whereKey($id)
                ->where('BC', $user->BC)
                ->where('trans_type', self::CHEQUE_TYPE)
                ->lockForUpdate()
                ->firstOrFail();

            if ($cheque->status !== 'pending') {
                throw ValidationException::withMessages([
                    'opening' => "This cheque is already {$cheque->status} and can no longer be voided.",
                ]);
            }

            $this->reversalService->reverseGl([$cheque->trans_no], 1, today()->format('Y-m-d'), $user);
            ChequeStatusHistory::query()->where('cheque_type', 'customer')->where('cheque_id', $cheque->id)->delete();
            $cheque->delete();
        });
    }

    /**
     * An opening cheque bounced: the customer owes the amount again. The return journal
     * (Dr Accounts Receivable / Cr Cheques In Hand) is posted by ChequeService; this only adds
     * the opening receivable document the customer pays against later. Returns the customer code.
     */
    public function receivableForReturnedCheque(TCusCheque $cheque, string $date, User $user): string
    {
        $customer = Customer::query()
            ->where('Code', $cheque->customer_code)
            ->where('BC', $user->BC)
            ->firstOrFail();
        $amount = round((float) $cheque->amount, 2);

        TInvoiceSum::create([
            'Invoice_no' => $this->nextNumber('OINV', $user->BC, TInvoiceSum::class),
            'reference_no' => "Returned cheque {$cheque->cheques_no}",
            'opening_reference_no' => $cheque->opening_reference_no,
            'opening_note' => "Opening cheque {$cheque->cheques_no} ({$cheque->trans_no}) returned.",
            'is_opening' => true,
            'Invoice_date' => $date,
            'customer_code' => $customer->Code,
            'Customer_NIC' => $customer->NIC ?? '',
            'Customer_Name' => $customer->name,
            'Customer_Phone' => $customer->phone,
            'Customer_Address' => $customer->address,
            'Gross_Amount' => $amount,
            'Discount' => 0,
            'Net_Amount' => $amount,
            'Cash_Pay' => 0,
            'Credite' => $amount,
            'paid_amount' => 0,
            'payment_status' => 'unpaid',
            'status' => 'posted',
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);

        return $customer->Code;
    }

    /**
     * An advance the customer paid in the old system. No money is received today:
     * Dr 3001 Opening Balance Equity / Cr Customer Advances.
     */
    public function createOpeningAdvance(array $data, User $user): TAdvancCusPayment
    {
        return DB::transaction(function () use ($data, $user) {
            $customer = Customer::query()
                ->where('Code', $data['customer_code'])
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $amount = round((float) $data['amount'], 2);
            $date = $data['payment_date'];
            $number = $this->nextDocumentNumber('OADV', $user->BC, TAdvancCusPayment::class, 'payment_no');

            $advance = TAdvancCusPayment::create([
                'payment_no' => $number,
                'payment_date' => $date,
                'customer_code' => $customer->Code,
                'customer_nic' => $customer->NIC,
                'customer_name' => $customer->name,
                'customer_phone' => $customer->phone,
                'payment_note' => $data['note'] ?? 'Opening advance from the old system',
                'amount' => $amount,
                'remaining_amount' => $amount,
                'cash_payment' => 0,
                'card_payment' => 0,
                'cheque_payment' => 0,
                'bank_transfer' => 0,
                'is_carried_forward' => false,
                'is_opening' => true,
                'opening_reference_no' => $data['reference_no'] ?? null,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $customer->advance_balance = round((float) $customer->advance_balance + $amount, 2);
            $customer->save();

            TCustomerAccountTrance::create([
                'no' => $number,
                'customer_code' => $customer->Code,
                'dr_amount' => 0,
                'cr_amount' => $amount,
                'trance_type' => 'CUSTOMER_ADVANCE',
                'trance_no' => $number,
                'dDate' => $date,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $this->accountingService->postBalanced(
                self::ADVANCE_TYPE,
                $number,
                $date,
                AccountingService::OPENING_BALANCE_EQUITY,
                AccountingService::CUSTOMER_ADVANCES,
                $amount,
                $user
            );

            return $advance->load('customer');
        });
    }

    public function voidOpeningAdvance(int $id, User $user): void
    {
        DB::transaction(function () use ($id, $user) {
            $advance = TAdvancCusPayment::query()
                ->whereKey($id)
                ->where('BC', $user->BC)
                ->where('is_opening', true)
                ->lockForUpdate()
                ->firstOrFail();

            if (abs((float) $advance->remaining_amount - (float) $advance->amount) > 0.009) {
                throw ValidationException::withMessages([
                    'opening' => 'Part of this advance was already used on an invoice or agreement. Reverse that first.',
                ]);
            }

            $customer = Customer::query()
                ->where('Code', $advance->customer_code)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            $customer->advance_balance = max(0, round((float) $customer->advance_balance - (float) $advance->amount, 2));
            $customer->save();

            $today = today()->format('Y-m-d');
            $this->reversalService->reverseGl([$advance->payment_no], 1, $today, $user);
            $this->reversalService->reverseCustomerLedger([$advance->payment_no], 1, $today, $user);
            $advance->delete();
        });
    }

    /**
     * Keep a bank account's opening balance in the ledger: Dr 1002 Bank / Cr 3001 for the amount
     * on bank_details (the bank book already adds it). A change reverses the earlier posting and
     * posts the new amount. Refused when the Chart of Accounts already carries an opening balance
     * on 1002, because the same money would then be counted twice.
     */
    public function syncBankOpening(BankDetail $bank, User $user): void
    {
        $target = round((float) $bank->opening_balance, 2);
        $posted = $this->postedBankOpening($bank, $user->BC);
        if (abs($target - $posted) < 0.01) {
            return;
        }

        $coaOpening = round((float) TAccountTran::query()
            ->where('BC', $user->BC)
            ->where('AccCode', AccountingService::BANK)
            ->where('trance_type', 'like', FinancialService::OPENING_BALANCE_TYPE.'%')
            ->sum(DB::raw('dr_amount - cr_amount')), 2);
        if (abs($coaOpening) >= 0.01) {
            throw ValidationException::withMessages([
                'opening_balance' => 'Account 1002 Bank already has an opening balance of '.number_format($coaOpening, 2)
                    .' in the Chart of Accounts. Clear it there first; bank opening balances are posted per bank account.',
            ]);
        }

        $postings = $this->bankOpeningNumbers($bank, $user->BC, self::BANK_TYPE);
        $reversals = $this->bankOpeningNumbers($bank, $user->BC, self::BANK_TYPE.DocumentReversalService::TYPE_SUFFIX);
        $date = $bank->opening_date?->format('Y-m-d') ?? today()->format('Y-m-d');
        if (abs($posted) >= 0.01 && $postings !== []) {
            // Only the latest posting is still live; earlier ones were reversed by previous edits.
            $this->reversalService->reverseGl([end($postings)], count($reversals) + 1, $date, $user);
        }
        if (abs($target) < 0.01) {
            return;
        }

        $number = $postings === [] ? "BOB-{$bank->id}" : "BOB-{$bank->id}-E".count($postings);
        [$debit, $credit] = $target > 0
            ? [AccountingService::BANK, AccountingService::OPENING_BALANCE_EQUITY]
            : [AccountingService::OPENING_BALANCE_EQUITY, AccountingService::BANK];
        $this->accountingService->postBalanced(self::BANK_TYPE, $number, $date, $debit, $credit, abs($target), $user);
    }

    /** Net amount (Dr - Cr on 1002) currently in the ledger for this bank's opening. */
    public function postedBankOpening(BankDetail $bank, string $BC): float
    {
        return round((float) TAccountTran::query()
            ->where('BC', $BC)
            ->where('AccCode', AccountingService::BANK)
            ->where('trance_type', 'like', self::BANK_TYPE.'%')
            ->where(fn ($q) => $q->where('trance_no', "BOB-{$bank->id}")->orWhere('trance_no', 'like', "BOB-{$bank->id}-%"))
            ->sum(DB::raw('dr_amount - cr_amount')), 2);
    }

    /** Distinct document numbers of this bank's opening postings (or their reversals), oldest first. */
    private function bankOpeningNumbers(BankDetail $bank, string $BC, string $type): array
    {
        return TAccountTran::query()
            ->where('BC', $BC)
            ->where('trance_type', $type)
            ->where(fn ($q) => $q->where('trance_no', "BOB-{$bank->id}")->orWhere('trance_no', 'like', "BOB-{$bank->id}-%"))
            ->orderBy('id')
            ->pluck('trance_no')
            ->unique()
            ->values()
            ->all();
    }

    /** Bank accounts with their opening balance and whether it is in the ledger. */
    public function bankOpenings(User $user): array
    {
        return BankDetail::query()
            ->where('BC', $user->BC)
            ->orderBy('bank_name')
            ->orderBy('account_no')
            ->get()
            ->map(function (BankDetail $bank) use ($user) {
                $posted = $this->postedBankOpening($bank, $user->BC);

                return [
                    'id' => $bank->id,
                    'bank_name' => $bank->bank_name,
                    'account_no' => $bank->account_no,
                    'opening_balance' => round((float) $bank->opening_balance, 2),
                    'opening_date' => $bank->opening_date?->format('Y-m-d'),
                    'ledger_amount' => $posted,
                    'in_ledger' => abs($posted - (float) $bank->opening_balance) < 0.01,
                ];
            })
            ->all();
    }

    /**
     * Goods already seized in the old system and still held. They go into stock as a collected
     * seizure linked to the old agreement number, valued at the purchase value entered:
     * Dr 1201 Inventory / Cr 3001. Resale then works exactly like any other seized unit.
     */
    public function createOpeningSeizure(array $data, User $user): HpSeizure
    {
        return DB::transaction(function () use ($data, $user) {
            $store = Store::query()->whereKey($data['store_id'])->where('BC', $user->BC)->firstOrFail();
            $customer = ! empty($data['customer_code'])
                ? Customer::query()->where('Code', $data['customer_code'])->where('BC', $user->BC)->first()
                : null;
            $date = $data['seized_date'];
            $number = $this->nextDocumentNumber('OSZ', $user->BC, HpSeizure::class, 'seizure_no');
            $stockService = app(StockService::class);

            $seizure = HpSeizure::create([
                'seizure_no' => $number,
                'invoice_no' => $number,
                'agreement_no' => $data['agreement_no'],
                'customer_code' => $customer?->Code,
                'customer_name' => $customer?->name ?? ($data['customer_name'] ?? null),
                'order_date' => $date,
                'reason' => 'Seized in the old system (opening balance).',
                'status' => HpSeizure::STATUS_COLLECTED,
                'collected_date' => $date,
                'store_id' => $store->id,
                'outstanding_at_seizure' => round((float) ($data['outstanding_at_seizure'] ?? 0), 2),
                'collection_note' => $data['note'] ?? null,
                // Shown wherever the agreement's figures would be; there is no agreement here.
                'agreement_snapshot' => [
                    'is_opening' => true,
                    'agreement_no' => $data['agreement_no'],
                    'outstanding' => round((float) ($data['outstanding_at_seizure'] ?? 0), 2),
                ],
                'is_opening' => true,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $items = Item::query()
                ->where('BC', $user->BC)
                ->whereIn('item_code', collect($data['items'])->pluck('item_code'))
                ->get()
                ->keyBy('item_code');
            $purchaseTotal = 0.0;
            $resaleTotal = 0.0;

            foreach ($data['items'] as $index => $line) {
                $item = $items->get($line['item_code']);
                if (! $item) {
                    throw ValidationException::withMessages(["items.{$index}.item_code" => 'Item not found in this branch.']);
                }
                $qty = (int) $line['qty'];
                $purchaseValue = round((float) $line['purchase_value'], 2);
                $resalePrice = round((float) $line['resale_price'], 2);
                $serials = array_values(array_filter(array_map('trim', $line['serial_numbers'] ?? [])));
                $newBatch = $item->is_batch ? "SZ-{$number}-".($index + 1) : null;

                try {
                    $stockService->receiveStock(
                        $number,
                        'HP-SEIZE',
                        $item->item_code,
                        $newBatch,
                        $store->id,
                        $qty,
                        $purchaseValue,
                        $resalePrice,
                        $user->BC,
                        $user->username,
                        $item->is_serialized ? $serials : null
                    );
                } catch (\InvalidArgumentException|\RuntimeException $exception) {
                    throw ValidationException::withMessages(["items.{$index}" => "{$item->item_code}: {$exception->getMessage()}"]);
                }

                HpSeizureDetail::create([
                    'seizure_no' => $number,
                    'item_code' => $item->item_code,
                    'item_description' => $item->item_description,
                    'new_batch_no' => $newBatch,
                    'serial_numbers' => $item->is_serialized ? $serials : [],
                    'qty' => $qty,
                    'purchase_value' => $purchaseValue,
                    'resale_price' => $resalePrice,
                    'condition_note' => $line['condition_note'] ?? null,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);

                $purchaseTotal = round($purchaseTotal + $purchaseValue * $qty, 2);
                $resaleTotal = round($resaleTotal + $resalePrice * $qty, 2);
            }

            if ($date !== today()->toDateString()) {
                TItemMovement::query()->where('trans_no', $number)->update(['dDate' => $date]);
                TItemSerialMovement::query()->where('trans_no', $number)->update(['dDate' => $date]);
            }

            $seizure->update(['purchase_value_total' => $purchaseTotal, 'resale_value_total' => $resaleTotal]);
            $this->accountingService->postBalanced(
                self::SEIZED_TYPE,
                $number,
                $date,
                AccountingService::INVENTORY,
                AccountingService::OPENING_BALANCE_EQUITY,
                $purchaseTotal,
                $user
            );

            return $seizure->load(['details', 'store:id,name']);
        });
    }

    /** Remove an opening seizure entered by mistake: only while none of its units were sold. */
    public function voidOpeningSeizure(int $id, User $user): void
    {
        DB::transaction(function () use ($id, $user) {
            $seizure = HpSeizure::query()
                ->whereKey($id)
                ->where('BC', $user->BC)
                ->where('is_opening', true)
                ->with('details')
                ->lockForUpdate()
                ->firstOrFail();

            if ($seizure->details->contains(fn (HpSeizureDetail $detail) => (int) $detail->sold_qty !== 0)) {
                throw ValidationException::withMessages([
                    'opening' => 'Some of these seized goods were already sold. Reverse the sale first.',
                ]);
            }

            $stockService = app(StockService::class);
            try {
                foreach ($seizure->details as $detail) {
                    $stockService->dispatchStock(
                        "{$seizure->seizure_no}-VOID",
                        'HP-SEIZE-VOID',
                        $detail->item_code,
                        $detail->new_batch_no,
                        (int) $seizure->store_id,
                        (int) $detail->qty,
                        $user->BC,
                        $user->username,
                        $detail->serial_numbers ?: null
                    );
                }
            } catch (\InvalidArgumentException|\RuntimeException $exception) {
                throw ValidationException::withMessages(['opening' => "The goods are no longer all in stock: {$exception->getMessage()}"]);
            }

            $this->reversalService->reverseGl([$seizure->seizure_no], 1, today()->format('Y-m-d'), $user);
            $seizure->details()->delete();
            $seizure->delete();
        });
    }

    /**
     * Totals per opening type plus the 3001 balance, for the Overview & Checklist page.
     */
    public function summary(User $user): array
    {
        $customers = TInvoiceSum::query()->where('BC', $user->BC)->where('is_opening', true);
        $suppliers = TPurchasesSum::query()->where('BC', $user->BC)->where('is_opening', true);
        $equity = TAccountTran::query()
            ->where('BC', $user->BC)
            ->where('AccCode', AccountingService::OPENING_BALANCE_EQUITY)
            ->selectRaw('COALESCE(SUM(cr_amount), 0) - COALESCE(SUM(dr_amount), 0) as balance')
            ->value('balance');
        $ledger = TAccountTran::query()
            ->where('BC', $user->BC)
            ->selectRaw('COALESCE(SUM(dr_amount), 0) as dr, COALESCE(SUM(cr_amount), 0) as cr')
            ->first();

        return [
            'customers' => [
                'count' => (clone $customers)->count(),
                'amount' => round((float) (clone $customers)->sum('Net_Amount'), 2),
                'outstanding' => round((float) (clone $customers)->selectRaw('COALESCE(SUM(Net_Amount - COALESCE(returned_amount, 0) - COALESCE(paid_amount, 0)), 0) as total')->value('total'), 2),
            ],
            'suppliers' => [
                'count' => (clone $suppliers)->count(),
                'amount' => round((float) (clone $suppliers)->sum('Net_Amount'), 2),
                'outstanding' => round((float) (clone $suppliers)->selectRaw('COALESCE(SUM(Net_Amount - COALESCE(returned_amount, 0) - COALESCE(paid_amount, 0)), 0) as total')->value('total'), 2),
            ],
            'cheques' => [
                'count' => TCusCheque::query()->where('BC', $user->BC)->where('trans_type', self::CHEQUE_TYPE)->count(),
                'amount' => round((float) TCusCheque::query()->where('BC', $user->BC)->where('trans_type', self::CHEQUE_TYPE)->sum('amount'), 2),
                'pending' => round((float) TCusCheque::query()->where('BC', $user->BC)->where('trans_type', self::CHEQUE_TYPE)->where('status', 'pending')->sum('amount'), 2),
            ],
            'advances' => [
                'count' => TAdvancCusPayment::query()->where('BC', $user->BC)->where('is_opening', true)->count(),
                'amount' => round((float) TAdvancCusPayment::query()->where('BC', $user->BC)->where('is_opening', true)->sum('amount'), 2),
                'remaining' => round((float) TAdvancCusPayment::query()->where('BC', $user->BC)->where('is_opening', true)->sum('remaining_amount'), 2),
            ],
            'seized' => [
                'count' => HpSeizure::query()->where('BC', $user->BC)->where('is_opening', true)->count(),
                'value' => round((float) HpSeizure::query()->where('BC', $user->BC)->where('is_opening', true)->sum('purchase_value_total'), 2),
            ],
            'banks' => [
                'count' => BankDetail::query()->where('BC', $user->BC)->count(),
                'opening' => round((float) BankDetail::query()->where('BC', $user->BC)->sum('opening_balance'), 2),
            ],
            'stock' => [
                'count' => TItemMovement::query()->where('BC', $user->BC)->where('trans_code', 'OPS')->distinct()->count('trans_no'),
                'value' => round((float) TAccountTran::query()->where('BC', $user->BC)->where('AccCode', AccountingService::INVENTORY)->where('trance_type', InventoryLedgerService::OPENING_STOCK)->sum(DB::raw('dr_amount - cr_amount')), 2),
            ],
            'hp' => [
                'count' => THirePurchaseSum::query()->where('BC', $user->BC)->where('is_opening', true)->count(),
                'outstanding' => round((float) THirePurchaseSum::query()->where('BC', $user->BC)->where('is_opening', true)->where('status', 'active')->sum('outstanding_amount'), 2),
            ],
            'opening_balance_equity' => round((float) $equity, 2),
            'trial_balance' => [
                'debit' => round((float) ($ledger->dr ?? 0), 2),
                'credit' => round((float) ($ledger->cr ?? 0), 2),
                'difference' => round((float) ($ledger->dr ?? 0) - (float) ($ledger->cr ?? 0), 2),
            ],
        ];
    }

    private function nextNumber(string $prefix, string $BC, string $modelClass): string
    {
        return $this->nextDocumentNumber($prefix, $BC, $modelClass, 'Invoice_no');
    }

    /** {PREFIX}-{BC}-{Ymd}-{NNNN}, the same standard format the sales and purchase modules use. */
    public function nextDocumentNumber(string $prefix, string $BC, string $modelClass, string $column): string
    {
        $base = "{$prefix}-{$BC}-".now()->format('Ymd').'-';
        $sequence = $modelClass::query()->where($column, 'like', $base.'%')->count() + 1;

        do {
            $number = $base.str_pad((string) $sequence, 4, '0', STR_PAD_LEFT);
            $sequence++;
        } while ($modelClass::query()->where($column, $number)->exists());

        return $number;
    }
}
