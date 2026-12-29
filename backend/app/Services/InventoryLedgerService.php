<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Perpetual inventory in the general ledger.
 *
 * Every stock movement that changes what the branch owns is posted at cost (StockService::unitCost,
 * the same basis as the stock valuation report) against an offset account:
 *
 *   GRN                     Dr Inventory        / Cr Accounts Payable   (GRN net amount)
 *   Purchase return         Dr Accounts Payable / Cr Inventory          (returned GRN cost)
 *   Sale / HP sale          Dr Cost of Sales    / Cr Inventory
 *   Sales / HP return       Dr Inventory        / Cr Cost of Sales
 *   Stock adjustment        Inventory against Stock Adjustments (either side)
 *   Warranty replacement    Dr Warranty Replacements / Cr Inventory (faulty unit back: reverse)
 *   Opening stock           Dr Inventory        / Cr Opening Balance Equity
 *
 * HP seizures already post Dr Inventory themselves; store transfers stay inside the branch.
 *
 * Postings use the document number with their own trance_type, so document edits that reverse
 * every GL row under a posting number (DocumentReversalService::reverseGl) undo them too, and
 * AccountingService's type + number check makes every posting (and the backfill) idempotent.
 */
class InventoryLedgerService
{
    public const PURCHASE = 'PURCHASE';
    public const PURCHASE_CASH = 'PURCHASE_PAYMENT';
    public const PURCHASE_RETURN = 'PURCHASE_RETURN';
    public const PURCHASE_RETURN_REFUND = 'PUR_RETURN_REFUND';
    public const SALES_COGS = 'SALES_COGS';
    public const SALE_RETURN = 'SALE_RETURN';
    public const SALE_RETURN_COGS = 'SALE_RETURN_COGS';
    public const HP_COGS = 'HP_COGS';
    public const HP_RETURN_COGS = 'HP_RETURN_COGS';
    public const STOCK_ADJUSTMENT = 'STOCK_ADJUSTMENT';
    public const WARRANTY_REPLACEMENT = 'WARRANTY_REPLACEMENT';
    public const WARRANTY_FAULTY_IN = 'WARRANTY_FAULTY_IN';
    public const OPENING_STOCK = 'OPENING_STOCK';

    public function __construct(
        private readonly AccountingService $accountingService,
        private readonly StockService $stockService,
    ) {}

    /**
     * Post a stock value change. Positive $value = stock in (Dr Inventory / Cr $offset),
     * negative = stock out (Dr $offset / Cr Inventory). Zero is skipped.
     */
    public function post(string $type, string $number, string $date, float $value, string $offset, User $user): void
    {
        $value = round($value, 2);
        if (abs($value) < 0.005) {
            return;
        }

        $this->accountingService->postBalanced(
            $type,
            $number,
            $date,
            $value > 0 ? AccountingService::INVENTORY : $offset,
            $value > 0 ? $offset : AccountingService::INVENTORY,
            abs($value),
            $user
        );
    }

    /** GL account a refund is paid from / into. */
    public static function refundAccount(?string $method): string
    {
        return match ($method) {
            'bank_transfer', 'card' => AccountingService::BANK,
            'store_credit' => AccountingService::CUSTOMER_ADVANCES,
            default => AccountingService::CASH,
        };
    }

    // ─── Posting a whole document (shared by live code and the backfill) ───

    public function postGrn(string $invoiceNo, string $date, float $netAmount, float $cashPaid, User $user): void
    {
        $this->post(self::PURCHASE, $invoiceNo, $date, $netAmount, AccountingService::ACCOUNTS_PAYABLE, $user);
        // Cash handed over with the GRN (cheques post their own Dr Payable / Cr Cheques Payable).
        $this->accountingService->postBalanced(self::PURCHASE_CASH, $invoiceNo.'-CASH', $date, AccountingService::ACCOUNTS_PAYABLE, AccountingService::CASH, $cashPaid, $user);
    }

    public function postPurchaseReturn(string $returnNo, string $date, float $total, float $refund, ?string $refundMethod, User $user): void
    {
        $this->post(self::PURCHASE_RETURN, $returnNo, $date, -$total, AccountingService::ACCOUNTS_PAYABLE, $user);
        // The supplier paid back what we had already paid for the returned goods.
        $this->accountingService->postBalanced(self::PURCHASE_RETURN_REFUND, $returnNo.'-REFUND', $date, self::refundAccount($refundMethod), AccountingService::ACCOUNTS_PAYABLE, $refund, $user);
    }

    /**
     * Revenue side of a sales return: the customer ledger already credits the return and debits the
     * refund, so the GL mirrors it (Sales Discounts & Returns against Receivable, refund out of cash,
     * bank or into customer advances for store credit).
     */
    public function postSalesReturn(string $returnNo, string $date, float $total, float $refund, ?string $refundMethod, string $refundType, User $user): void
    {
        $this->accountingService->postBalanced(self::SALE_RETURN, $returnNo, $date, AccountingService::SALES_DISCOUNT, AccountingService::ACCOUNTS_RECEIVABLE, $total, $user);
        $this->accountingService->postBalanced($refundType, $returnNo.'-REFUND', $date, AccountingService::ACCOUNTS_RECEIVABLE, self::refundAccount($refundMethod), $refund, $user);
    }

    // ─── Backfill of documents saved before perpetual inventory ───

