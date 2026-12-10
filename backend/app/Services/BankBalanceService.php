<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * Balance of each bank account (bank_details row).
 *
 * The general ledger only has one Bank account (1002), so per-account
 * balances are rebuilt from the documents that carry a bank_detail_id
 * (see BankBookService, which owns that list of sources). Whatever cannot be
 * attributed to an account (rows saved without a bank account, GL postings
 * from other modules) is shown as a reconciliation line, so the total always
 * matches GL 1002.
 */
class BankBalanceService
{
    public function __construct(private readonly BankBookService $bankBookService) {}

    /**
     * @param  string  $asOf  Inclusive upper date (Y-m-d).
     * @return array{accounts: array<int, array<string, mixed>>, allocated_total: float, gl_total: float, unallocated: float}
     */
    public function balances(string $bc, string $asOf): array
    {
        $accounts = $this->bankBookService->balancesAsOf($bc, $asOf)
            ->map(fn (array $account) => [
                'id' => $account['id'],
                'bank_name' => $account['bank_name'],
                'account_no' => $account['account_no'],
                'balance' => $account['balance'],
            ])
            ->values()
            ->all();

        $allocated = round(array_sum(array_column($accounts, 'balance')), 2);
        $glTotal = $this->glBalance($bc, AccountingService::BANK, $asOf);

        return [
            'accounts' => $accounts,
            'allocated_total' => $allocated,
            'gl_total' => $glTotal,
            'unallocated' => round($glTotal - $allocated, 2),
        ];
    }

    /** Ledger balance (opening + dr - cr) of an account up to and including $asOf. */
    public function glBalance(string $bc, string $accountCode, string $asOf): float
    {
        $opening = (float) DB::table('m_chartof_accounts')
            ->where('BC', $bc)
            ->where('code', $accountCode)
            ->value('opening_balance');

        $movement = (float) DB::table('t_account_trans')
            ->where('BC', $bc)
            ->where('AccCode', $accountCode)
            ->whereDateIndexed('Ddate', '<=', $asOf)
            ->sum(DB::raw('COALESCE(dr_amount, 0) - COALESCE(cr_amount, 0)'));

        return round($opening + $movement, 2);
    }
}
