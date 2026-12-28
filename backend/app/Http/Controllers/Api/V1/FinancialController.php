<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\MChartofAccount;
use App\Models\TExpense;
use App\Models\TPaymentVoucher;
use App\Services\AccountingService;
use App\Services\FinancialService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class FinancialController extends BaseController
{
    public function __construct(private readonly FinancialService $financialService)
    {
    }

    public function options(Request $request)
    {
        return $this->successResponse($this->financialService->options($request->user()));
    }

    public function summary(Request $request)
    {
        return $this->successResponse($this->financialService->summary($request->user()));
    }

    public function accounts(Request $request)
    {
        $bc = $request->user()->BC;
        $branchRows = fn ($query) => $query->where('BC', $bc);
        $system = $this->financialService->systemAccountCodes();

        $accounts = MChartofAccount::query()
            ->with('type.category')
            ->withSum(['transactions as debit_total' => $branchRows], 'dr_amount')
            ->withSum(['transactions as credit_total' => $branchRows], 'cr_amount')
            ->orderBy('code')
            ->get();
        $codes = $accounts->pluck('code')->all();
        $locks = $this->financialService->openingBalanceLockReasons($codes, $bc);
        // The chart is shared by every branch; each branch has its own opening balances.
        $openings = $this->financialService->branchOpeningBalances($codes, $bc);

        $accounts->each(function (MChartofAccount $account) use ($system, $locks, $openings) {
            $account->setAttribute('opening_balance', number_format($openings[$account->code] ?? 0, 2, '.', ''));
            // Opening balances are ledger postings (OPENING_BALANCE), so the ledger alone gives the balance.
            $balance = round((float) $account->debit_total - (float) $account->credit_total, 2);
            $nature = $account->nature();
            $account->setAttribute('balance', $balance);
            $account->setAttribute('nature', $nature);
            $account->setAttribute('display_balance', $nature === 'credit' ? -$balance : $balance);
            $account->setAttribute('balance_side', $balance > 0 ? 'Dr' : ($balance < 0 ? 'Cr' : ''));
            $account->setAttribute('is_system', in_array($account->code, $system, true));
            $account->setAttribute('is_control', array_key_exists($account->code, AccountingService::CONTROL_ACCOUNTS));
            $account->setAttribute('opening_balance_lock', $locks[$account->code] ?? null);
        });

        return $this->successResponse($accounts);
    }

    public function storeAccount(Request $request)
    {
        $validated = $request->validate([
            'code' => ['required', 'string', 'max:20', 'unique:m_chartof_accounts,code'],
            'description' => ['required', 'string', 'max:150'],
            'type_id' => ['required', 'integer', 'exists:m_main_account_types,id'],
            'is_active' => ['nullable', 'boolean'],
            'opening_balance' => ['nullable', 'numeric'],
        ]);
        return $this->successResponse(
            $this->financialService->createAccount($validated, $request->user()),
            'Account created.',
            201
        );
    }

    public function updateAccount(Request $request, int $id)
    {
        $account = MChartofAccount::query()->whereKey($id)->firstOrFail();
        $validated = $request->validate([
            'description' => ['required', 'string', 'max:150'],
            'type_id' => ['required', 'integer', 'exists:m_main_account_types,id'],
            'is_active' => ['nullable', 'boolean'],
            'opening_balance' => ['nullable', 'numeric'],
        ]);
        return $this->successResponse($this->financialService->updateAccount($account, $validated, $request->user()), 'Account updated.');
    }

    public function deleteAccount(Request $request, int $id)
    {
        $account = MChartofAccount::query()->whereKey($id)->firstOrFail();
        $this->financialService->deleteAccount($account);
        return $this->successResponse(null, 'Account deleted.');
    }

    public function vouchers(Request $request)
    {
        $rows = TPaymentVoucher::query()
            ->where('BC', $request->user()->BC)
            ->with(['debitAccount', 'creditAccount', 'bankAccount'])
            ->when($request->query('status'), fn ($query, string $status) => $query->where('status', $status))
            ->orderByDesc('date')
            ->orderByDesc('id')
            ->paginate(100)
            ->through(fn (TPaymentVoucher $voucher) => $this->presentVoucher($voucher));
        return $this->paginatedResponse($rows);
    }

    public function updateVoucher(Request $request, int $id)
    {
        $validated = $request->validate([
            'date' => ['required', 'date'],
            'debit_account_code' => ['required', 'string'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'payment_method' => ['required', Rule::in(['cash', 'bank'])],
            'bank_detail_id' => ['nullable', 'integer'],
            'description' => ['nullable', 'string', 'max:1000'],
            'reason' => ['nullable', 'string', 'min:3', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ]);
        $voucher = TPaymentVoucher::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
        $updated = $this->financialService->updateVoucher($voucher, $validated, $validated['reason'] ?? null, $request->user());

        return $this->successResponse($this->presentVoucher($updated), 'Voucher updated.');
    }

    public function deleteVoucher(Request $request, int $id)
    {
        $validated = $request->validate([
            'reason' => ['nullable', 'string', 'min:3', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ]);
        $voucher = TPaymentVoucher::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
        $result = $this->financialService->deleteVoucher(
            $voucher,
            $validated['reason'] ?? null,
            (bool) ($validated['override_day_end'] ?? false),
            $request->user()
        );

        return $this->successResponse(
            ['result' => $result],
            $result === 'voided' ? 'Voucher deleted. Its ledger posting was reversed and it is kept as void.' : 'Voucher deleted.'
        );
    }

    /** API shape: adds what the user may do with the voucher. */
    private function presentVoucher(TPaymentVoucher $voucher): array
    {
        $blockers = $this->financialService->voucherBlockers($voucher);

        return $voucher->toArray() + [
            'can_edit' => $blockers === [],
            'can_delete' => $voucher->status === 'cancelled' || $blockers === [],
            'change_blockers' => $blockers,
        ];
    }

    public function storeVoucher(Request $request)
    {
        $validated = $request->validate([
            'date' => ['required', 'date'],
            'debit_account_code' => ['required', 'string'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'payment_method' => ['required', Rule::in(['cash', 'bank'])],
            'bank_detail_id' => ['nullable', 'integer'],
            'description' => ['nullable', 'string', 'max:1000'],
        ]);
        return $this->successResponse($this->financialService->createVoucher($validated, $request->user()), 'Draft voucher created.', 201);
    }

    public function postVoucher(Request $request, int $id)
    {
        $voucher = TPaymentVoucher::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
        return $this->successResponse($this->financialService->postVoucher($voucher, $request->user()), 'Voucher posted.');
    }

    public function cancelVoucher(Request $request, int $id)
    {
        $validated = $request->validate(['reason' => ['required', 'string', 'max:1000']]);
        $voucher = TPaymentVoucher::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
        return $this->successResponse($this->financialService->cancelVoucher($voucher, $validated['reason'], $request->user()), 'Voucher cancelled.');
    }

    public function expenses(Request $request)
    {
        $rows = TExpense::query()
            ->where('BC', $request->user()->BC)
            ->with(['account', 'bankAccount'])
            ->when($request->query('status'), fn ($query, string $status) => $query->where('status', $status))
            ->orderByDesc('Expense_date')
            ->orderByDesc('id')
            ->paginate(100)
            ->through(fn (TExpense $expense) => $this->presentExpense($expense));
        return $this->paginatedResponse($rows);
    }

    public function updateExpense(Request $request, int $id)
    {
        $validated = $request->validate([
            'expense_date' => ['required', 'date'],
            'expense_account_code' => ['required', 'string'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'payment_method' => ['required', Rule::in(['cash', 'bank'])],
            'bank_detail_id' => ['nullable', 'integer'],
            'note' => ['nullable', 'string', 'max:1000'],
            'reason' => ['nullable', 'string', 'min:3', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ]);
        $expense = TExpense::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
        $updated = $this->financialService->updateExpense($expense, $validated, $validated['reason'] ?? null, $request->user());

        return $this->successResponse($this->presentExpense($updated), 'Expense updated.');
    }

    public function deleteExpense(Request $request, int $id)
    {
        $validated = $request->validate([
            'reason' => ['nullable', 'string', 'min:3', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ]);
        $expense = TExpense::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
        $this->financialService->deleteExpense(
            $expense,
            $validated['reason'] ?? null,
            (bool) ($validated['override_day_end'] ?? false),
            $request->user()
        );

        return $this->successResponse(null, 'Expense deleted. Its ledger posting was reversed and it is kept as void.');
    }

    /** API shape: adds what the user may do with the expense. */
    private function presentExpense(TExpense $expense): array
    {
        $blockers = $this->financialService->expenseBlockers($expense);

        return $expense->toArray() + [
            'can_edit' => $blockers === [],
            'can_delete' => $blockers === [],
            'change_blockers' => $blockers,
        ];
    }

    public function storeExpense(Request $request)
    {
        $validated = $request->validate([
            'expense_date' => ['required', 'date'],
            'expense_account_code' => ['required', 'string'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'payment_method' => ['required', Rule::in(['cash', 'bank'])],
            'bank_detail_id' => ['nullable', 'integer'],
            'note' => ['nullable', 'string', 'max:1000'],
        ]);
        return $this->successResponse($this->financialService->createExpense($validated, $request->user()), 'Expense posted.', 201);
    }

    // Bank entries are handled by BankingController.
}
