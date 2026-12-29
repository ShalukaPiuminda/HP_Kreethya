<?php

use App\Services\InventoryLedgerService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Perpetual inventory: post the GL entries that documents saved before it never made.
 *
 *  - GRNs: Dr Inventory / Cr Accounts Payable, plus cash paid with the GRN (Dr Payable / Cr Cash);
 *  - purchase returns: Dr Payable / Cr Inventory, plus supplier refunds;
 *  - sales returns: Dr Sales Discounts & Returns / Cr Receivable, plus customer refunds / store credit;
 *  - cost of every sale, HP sale, return, stock adjustment, warranty swap and opening stock,
 *    valued at today's unit cost (the stock valuation basis), since past costs were not stored.
 *
 * Each entry is dated on its document and uses the same type + number as live posting, so
 * this is idempotent and later edits of those documents reverse it normally.
 */
return new class extends Migration
{
    public function up(): void
    {
        // Nothing to fix until the system accounts exist (no ledger yet).
        if (! DB::table('m_chartof_accounts')->where('code', '1201')->exists()) {
            return;
        }

        app(InventoryLedgerService::class)->backfill();
    }

    public function down(): void
    {
        // Only the backfilled, never-edited rows are safe to remove; edited documents have
        // reversals that reference them. Remove by UID so live postings are kept.
        DB::table('t_account_trans')
            ->where('UID', 'system')
            ->whereIn('trance_type', [
                InventoryLedgerService::PURCHASE,
                InventoryLedgerService::PURCHASE_CASH,
                InventoryLedgerService::PURCHASE_RETURN,
                InventoryLedgerService::PURCHASE_RETURN_REFUND,
                InventoryLedgerService::SALES_COGS,
                InventoryLedgerService::SALE_RETURN,
                'SALE_RETURN_REFUND',
                'SALE_RETURN_STORE_CREDIT',
                InventoryLedgerService::SALE_RETURN_COGS,
                InventoryLedgerService::HP_COGS,
                InventoryLedgerService::HP_RETURN_COGS,
                InventoryLedgerService::STOCK_ADJUSTMENT,
                InventoryLedgerService::WARRANTY_REPLACEMENT,
                InventoryLedgerService::WARRANTY_FAULTY_IN,
                InventoryLedgerService::OPENING_STOCK,
            ])
            ->delete();
    }
};