    /**
     * Post every missing entry for history. Safe to run more than once.
     *
     * @return array<string, int> postings attempted per type
     */
    public function backfill(): array
    {
        $counts = [];
        $tally = function (string $type) use (&$counts) {
            $counts[$type] = ($counts[$type] ?? 0) + 1;
        };
        $users = [];
        $userFor = function (string $bc) use (&$users): User {
            return $users[$bc] ??= (new User)->forceFill(['BC' => $bc, 'username' => 'system']);
        };
        $day = fn ($value) => substr((string) $value, 0, 10);

        DB::table('t_purchases_sums')->where('is_opening', false)->orderBy('id')->get()->each(function ($grn) use ($userFor, $day, $tally) {
            $this->postGrn($grn->Invoice_no, $day($grn->Invoice_date), (float) $grn->Net_Amount, (float) $grn->cash_payment, $userFor($grn->BC));
            $tally(self::PURCHASE);
        });

        DB::table('t_purchase_return_sums')->orderBy('id')->get()->each(function ($return) use ($userFor, $day, $tally) {
            $this->postPurchaseReturn($return->return_no, $day($return->return_date), (float) $return->total_amount, (float) $return->refund_amount, $return->refund_method, $userFor($return->BC));
            $tally(self::PURCHASE_RETURN);
        });

        DB::table('t_sales_return_sums')->orderBy('id')->get()->each(function ($return) use ($userFor, $day, $tally) {
            $refundType = $return->refund_method === 'store_credit' ? 'SALE_RETURN_STORE_CREDIT' : 'SALE_RETURN_REFUND';
            $this->postSalesReturn($return->return_no, $day($return->return_date), (float) $return->net_amount, (float) $return->refund_amount, $return->refund_method, $refundType, $userFor($return->BC));
            $tally(self::SALE_RETURN);
        });

        // Stock cost, from the movements themselves so edits, opening agreements and partial
        // returns are valued exactly as stock moved.
        $movements = DB::table('t_item_movements')
            ->whereIn('trans_code', ['SALE', 'SALE-EDIT-REV', 'HP-SALE', 'HP-EDIT-REV', 'SALE-RETURN', 'HP-RETURN', 'OPS', 'ADJ', 'WC-REPLACE', 'WC-FAULTY'])
            ->orderBy('id')
            ->get();

        $documents = [];
        foreach ($movements as $row) {
            $family = match ($row->trans_code) {
                'SALE', 'SALE-EDIT-REV' => 'sale',
                'HP-SALE', 'HP-EDIT-REV' => 'hp',
                'WC-REPLACE' => 'wc-out',
                'WC-FAULTY' => 'wc-in',
                default => $row->trans_code,
            };
            $key = "{$row->BC}|{$family}|{$row->trans_no}";
            $documents[$key] ??= ['bc' => $row->BC, 'family' => $family, 'no' => $row->trans_no, 'date' => $day($row->dDate), 'value' => 0.0];
            $cost = $this->stockService->unitCost($row->item_code, $row->batch_no, (int) $row->store_id, $row->BC);
            $documents[$key]['value'] += ((int) $row->qun_in - (int) $row->qun_out) * $cost;
        }

        foreach ($documents as $doc) {
            $user = $userFor($doc['bc']);
            [$type, $number, $date, $offset] = match ($doc['family']) {
                'sale' => [self::SALES_COGS, ...$this->currentPosting('t_invoice_sums', 'Invoice_no', 'Invoice_date', 'BC', 'SALES_INVOICE', $doc)],
                'hp' => [self::HP_COGS, ...$this->currentPosting('t_hire_purchase_sums', 'invoice_no', 'invoice_date', 'BC', 'HP_AGREEMENT', $doc)],
                'SALE-RETURN' => [self::SALE_RETURN_COGS, $doc['no'], $doc['date']],
                'HP-RETURN' => [self::HP_RETURN_COGS, $doc['no'], $doc['date']],
                'OPS' => [self::OPENING_STOCK, $doc['no'], $doc['date']],
                'ADJ' => [self::STOCK_ADJUSTMENT, $doc['no'], $doc['date']],
                'wc-out' => [self::WARRANTY_REPLACEMENT, $doc['no'], $doc['date']],
                'wc-in' => [self::WARRANTY_FAULTY_IN, $doc['no'], $doc['date']],
            } + [3 => null];
            $offset ??= match ($type) {
                self::OPENING_STOCK => AccountingService::OPENING_BALANCE_EQUITY,
                self::STOCK_ADJUSTMENT => AccountingService::STOCK_ADJUSTMENT,
                self::WARRANTY_REPLACEMENT, self::WARRANTY_FAULTY_IN => AccountingService::WARRANTY_EXPENSE,
                default => AccountingService::COST_OF_SALES,
            };
            $this->post($type, $number, $date, $doc['value'], $offset, $user);
            $tally($type);
        }

        return $counts;
    }

    /**
     * The posting number and date the document's GL entries currently live under: an edited
     * invoice / agreement posts as "{no}-E{n}", so its cost must too (a later edit reverses it).
     *
     * @return array{0: string, 1: string}
     */
    private function currentPosting(string $table, string $noColumn, string $dateColumn, string $bcColumn, string $glType, array $doc): array
    {
        $header = DB::table($table)->where($noColumn, $doc['no'])->where($bcColumn, $doc['bc'])->first();
        $edits = (int) ($header->edit_count ?? 0);
        $number = $edits > 0 ? "{$doc['no']}-E{$edits}" : $doc['no'];
        $glDate = DB::table('t_account_trans')
            ->where('BC', $doc['bc'])
            ->where('trance_type', $glType)
            ->where('trance_no', $number)
            ->value('Ddate');

        return [$number, substr((string) ($glDate ?? $header?->{$dateColumn} ?? $doc['date']), 0, 10)];
    }
}
