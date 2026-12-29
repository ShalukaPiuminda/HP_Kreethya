<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Data fix for the Banking overview gap between GL 1002 and the bank books.
 *
 * 1. Supplier payments never posted a GL journal. Post the missing
 *    Dr Accounts Payable / Cr Bank (card + transfer) / Cr Cash for every posted payment
 *    that has no SUPPLIER_PAYMENT rows yet, under its current posting number
 *    ({Payment_no} or {Payment_no}-E{n}) so later edits reverse it normally.
 *    Cancelled payments get nothing: their net effect is zero. Cheques already post their own entries.
 * 2. HP down payments by card / transfer debited 1002 without recording the bank account.
 *    Create t_hp_down_payments rows for them with a NULL bank account; the Banking overview
 *    lists them until the bank is assigned.
 *
 * Idempotent: payments that already have GL rows and receipts that already have a row are skipped.
 */
return new class extends Migration
{
    private const UID = 'system-backfill';

    public function up(): void
    {
        $this->backfillSupplierPayments();
        $this->backfillHpDownPayments();
    }

    public function down(): void
    {
        DB::table('t_account_trans')
            ->where('trance_type', 'SUPPLIER_PAYMENT')
            ->where('UID', self::UID)
            ->delete();
        DB::table('t_hp_down_payments')->where('UID', self::UID)->delete();
    }

    private function backfillSupplierPayments(): void
    {
        $accounts = DB::table('m_chartof_accounts')->whereIn('code', ['1001', '1002', '2001'])->count();

        DB::table('t_supplier_payments')
            ->where('status', 'posted')
            ->orderBy('id')
            ->get()
            ->each(function ($payment) use ($accounts) {
                $bank = round((float) $payment->card_payment + (float) $payment->bank_transfer, 2);
                $cash = round((float) $payment->cash_payment, 2);
                $total = round($bank + $cash, 2);
                if ($total <= 0) {
                    return;
                }
                if ($accounts < 3) {
                    throw new RuntimeException('Chart of accounts 1001 / 1002 / 2001 is missing; cannot backfill supplier payment GL.');
                }

                $hasGl = DB::table('t_account_trans')
                    ->where('BC', $payment->BC)
                    ->where('trance_type', 'SUPPLIER_PAYMENT')
                    ->where(fn ($q) => $q
                        ->where('trance_no', $payment->Payment_no)
                        ->orWhere('trance_no', 'like', $payment->Payment_no.'-E%'))
                    ->exists();
                if ($hasGl) {
                    return;
                }

                $number = (int) $payment->edit_count > 0
                    ? "{$payment->Payment_no}-E{$payment->edit_count}"
                    : $payment->Payment_no;
                $date = substr((string) $payment->Payment_date, 0, 10);
                $row = fn (string $code, float $dr, float $cr) => [
                    'trance_type' => 'SUPPLIER_PAYMENT',
                    'Ddate' => $date,
                    'dr_amount' => $dr,
                    'cr_amount' => $cr,
                    'AccCode' => $code,
                    'trance_no' => $number,
                    'no' => $number,
                    'BC' => $payment->BC,
                    'UID' => self::UID,
                ];

                $rows = [$row('2001', $total, 0)];
                if ($bank > 0) {
                    $rows[] = $row('1002', 0, $bank);
                }
                if ($cash > 0) {
                    $rows[] = $row('1001', 0, $cash);
                }
                DB::table('t_account_trans')->insert($rows);
            });
    }

    private function backfillHpDownPayments(): void
    {
        DB::table('t_account_trans')
            ->where('trance_type', 'HP_DOWN_PAYMENT')
            ->where('AccCode', '1002')
            ->where('dr_amount', '>', 0)
            ->orderBy('id')
            ->get()
            ->each(function ($gl) {
                $reversed = DB::table('t_account_trans')
                    ->where('BC', $gl->BC)
                    ->where('trance_type', 'HP_DOWN_PAYMENT_EDIT_REV')
                    ->where('trance_no', 'like', $gl->trance_no.'-R%')
                    ->exists();
                $exists = DB::table('t_hp_down_payments')
                    ->where('BC', $gl->BC)
                    ->where('receipt_no', $gl->trance_no)
                    ->exists();
                if ($reversed || $exists) {
                    return;
                }

                DB::table('t_hp_down_payments')->insert([
                    'receipt_no' => $gl->trance_no,
                    // HP-..-DP, HP-..-E2-DP, HP-..-DP3 -> HP-..
                    'invoice_no' => preg_replace('/(-E\d+)?-DP\d*$/', '', (string) $gl->trance_no),
                    'payment_date' => substr((string) $gl->Ddate, 0, 10),
                    'amount' => round((float) $gl->dr_amount, 2),
                    // Card and transfer both land in 1002; the bank book treats them the same.
                    'payment_method' => 'bank_transfer',
                    'bank_detail_id' => null,
                    'status' => 'posted',
                    'BC' => $gl->BC,
                    'UID' => self::UID,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
    }
};
