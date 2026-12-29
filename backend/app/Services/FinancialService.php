<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\BankReconciliation;
use App\Models\BankReconciliationItem;
use App\Models\MChartofAccount;
use App\Models\MMainAccountType;
use App\Models\MMainCategory;
use App\Models\TAccountTran;
use App\Models\TBankEntry;
use App\Models\TExpense;
use App\Models\TJournalEntryLine;
use App\Models\TPaymentVoucher;
use App\Models\User;
use App\Support\DayEnd;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class FinancialService
{
    public function __construct(private readonly AccountingService $accountingService)
    {
    }

    public const OPENING_BALANCE_TYPE = 'OPENING_BALANCE';

    public function createAccount(array $data, User $user): MChartofAccount
    {
        return DB::transaction(function () use ($data, $user) {
            $opening = round((float) ($data['opening_balance'] ?? 0), 2);
            if ($opening != 0 && $data['code'] === AccountingService::OPENING_BALANCE_EQUITY) {
                throw ValidationException::withMessages([
                    'opening_balance' => 'Opening Balance Equity is the contra account for opening balances and cannot have one itself.',
                ]);
            }

            $account = MChartofAccount::create([
                'code' => $data['code'],
                'description' => $data['description'],
                'type_id' => $data['type_id'],
                'is_active' => $data['is_active'] ?? true,
                'opening_balance' => $opening,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $this->postOpeningBalance($account, $opening, now()->format('Y-m-d'), $user);

            return $account->load('type.category');
        });
    }

    /**
     * Edit an account. Rules that keep history intact:
     *  - the opening balance is posted to the ledger (OB-{code}) against Opening Balance Equity, so a
     *    change reverses the old posting and re-posts; it is locked once other transactions exist;
     *  - the type can't move to another category (e.g. Asset to Income) once the account has postings;
     *  - an account can't be deactivated while it still carries a balance.
     */
    public function updateAccount(MChartofAccount $account, array $data, User $user): MChartofAccount
    {
        return DB::transaction(function () use ($account, $data, $user) {
            $account = MChartofAccount::query()->whereKey($account->id)->lockForUpdate()->firstOrFail();
            $hasTransactions = $account->transactions()->exists();

            $newType = MMainAccountType::query()->findOrFail($data['type_id']);
            if ($hasTransactions && (int) $newType->id !== (int) $account->type_id) {
                $oldCategory = MMainAccountType::query()->whereKey($account->type_id)->value('category_id');
                if ((int) $oldCategory !== (int) $newType->category_id) {
                    throw ValidationException::withMessages([
                        'type_id' => 'This account has ledger postings, so it cannot move to a different category (for example Asset to Income). Create a new account and transfer the balance with a journal entry.',
                    ]);
                }
            }

            $isActive = (bool) ($data['is_active'] ?? true);
            if (! $isActive && $account->is_active) {
                $balance = $this->ledgerBalance($account->code, $user->BC);
                if (abs($balance) > 0.009) {
                    throw ValidationException::withMessages([
                        'is_active' => 'This account still has a balance of '.number_format($balance, 2).'. Transfer it to another account with a journal entry before deactivating.',
                    ]);
                }
            }

            // Accounts are shared by every branch, but each branch has its own opening balance:
            // what its ledger already holds under OB postings. A change posts only the difference.
            $current = $this->branchOpeningBalance($account->code, $user->BC);
            $opening = round((float) ($data['opening_balance'] ?? $current), 2);
            if (abs($opening - $current) > 0.009) {
                $this->assertOpeningBalanceEditable($account, $user->BC);
                $account->opening_balance_edits = (int) $account->opening_balance_edits + 1;
                $this->postOpeningBalance($account, $opening - $current, now()->format('Y-m-d'), $user);
            }

            $account->fill([
                'description' => $data['description'],
                'type_id' => $newType->id,
                'is_active' => $isActive,
                'UID' => $user->username,
            ])->save();

            return $account->load('type.category');
        });
    }

    public function deleteAccount(MChartofAccount $account): void
    {
        if (in_array($account->code, $this->systemAccountCodes(), true)) {
            throw ValidationException::withMessages(['account' => 'System accounts cannot be deleted.']);
        }
        // Account codes are shared by every branch, so any branch's posting (or journal line) blocks deletion.
        if ($account->transactions()->exists()
            || TJournalEntryLine::query()->where('account_code', $account->code)->exists()) {
            throw ValidationException::withMessages([
                'account' => 'Accounts with ledger transactions or journal lines cannot be deleted. Deactivate the account instead.',
            ]);
        }
        $account->delete();
    }

    /** Why the opening balance can't be changed any more (null when it can). */
    public function openingBalanceLockReason(MChartofAccount $account, ?string $branch = null): ?string
    {
        return $this->openingBalanceLockReasons([$account->code], $branch)[$account->code] ?? null;
    }

    /**
     * Opening balance of an account in one branch (Dr - Cr of its OB postings there).
     */
    public function branchOpeningBalance(string $code, string $branch): float
    {
        return $this->branchOpeningBalances([$code], $branch)[$code] ?? 0.0;
    }

    /**
     * @param  array<int, string>  $codes
     * @return array<string, float> keyed by account code
     */
    public function branchOpeningBalances(array $codes, string $branch): array
    {
        return TAccountTran::query()
            ->where('BC', $branch)
            ->whereIn('AccCode', $codes)
            ->whereIn('trance_type', [self::OPENING_BALANCE_TYPE, self::OPENING_BALANCE_TYPE.DocumentReversalService::TYPE_SUFFIX])
            ->groupBy('AccCode')
            ->selectRaw('AccCode, SUM(dr_amount - cr_amount) as balance')
            ->pluck('balance', 'AccCode')
            ->map(fn ($balance) => round((float) $balance, 2))
            ->all();
    }

    /**
     * Opening-balance lock reasons for many accounts in one query, keyed by code (unlocked codes omitted).
     *
     * @param  array<int, string>  $codes
     * @return array<string, string>
     */
    public function openingBalanceLockReasons(array $codes, ?string $branch = null): array
    {
        $reasons = [];
        if (in_array(AccountingService::OPENING_BALANCE_EQUITY, $codes, true)) {
            $reasons[AccountingService::OPENING_BALANCE_EQUITY] = 'Opening Balance Equity is the contra account for opening balances.';
        }

        $others = array_values(array_diff(array_unique($codes), [AccountingService::OPENING_BALANCE_EQUITY]));
        foreach (array_chunk($others, 500) as $chunk) {
            TAccountTran::query()
                ->whereIn('AccCode', $chunk)
                // Per branch: another branch's trading does not lock this branch's opening balance.
                ->when($branch, fn ($query) => $query->where('BC', $branch))
                ->whereNotIn('trance_type', [self::OPENING_BALANCE_TYPE, self::OPENING_BALANCE_TYPE.DocumentReversalService::TYPE_SUFFIX])
                ->distinct()
                ->pluck('AccCode')
                ->each(function ($code) use (&$reasons) {
                    $reasons[(string) $code] = 'The account already has transactions. Correct the opening balance with a journal entry instead.';
                });
        }

        return $reasons;
    }

    /** Ledger balance (Dr - Cr) of one account in a branch. */
    public function ledgerBalance(string $code, string $branch): float
    {
        return round((float) TAccountTran::query()
            ->where('BC', $branch)
            ->where('AccCode', $code)
            ->sum(DB::raw('dr_amount - cr_amount')), 2);
    }

    private function assertOpeningBalanceEditable(MChartofAccount $account, string $branch): void
    {
        if ($reason = $this->openingBalanceLockReason($account, $branch)) {
            throw ValidationException::withMessages(['opening_balance' => $reason]);
        }
    }

    private function openingBalanceNumber(string $code, int $edits): string
    {
        return $edits > 0 ? "OB-{$code}-E{$edits}" : "OB-{$code}";
    }

    /** Positive = Dr account / Cr Opening Balance Equity; negative = the other way round. */
    private function postOpeningBalance(MChartofAccount $account, float $amount, string $date, User $user): void
    {
        $amount = round($amount, 2);
        if (abs($amount) < 0.01) {
            return;
        }
        $number = $this->openingBalanceNumber($account->code, (int) $account->opening_balance_edits);
        [$debit, $credit] = $amount > 0
            ? [$account->code, AccountingService::OPENING_BALANCE_EQUITY]
            : [AccountingService::OPENING_BALANCE_EQUITY, $account->code];

        $this->accountingService->postBalanced(self::OPENING_BALANCE_TYPE, $number, $date, $debit, $credit, abs($amount), $user);
    }

    public function createVoucher(array $data, User $user): TPaymentVoucher
    {
        $debit = $this->findAccount($data['debit_account_code'], $user, true);
        $creditCode = $this->paymentAccount($data['payment_method']);
        $this->findAccount($creditCode, $user, true);
        $this->validateBankMethod($data['payment_method'], $data['bank_detail_id'] ?? null, $user);

        return TPaymentVoucher::create([
            'invoice_no' => $this->nextNumber('PV', $user->BC, TPaymentVoucher::class, 'invoice_no'),
            'date' => $data['date'],
            'cramount' => $data['amount'],
            'crcode' => $creditCode,
            'dramount' => $data['amount'],
            'drcode' => $debit->code,
            'description' => $data['description'] ?? null,
            'amount' => $data['amount'],
            'status' => 'draft',
            'payment_method' => $data['payment_method'],
            'bank_detail_id' => $data['bank_detail_id'] ?? null,
            'BC' => $user->BC,
            'UID' => $user->username,
        ])->load(['debitAccount.type.category', 'creditAccount.type.category', 'bankAccount']);
    }

    public function postVoucher(TPaymentVoucher $voucher, User $user): TPaymentVoucher
    {
        return DB::transaction(function () use ($voucher, $user) {
            $voucher = TPaymentVoucher::query()
                ->whereKey($voucher->id)
                ->where('BC', $user->BC)
                ->lockForUpdate()
                ->firstOrFail();
            if ($voucher->status !== 'draft') {
                throw ValidationException::withMessages(['voucher' => 'Only draft vouchers can be posted.']);
            }
            $this->accountingService->postBalanced(
                'PAYMENT_VOUCHER',
                $voucher->invoice_no,
                $voucher->date->format('Y-m-d'),
                $voucher->drcode,
                $voucher->crcode,
                (float) $voucher->amount,
                $user
            );
            $voucher->update([
                'status' => 'posted',
                'approved_by' => $user->id,
                'approved_at' => now(),
                'UID' => $user->username,
            ]);
            return $voucher->fresh()->load(['debitAccount.type.category', 'creditAccount.type.category', 'bankAccount']);
        });
    }

    /**
     * Edit a voucher. A draft is changed in place. A posted voucher has its current GL posting
     * reversed and the new figures posted under "{no}-E{n}"; nothing is removed from the books.
     */
    public function updateVoucher(TPaymentVoucher $voucher, array $data, ?string $reason, User $user): TPaymentVoucher
    {
        return DB::transaction(function () use ($voucher, $data, $reason, $user) {
            $voucher = $this->lockVoucher($voucher->id, $user);
            $this->assertVoucherChangeable($voucher);

            $debit = $this->findAccount($data['debit_account_code'], $user, true);
            $creditCode = $this->paymentAccount($data['payment_method']);
            $this->findAccount($creditCode, $user, true);
            $this->validateBankMethod($data['payment_method'], $data['bank_detail_id'] ?? null, $user);

            $values = [
                'date' => $data['date'],
                'cramount' => $data['amount'],
                'crcode' => $creditCode,
                'dramount' => $data['amount'],
                'drcode' => $debit->code,
                'description' => $data['description'] ?? null,
                'amount' => $data['amount'],
                'payment_method' => $data['payment_method'],
                'bank_detail_id' => $data['payment_method'] === 'bank' ? ($data['bank_detail_id'] ?? null) : null,
                'UID' => $user->username,
            ];

            if ($voucher->status === 'draft') {
                $voucher->update($values);

                return $voucher->fresh()->load(['debitAccount.type.category', 'creditAccount.type.category', 'bankAccount']);
            }

            if (! $reason || trim($reason) === '') {
                throw ValidationException::withMessages(['reason' => 'Give a reason for editing a posted voucher.']);
            }
            $override = (bool) ($data['override_day_end'] ?? false);
            DayEnd::assertOpenOrOverride($voucher->date->format('Y-m-d'), $user, $override);
            DayEnd::assertOpenOrOverride($data['date'], $user, $override);

            $edit = (int) $voucher->edit_count + 1;
            $this->documentReversalService()->reverseGl(
                [$voucher->activeGlNumber()],
                $edit,
                $voucher->date->format('Y-m-d'),
                $user
            );

            $voucher->update($values + ['edit_count' => $edit]);
            $this->accountingService->postBalanced(
                'PAYMENT_VOUCHER',
                "{$voucher->invoice_no}-E{$edit}",
                $data['date'],
                $debit->code,
                $creditCode,
                (float) $data['amount'],
                $user
            );

            return $voucher->fresh()->load(['debitAccount.type.category', 'creditAccount.type.category', 'bankAccount']);
        });
    }

    /**
     * Delete a voucher. Drafts (and cancelled drafts) never reached the ledger, so the row is
     * removed. A posted voucher has its GL posting reversed and is kept as "void".
     *
     * @return string 'deleted' or 'voided'
     */
    public function deleteVoucher(TPaymentVoucher $voucher, ?string $reason, bool $override, User $user): string
    {
        return DB::transaction(function () use ($voucher, $reason, $override, $user) {
            $voucher = $this->lockVoucher($voucher->id, $user);

            if (in_array($voucher->status, ['draft', 'cancelled'], true)) {
                $voucher->delete();

                return 'deleted';
            }

            $this->assertVoucherChangeable($voucher);
            if (! $reason || trim($reason) === '') {
                throw ValidationException::withMessages(['reason' => 'Give a reason for deleting a posted voucher.']);
            }
            DayEnd::assertOpenOrOverride($voucher->date->format('Y-m-d'), $user, $override);

            $this->documentReversalService()->reverseGl(
                [$voucher->activeGlNumber()],
                (int) $voucher->edit_count + 1,
                $voucher->date->format('Y-m-d'),
                $user
            );
            $voucher->update([
                'status' => 'void',
                'void_reason' => $reason,
                'voided_by' => $user->username,
                'voided_at' => now(),
                'UID' => $user->username,
            ]);

            return 'voided';
        });
    }

    /** Why this voucher cannot be edited or deleted (empty when it can). */
    public function voucherBlockers(TPaymentVoucher $voucher): array
    {
        $blockers = [];
        if ($voucher->status === 'void') {
            $blockers[] = 'This voucher has already been deleted (void).';
        }
        if ($voucher->status === 'cancelled') {
            $blockers[] = 'Cancelled vouchers cannot be edited. Delete it and create a new one.';
        }
        if ($voucher->status === 'posted' && $voucher->payment_method === 'bank') {
            $reconciled = BankReconciliationItem::query()
                ->where('BC', $voucher->BC)
                ->where('source_type', 'voucher')
                ->where('source_ref', $voucher->invoice_no)
                ->whereIn('reconciliation_id', BankReconciliation::query()
                    ->where('BC', $voucher->BC)
                    ->where('status', 'finalized')
                    ->select('id'))
                ->exists();
            if ($reconciled) {
                $blockers[] = 'This voucher is part of a finalized bank reconciliation.';
            }
        }

        return $blockers;
    }

    private function assertVoucherChangeable(TPaymentVoucher $voucher): void
    {
        $blockers = $this->voucherBlockers($voucher);
        if ($blockers !== []) {
            throw ValidationException::withMessages(['voucher' => $blockers]);
        }
    }

    private function lockVoucher(int $id, User $user): TPaymentVoucher
    {
        return TPaymentVoucher::query()
            ->whereKey($id)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->firstOrFail();
    }

    private function documentReversalService(): DocumentReversalService
    {
        return app(DocumentReversalService::class);
    }

    public function cancelVoucher(TPaymentVoucher $voucher, string $reason, User $user): TPaymentVoucher
    {
        if ($voucher->status !== 'draft') {
            throw ValidationException::withMessages([
                'voucher' => 'Posted vouchers cannot be cancelled. Use a reversing voucher.',
            ]);
        }
        $voucher->update([
            'status' => 'cancelled',
            'cancellation_reason' => $reason,
            'UID' => $user->username,
        ]);
        return $voucher->fresh()->load(['debitAccount', 'creditAccount', 'bankAccount']);
    }

    public function createExpense(array $data, User $user): TExpense
    {
        return DB::transaction(function () use ($data, $user) {
            $account = $this->findAccount($data['expense_account_code'], $user, true);
            $creditCode = $this->paymentAccount($data['payment_method']);
            $this->validateBankMethod($data['payment_method'], $data['bank_detail_id'] ?? null, $user);
            $expenseNo = $this->nextNumber('EXP', $user->BC, TExpense::class, 'Expense_no');

            $expense = TExpense::create([
                'Expense_no' => $expenseNo,
                'Expense_date' => $data['expense_date'],
                'ExpenseType' => $account->description,
                'expense_account_code' => $account->code,
                'Expense_note' => $data['note'] ?? null,
                'Expense_Amount' => $data['amount'],
                'payment_method' => $data['payment_method'],
                'bank_detail_id' => $data['bank_detail_id'] ?? null,
                'status' => 'posted',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            $this->accountingService->postBalanced(
                'EXPENSE',
                $expenseNo,
                $data['expense_date'],
                $account->code,
                $creditCode,
                (float) $data['amount'],
                $user
            );

            return $expense->load(['account.type.category', 'bankAccount']);
        });
    }

    /**
     * Edit an expense. Expenses are posted on save, so the current GL posting is reversed and
     * the new figures are posted under "{no}-E{n}"; nothing is removed from the books.
     */
    public function updateExpense(TExpense $expense, array $data, ?string $reason, User $user): TExpense
    {
        return DB::transaction(function () use ($expense, $data, $reason, $user) {
            $expense = $this->lockExpense($expense->id, $user);
            $this->assertExpenseChangeable($expense);
            if (! $reason || trim($reason) === '') {
                throw ValidationException::withMessages(['reason' => 'Give a reason for editing an expense.']);
            }

            $account = $this->findAccount($data['expense_account_code'], $user, true);
            $creditCode = $this->paymentAccount($data['payment_method']);
            $this->findAccount($creditCode, $user, true);
            $this->validateBankMethod($data['payment_method'], $data['bank_detail_id'] ?? null, $user);

            $override = (bool) ($data['override_day_end'] ?? false);
            DayEnd::assertOpenOrOverride($expense->Expense_date->format('Y-m-d'), $user, $override);
            DayEnd::assertOpenOrOverride($data['expense_date'], $user, $override);

            $edit = (int) $expense->edit_count + 1;
            $this->documentReversalService()->reverseGl(
                [$expense->activeGlNumber()],
                $edit,
                $expense->Expense_date->format('Y-m-d'),
                $user
            );

            $expense->update([
                'Expense_date' => $data['expense_date'],
                'ExpenseType' => $account->description,
                'expense_account_code' => $account->code,
                'Expense_note' => $data['note'] ?? null,
                'Expense_Amount' => $data['amount'],
                'payment_method' => $data['payment_method'],
                'bank_detail_id' => $data['payment_method'] === 'bank' ? ($data['bank_detail_id'] ?? null) : null,
                'edit_count' => $edit,
                'last_edit_reason' => trim($reason),
                'UID' => $user->username,
            ]);
            $this->accountingService->postBalanced(
                'EXPENSE',
                "{$expense->Expense_no}-E{$edit}",
                $data['expense_date'],
                $account->code,
                $creditCode,
                (float) $data['amount'],
                $user
            );

            return $expense->fresh()->load(['account.type.category', 'bankAccount']);
        });
    }

    /** Delete an expense: its GL posting is reversed and the row is kept as "void". */
    public function deleteExpense(TExpense $expense, ?string $reason, bool $override, User $user): void
    {
        DB::transaction(function () use ($expense, $reason, $override, $user) {
            $expense = $this->lockExpense($expense->id, $user);
            $this->assertExpenseChangeable($expense);
            if (! $reason || trim($reason) === '') {
                throw ValidationException::withMessages(['reason' => 'Give a reason for deleting an expense.']);
            }
            DayEnd::assertOpenOrOverride($expense->Expense_date->format('Y-m-d'), $user, $override);

            $this->documentReversalService()->reverseGl(
                [$expense->activeGlNumber()],
                (int) $expense->edit_count + 1,
                $expense->Expense_date->format('Y-m-d'),
                $user
            );
            $expense->update([
                'status' => 'void',
                'void_reason' => trim($reason),
                'voided_by' => $user->username,
                'voided_at' => now(),
                'UID' => $user->username,
            ]);
        });
    }

    /** Why this expense cannot be edited or deleted (empty when it can). */
    public function expenseBlockers(TExpense $expense): array
    {
        if ($expense->status === 'void') {
            return ['This expense has already been deleted (void).'];
        }
        $blockers = [];
        if ($expense->payment_method === 'bank') {
            $reconciled = BankReconciliationItem::query()
                ->where('BC', $expense->BC)
                ->where('source_type', 'expense')
                ->where('source_ref', $expense->Expense_no)
                ->whereIn('reconciliation_id', BankReconciliation::query()
                    ->where('BC', $expense->BC)
                    ->where('status', 'finalized')
                    ->select('id'))
                ->exists();
            if ($reconciled) {
                $blockers[] = 'This expense is part of a finalized bank reconciliation.';
            }
        }

        return $blockers;
    }

    private function assertExpenseChangeable(TExpense $expense): void
    {
        $blockers = $this->expenseBlockers($expense);
        if ($blockers !== []) {
            throw ValidationException::withMessages(['expense' => $blockers]);
        }
    }

    private function lockExpense(int $id, User $user): TExpense
    {
        return TExpense::query()
            ->whereKey($id)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->firstOrFail();
    }

    /** Kept for older callers; bank entries now live in BankEntryService. */
    public function createBankEntry(array $data, User $user): TBankEntry
    {
        $entry = app(BankEntryService::class)->create($data, $user);

        return TBankEntry::query()->findOrFail($entry['id']);
    }

    public function summary(User $user): array
    {
        $balances = TAccountTran::query()
            ->where('BC', $user->BC)
            ->selectRaw('AccCode, SUM(dr_amount) - SUM(cr_amount) as balance')
            ->groupBy('AccCode')
            ->pluck('balance', 'AccCode');
        $debits = (float) TAccountTran::query()->where('BC', $user->BC)->sum('dr_amount');
        $credits = (float) TAccountTran::query()->where('BC', $user->BC)->sum('cr_amount');

        return [
            'cash_balance' => round((float) ($balances[AccountingService::CASH] ?? 0), 2),
            'bank_balance' => round((float) ($balances[AccountingService::BANK] ?? 0), 2),
            'receivables' => round(
                (float) ($balances[AccountingService::ACCOUNTS_RECEIVABLE] ?? 0)
                + (float) ($balances[AccountingService::HP_RECEIVABLE] ?? 0),
                2
            ),
            'payables' => round(abs((float) ($balances[AccountingService::ACCOUNTS_PAYABLE] ?? 0)), 2),
            'total_debits' => round($debits, 2),
            'total_credits' => round($credits, 2),
            'trial_balance_difference' => round($debits - $credits, 2),
            'draft_vouchers' => TPaymentVoucher::query()->where('BC', $user->BC)->where('status', 'draft')->count(),
        ];
    }

    public function options(User $user): array
    {
        $this->accountingService->ensureSystemAccounts($user);
        return [
            'categories' => MMainCategory::query()->with('types')->orderBy('name')->get(),
            'account_types' => MMainAccountType::query()->with('category')->orderBy('name')->get(),
            'accounts' => MChartofAccount::query()
                ->with('type.category')
                ->orderBy('code')
                ->get(),
            'bank_accounts' => BankDetail::query()->where('BC', $user->BC)->orderBy('bank_name')->get(),
        ];
    }

    private function findAccount(string $code, User $user, bool $active = false): MChartofAccount
    {
        return MChartofAccount::query()
            ->where('code', $code)
            ->when($active, fn ($query) => $query->where('is_active', true))
            ->firstOrFail();
    }

    private function validateBankMethod(string $method, ?int $bankId, User $user): void
    {
        if ($method === 'bank' && ! BankDetail::query()->whereKey($bankId)->where('BC', $user->BC)->exists()) {
            throw ValidationException::withMessages(['bank_detail_id' => 'Select a valid bank account.']);
        }
    }

    private function paymentAccount(string $method): string
    {
        return $method === 'bank' ? AccountingService::BANK : AccountingService::CASH;
    }

    public function systemAccountCodes(): array
    {
        return AccountingService::SYSTEM_ACCOUNT_CODES;
    }

    public function nextNumber(string $prefix, string $branch, string $model, string $column): string
    {
        // Next after the highest number issued today, so deleting a draft never re-issues a number.
        $stem = "{$prefix}-{$branch}-".now()->format('Ymd').'-';
        $last = $model::query()
            ->where($column, 'like', $stem.'%')
            ->orderByDesc($column)
            ->value($column);
        $sequence = $last ? ((int) substr($last, strlen($stem))) + 1 : 1;

        return $stem.str_pad((string) $sequence, 4, '0', STR_PAD_LEFT);
    }
}
