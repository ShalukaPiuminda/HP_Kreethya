<?php

namespace App\Services;

use App\Models\BankDetail;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Balance of each bank account (bank_details row).
 *
 * The general ledger only has one Bank account (1002), so per-account
 * balances are rebuilt from the documents that carry a bank_detail_id.
 * Whatever cannot be attributed to an account (opening balances, rows saved
 * without a bank account) is shown as a reconciliation line, so the total
 * always matches GL 1002.
 */
class BankBalanceService
{
    /**
     * @param  string  $asOf  Inclusive upper date (Y-m-d).
     * @return array{accounts: array<int, array<string, mixed>>, allocated_total: float, gl_total: float, unallocated: float}
     */
    public function balances(string $bc, string $asOf): array
    {
        $movements = [];
        $add = function (iterable $rows) use (&$movements) {
            foreach ($rows as $row) {
                $id = (int) $row->bank_detail_id;
                $movements[$id] = ($movements[$id] ?? 0) + (float) $row->amount;
            }
        };

        // Bank entries (manual deposits/withdrawals and cheque realisations).
        // Cheques are not counted from the cheque tables because passing a
        // cheque already creates one of these entries.
        $add($this->grouped('t_bank_entries', 'date', $bc, $asOf, sprintf(
            "(CASE WHEN drcode = '%s' THEN COALESCE(dramount, 0) ELSE 0 END) - (CASE WHEN crcode = '%s' THEN COALESCE(cramount, 0) ELSE 0 END)",
            AccountingService::BANK,
            AccountingService::BANK
        ), fn (Builder $q) => $q->where(fn ($w) => $w->whereNull('status')->orWhere('status', 'posted'))));

        // Money received into a bank account.
        $add($this->grouped('t_invoice_sums', 'Invoice_date', $bc, $asOf,
            'COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0)',
            fn (Builder $q) => $q->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'cancelled'))));
        $add($this->grouped('t_customer_payments', 'Payment_date', $bc, $asOf,
            'COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0)'));
        $add($this->grouped('t_advanc_cus_payments', 'payment_date', $bc, $asOf,
            'COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0)'));
        $add($this->grouped('t_hp_installment_payments', 'payment_date', $bc, $asOf,
            'COALESCE(principal_amount, 0) + COALESCE(penalty_amount, 0)',
            fn (Builder $q) => $q->where('status', 'posted')->whereIn('payment_method', ['bank_transfer', 'card'])));

        // Money paid out of a bank account.
        $add($this->grouped('t_supplier_payments', 'Payment_date', $bc, $asOf,
            '-(COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0))',
            fn (Builder $q) => $q->where('status', 'posted')));
        $add($this->grouped('t_expenses', 'Expense_date', $bc, $asOf,
            '-COALESCE(Expense_Amount, 0)',
            fn (Builder $q) => $q->where('payment_method', 'bank')->where('status', 'posted')));
        $add($this->grouped('t_payment_vouchers', 'date', $bc, $asOf,
            '-COALESCE(amount, 0)',
            fn (Builder $q) => $q->where('payment_method', 'bank')->where('status', 'posted')));

        $accounts = BankDetail::query()
            ->where('BC', $bc)
            ->orderBy('bank_name')
            ->get(['id', 'bank_name', 'account_no'])
            ->map(fn (BankDetail $bank) => [
                'id' => $bank->id,
                'bank_name' => $bank->bank_name,
                'account_no' => $bank->account_no,
                'balance' => round((float) ($movements[$bank->id] ?? 0), 2),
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

    private function grouped(string $table, string $dateColumn, string $bc, string $asOf, string $amountSql, ?callable $scope = null)
    {
        return DB::table($table)
            ->where('BC', $bc)
            ->whereNotNull('bank_detail_id')
            ->whereDateIndexed($dateColumn, '<=', $asOf)
            ->when($scope, fn (Builder $q) => $scope($q))
            ->groupBy('bank_detail_id')
            ->selectRaw("bank_detail_id, SUM({$amountSql}) as amount")
            ->get();
    }
}
