<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Account opening balances move into the double-entry ledger.
 *
 * Until now m_chartof_accounts.opening_balance was only added on top of the computed balance,
 * so it had no contra entry and the trial balance difference ignored it. Each non-zero opening
 * balance is now posted as OPENING_BALANCE / "OB-{code}" against Opening Balance Equity (3001):
 * positive = Dr account / Cr 3001, negative = Cr account / Dr 3001. The column is kept as the
 * entered figure; balances are read from the ledger only.
 *
 * Postings are dated the day before the branch's first ledger entry, so no existing (possibly
 * closed) day changes its totals.
 */
return new class extends Migration
{
    private const EQUITY = '3001';

    public function up(): void
    {
        Schema::table('m_chartof_accounts', function (Blueprint $table) {
            $table->unsignedInteger('opening_balance_edits')->default(0);
        });

        $hasEquity = DB::table('m_chartof_accounts')->where('code', self::EQUITY)->exists();

        DB::table('m_chartof_accounts')
            ->where('opening_balance', '!=', 0)
            ->where('code', '!=', self::EQUITY)
            ->orderBy('id')
            ->get()
            ->each(function ($account) use ($hasEquity) {
                if (! $hasEquity) {
                    return; // ensureSystemAccounts() never ran: no ledger exists yet to fix.
                }
                $number = 'OB-'.$account->code;
                $exists = DB::table('t_account_trans')
                    ->where('BC', $account->BC)
                    ->where('trance_type', 'OPENING_BALANCE')
                    ->where('trance_no', $number)
                    ->exists();
                if ($exists) {
                    return;
                }

                $first = DB::table('t_account_trans')->where('BC', $account->BC)->min('Ddate');
                $date = $first
                    ? date('Y-m-d', strtotime(substr((string) $first, 0, 10).' -1 day'))
                    : date('Y-m-d');
                $amount = round((float) $account->opening_balance, 2);
                $row = fn (string $code, float $dr, float $cr) => [
                    'trance_type' => 'OPENING_BALANCE',
                    'Ddate' => $date,
                    'dr_amount' => $dr,
                    'cr_amount' => $cr,
                    'AccCode' => $code,
                    'trance_no' => $number,
                    'no' => $number,
                    'BC' => $account->BC,
                    'UID' => $account->UID ?? 'system',
                ];

                DB::table('t_account_trans')->insert($amount > 0
                    ? [$row($account->code, $amount, 0), $row(self::EQUITY, 0, $amount)]
                    : [$row($account->code, 0, abs($amount)), $row(self::EQUITY, abs($amount), 0)]);
            });
    }

    public function down(): void
    {
        DB::table('t_account_trans')
            ->whereIn('trance_type', ['OPENING_BALANCE', 'OPENING_BALANCE_EDIT_REV'])
            ->delete();

        Schema::table('m_chartof_accounts', function (Blueprint $table) {
            $table->dropColumn('opening_balance_edits');
        });
    }
};
