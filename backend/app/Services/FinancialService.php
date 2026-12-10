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

    public function createAccount(array $data, User $user): MChartofAccount
    {
        return MChartofAccount::create([
            'code' => $data['code'],
            'description' => $data['description'],
            'type_id' => $data['type_id'],
            'is_active' => $data['is_active'] ?? true,
            'opening_balance' => $data['opening_balance'] ?? 0,
            'BC' => $user->BC,
            'UID' => $user->username,
        ])->load('type.category');
    }

    public function updateAccount(MChartofAccount $account, array $data, User $user): MChartofAccount
    {
        $account->fill([
            'description' => $data['description'],
            'type_id' => $data['type_id'],
            'is_active' => $data['is_active'] ?? true,
            'opening_balance' => $data['opening_balance'] ?? 0,
            'UID' => $user->username,
        ])->save();

        return $account->load('type.category');
    }

    public function deleteAccount(MChartofAccount $account): void
    {
        if ($account->transactions()->exists()) {
            throw ValidationException::withMessages([
                'account' => 'Accounts with ledger transactions cannot be deleted. Deactivate the account instead.',
            ]);
        }
        if (in_array($account->code, $this->systemAccountCodes(), true)) {
            throw ValidationException::withMessages(['account' => 'System accounts cannot be deleted.']);
        }
        $account->delete();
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
                ->where('BC', $user->BC)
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
            ->where('BC', $user->BC)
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

    private function systemAccountCodes(): array
    {
        return [
            AccountingService::CASH,
            AccountingService::BANK,
            AccountingService::ACCOUNTS_RECEIVABLE,
            AccountingService::CHEQUES_IN_HAND,
            AccountingService::INVENTORY,
            AccountingService::HP_RECEIVABLE,
            AccountingService::ACCOUNTS_PAYABLE,
            AccountingService::CHEQUES_PAYABLE,
            AccountingService::SERVICE_INCOME,
            AccountingService::SALES_INCOME,
            AccountingService::HP_INTEREST_INCOME,
            AccountingService::DOCUMENT_CHARGE_INCOME,
            AccountingService::TRANSPORT_INCOME,
            AccountingService::PENALTY_INCOME,
            AccountingService::SERVICE_EXPENSE,
            AccountingService::GENERAL_EXPENSE,
            AccountingService::BANK_CHARGES,
            AccountingService::SALES_DISCOUNT,
        ];
    }

    private function nextNumber(string $prefix, string $branch, string $model, string $column): string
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
