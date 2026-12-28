<?php

namespace App\Services;

use App\Models\MChartofAccount;
use App\Models\MMainAccountType;
use App\Models\MMainCategory;
use App\Models\TAccountTran;
use App\Models\User;
use Illuminate\Validation\ValidationException;

class AccountingService
{
    public const BANK = '1002';
    public const CASH = '1001';
    public const ACCOUNTS_RECEIVABLE = '1101';
    public const CHEQUES_IN_HAND = '1102';
    public const ACCOUNTS_PAYABLE = '2001';
    public const CHEQUES_PAYABLE = '2002';
    public const CUSTOMER_ADVANCES = '2101';
    public const OPENING_BALANCE_EQUITY = '3001';
    public const INVENTORY = '1201';
    // Stock sent to another branch and not yet received there (see BranchTransferService).
    public const STOCK_IN_TRANSIT = '1205';
    // What branches owe each other for stock sent between them; nets to zero across all branches.
    public const INTER_BRANCH = '1206';
    public const HP_RECEIVABLE = '1301';
    public const SERVICE_INCOME = '4001';
    public const SALES_INCOME = '4002';
    public const HP_INTEREST_INCOME = '4003';
    public const DOCUMENT_CHARGE_INCOME = '4004';
    public const TRANSPORT_INCOME = '4005';
    public const PENALTY_INCOME = '4006';
    public const SERVICE_EXPENSE = '5001';
    public const GENERAL_EXPENSE = '5002';
    public const BANK_CHARGES = '5003';
    public const SALES_DISCOUNT = '5004';
    public const COST_OF_SALES = '5005';
    public const STOCK_ADJUSTMENT = '5006';
    public const WARRANTY_EXPENSE = '5007';

    public function postBalanced(
        string $type,
        string $number,
        string $date,
        string $debitCode,
        string $creditCode,
        float $amount,
        User $user
    ): void {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            return;
        }

        $this->ensureSystemAccounts($user);

        if (TAccountTran::query()
            ->where('trance_type', $type)
            ->where('trance_no', $number)
            ->where('BC', $user->BC)
            ->exists()) {
            return;
        }

        // Resolve (and enforce) the cashier session before writing either line.
        $debitSession = CashierSessionService::sessionIdForLedgerLine($user, $debitCode);
        $creditSession = CashierSessionService::sessionIdForLedgerLine($user, $creditCode);

        TAccountTran::create([
            'trance_type' => $type,
            'Ddate' => $date,
            'dr_amount' => $amount,
            'cr_amount' => 0,
            'AccCode' => $debitCode,
            'trance_no' => $number,
            'no' => $number,
            'BC' => $user->BC,
            'UID' => $user->username,
            'cashier_session_id' => $debitSession,
        ]);

        TAccountTran::create([
            'trance_type' => $type,
            'Ddate' => $date,
            'dr_amount' => 0,
            'cr_amount' => $amount,
            'AccCode' => $creditCode,
            'trance_no' => $number,
            'no' => $number,
            'BC' => $user->BC,
            'UID' => $user->username,
            'cashier_session_id' => $creditSession,
        ]);
    }

    public function postJournal(
        string $type,
        string $number,
        string $date,
        array $lines,
        User $user
    ): void {
        $this->ensureSystemAccounts($user);

        if (TAccountTran::query()
            ->where('trance_type', $type)
            ->where('trance_no', $number)
            ->where('BC', $user->BC)
            ->exists()) {
            return;
        }

        $debits = round(collect($lines)->sum(fn (array $line) => (float) ($line['debit'] ?? 0)), 2);
        $credits = round(collect($lines)->sum(fn (array $line) => (float) ($line['credit'] ?? 0)), 2);

        if ($debits <= 0 || abs($debits - $credits) > 0.009) {
            throw ValidationException::withMessages([
                'lines' => "Journal {$number} is not balanced: debits {$debits} and credits {$credits} must be equal and above zero.",
            ]);
        }

        $codes = collect($lines)->pluck('account')->filter()->unique()->values();
        $missing = $codes->diff(MChartofAccount::query()->whereIn('code', $codes)->pluck('code'));
        if ($missing->isNotEmpty()) {
            throw ValidationException::withMessages([
                'lines' => 'Unknown ledger account(s): '.$missing->implode(', ').'.',
            ]);
        }

        // Resolve (and enforce) the cashier session before writing any line.
        $sessions = [];
        foreach ($codes as $code) {
            $sessions[(string) $code] = CashierSessionService::sessionIdForLedgerLine($user, (string) $code);
        }

        foreach ($lines as $line) {
            $debit = round((float) ($line['debit'] ?? 0), 2);
            $credit = round((float) ($line['credit'] ?? 0), 2);
            if ($debit <= 0 && $credit <= 0) {
                continue;
            }

            TAccountTran::create([
                'trance_type' => $type,
                'Ddate' => $date,
                'dr_amount' => $debit,
                'cr_amount' => $credit,
                'AccCode' => $line['account'],
                'trance_no' => $number,
                'no' => $line['reference'] ?? $number,
                'BC' => $user->BC,
                'UID' => $user->username,
                'cashier_session_id' => $sessions[(string) $line['account']] ?? null,
            ]);
        }
    }

    /**
     * Control accounts backed by a sub-ledger (customer, supplier, cheque or per-bank books).
     * A manual journal on these would make the sub-ledger disagree with the GL, so each maps
     * to the module that must be used instead.
     */
    public const CONTROL_ACCOUNTS = [
        self::ACCOUNTS_RECEIVABLE => 'Sales / customer receipts',
        self::HP_RECEIVABLE => 'Hire Purchase',
        self::ACCOUNTS_PAYABLE => 'Purchases / supplier payments',
        self::CUSTOMER_ADVANCES => 'Customer advances',
        self::CHEQUES_IN_HAND => 'Cheques',
        self::CHEQUES_PAYABLE => 'Cheques',
        self::BANK => 'Banking (bank entries)',
        self::INVENTORY => 'Purchases, sales and stock adjustments',
        self::STOCK_IN_TRANSIT => 'Branch transfers',
        self::INTER_BRANCH => 'Branch transfers',
    ];

    /** Codes created by ensureSystemAccounts(); keep in sync with the list below. */
    public const SYSTEM_ACCOUNT_CODES = [
        self::CASH, self::BANK, self::ACCOUNTS_RECEIVABLE, self::CHEQUES_IN_HAND,
        self::INVENTORY, self::HP_RECEIVABLE, self::ACCOUNTS_PAYABLE, self::CHEQUES_PAYABLE,
        self::CUSTOMER_ADVANCES, self::OPENING_BALANCE_EQUITY, self::SERVICE_INCOME,
        self::SALES_INCOME, self::HP_INTEREST_INCOME, self::DOCUMENT_CHARGE_INCOME,
        self::TRANSPORT_INCOME, self::PENALTY_INCOME, self::SERVICE_EXPENSE,
        self::GENERAL_EXPENSE, self::BANK_CHARGES, self::SALES_DISCOUNT,
        self::COST_OF_SALES, self::STOCK_ADJUSTMENT, self::WARRANTY_EXPENSE,
        self::STOCK_IN_TRANSIT, self::INTER_BRANCH,
    ];

    public function ensureSystemAccounts(User $user): void
    {
        // Fast path: one query instead of ~37 firstOrCreate lookups on every posting.
        $codes = array_values(array_unique(self::SYSTEM_ACCOUNT_CODES));
        if (MChartofAccount::query()->whereIn('code', $codes)->distinct()->count('code') === count($codes)) {
            return;
        }

        $assets =MMainCategory::firstOrCreate(['name' => 'Assets']);
        $liabilities = MMainCategory::firstOrCreate(['name' => 'Liabilities']);
        $equity = MMainCategory::firstOrCreate(['name' => 'Equity']);

        $cashType = MMainAccountType::firstOrCreate([
            'category_id' => $assets->id,
            'name' => 'Cash & Bank',
        ]);
        $receivableType = MMainAccountType::firstOrCreate([
            'category_id' => $assets->id,
            'name' => 'Accounts Receivable',
        ]);
        $payableType = MMainAccountType::firstOrCreate([
            'category_id' => $liabilities->id,
            'name' => 'Accounts Payable',
        ]);
        $openingBalanceType = MMainAccountType::firstOrCreate([
            'category_id' => $equity->id,
            'name' => 'Opening Balances',
        ]);
        $income = MMainCategory::firstOrCreate(['name' => 'Income']);
        $expenses = MMainCategory::firstOrCreate(['name' => 'Expenses']);
        $serviceIncomeType = MMainAccountType::firstOrCreate([
            'category_id' => $income->id,
            'name' => 'Service Income',
        ]);
        $serviceExpenseType = MMainAccountType::firstOrCreate([
            'category_id' => $expenses->id,
            'name' => 'Service Expenses',
        ]);
        $inventoryType = MMainAccountType::firstOrCreate([
            'category_id' => $assets->id,
            'name' => 'Inventory',
        ]);
        $hpReceivableType = MMainAccountType::firstOrCreate([
            'category_id' => $assets->id,
            'name' => 'HP Receivables',
        ]);
        $salesIncomeType = MMainAccountType::firstOrCreate([
            'category_id' => $income->id,
            'name' => 'Sales Income',
        ]);
        $hpIncomeType = MMainAccountType::firstOrCreate([
            'category_id' => $income->id,
            'name' => 'Hire Purchase Income',
        ]);
        $generalExpenseType = MMainAccountType::firstOrCreate([
            'category_id' => $expenses->id,
            'name' => 'Operating Expenses',
        ]);
        $costOfSalesType = MMainAccountType::firstOrCreate([
            'category_id' => $expenses->id,
            'name' => 'Cost of Sales',
        ]);

        foreach ([
            [self::CASH, 'Cash in Hand', $cashType->id],
            [self::BANK, 'Bank Account', $cashType->id],
            [self::ACCOUNTS_RECEIVABLE, 'Accounts Receivable', $receivableType->id],
            [self::CHEQUES_IN_HAND, 'Cheques In Hand', $receivableType->id],
            [self::INVENTORY, 'Inventory - Stock', $inventoryType->id],
            [self::STOCK_IN_TRANSIT, 'Stock in Transit (Branch Transfers)', $inventoryType->id],
            [self::INTER_BRANCH, 'Inter-branch Account', $receivableType->id],
            [self::HP_RECEIVABLE, 'HP Receivables', $hpReceivableType->id],
            [self::ACCOUNTS_PAYABLE, 'Accounts Payable', $payableType->id],
            [self::CHEQUES_PAYABLE, 'Cheques Payable', $payableType->id],
            [self::CUSTOMER_ADVANCES, 'Customer Advances', $payableType->id],
            [self::OPENING_BALANCE_EQUITY, 'Opening Balance Equity', $openingBalanceType->id],
            [self::SERVICE_INCOME, 'Service Income', $serviceIncomeType->id],
            [self::SALES_INCOME, 'Sales Income', $salesIncomeType->id],
            [self::HP_INTEREST_INCOME, 'HP Interest Income', $hpIncomeType->id],
            [self::DOCUMENT_CHARGE_INCOME, 'Document Charge Income', $hpIncomeType->id],
            [self::TRANSPORT_INCOME, 'Transport Income', $hpIncomeType->id],
            [self::PENALTY_INCOME, 'Penalty Income', $hpIncomeType->id],
            [self::SERVICE_EXPENSE, 'Service Repair Expense', $serviceExpenseType->id],
            [self::GENERAL_EXPENSE, 'General Expense', $generalExpenseType->id],
            [self::BANK_CHARGES, 'Bank Charges', $generalExpenseType->id],
            [self::SALES_DISCOUNT, 'Sales Discounts & Returns', $generalExpenseType->id],
            [self::COST_OF_SALES, 'Cost of Sales', $costOfSalesType->id],
            [self::STOCK_ADJUSTMENT, 'Stock Adjustments', $costOfSalesType->id],
            [self::WARRANTY_EXPENSE, 'Warranty Replacements', $costOfSalesType->id],
        ] as [$code, $description, $typeId]) {
            MChartofAccount::firstOrCreate(
                ['code' => $code],
                [
                    'description' => $description,
                    'type_id' => $typeId,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]
            );
        }
    }
}
