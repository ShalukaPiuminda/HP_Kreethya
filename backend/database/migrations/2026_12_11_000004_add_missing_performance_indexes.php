<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

/**
 * Second index pass. InnoDB only auto-indexes declared foreign keys, and most
 * joins here use string codes (Item_code, supplier_code, customer_code) with
 * no FK, so these lookups were full scans:
 *  - item purchase price history and item-wise purchase reports
 *  - supplier / customer statements (party + date range)
 *  - bin card and the per-sale stock quantity check
 *  - supplier payment and PO filters, cheque / GL reference searches
 *
 * It also drops plain indexes that only repeat a single-column UNIQUE index on
 * the same column (pure write overhead). Each drop is checked at run time.
 */
return new class extends Migration
{
    /** @var array<int, array{0: string, 1: array<int, string>, 2: string}> */
    private array $indexes = [
        ['t_purchases_details', ['Item_code', 'Invoice_date'], 'idx_purchase_detail_item_date'],
        ['t_purchases_order_details', ['item_code'], 'idx_po_detail_item'],
        ['t_purchase_return_details', ['item_code'], 'idx_purchase_return_detail_item'],
        ['t_purchase_order_sums', ['BC', 'supplier_code', 'status'], 'idx_po_bc_supplier_status'],
        ['t_supplier_payments', ['BC', 'Supplier_Code'], 'idx_supplier_payment_bc_supplier'],
        ['t_sup_purchase_trances', ['BC', 'supplier', 'dDate'], 'idx_sup_ledger_bc_supplier_date'],
        ['t_customer_account_trances', ['BC', 'customer_code', 'dDate'], 'idx_customer_ledger_bc_customer_date'],
        ['t_item_movements', ['BC', 'item_code', 'store_id', 'dDate'], 'idx_movement_bc_item_store_date'],
        ['item_batches', ['BC', 'item_code'], 'idx_batch_bc_item'],
        ['t_sup_cheques', ['trans_no'], 'idx_sup_cheque_trans'],
        ['t_cus_cheques', ['trans_no'], 'idx_cus_cheque_trans'],
        ['t_account_trans', ['trance_no'], 'idx_ledger_trance_no'],
    ];

    /** Plain indexes that repeat a UNIQUE index on the same single column. */
    /** @var array<int, array{0: string, 1: string, 2: string}> */
    private array $duplicates = [
        ['branch_dels', 'bccode', 'idx_bccode'],
        ['items', 'item_code', 'idx_item_code'],
        ['customers', 'NIC', 'idx_customer_nic'],
        ['suppliers', 'Code', 'idx_supplier_code'],
        ['m_schemas', 'SchemaType', 'idx_schema_type'],
        ['m_guarantors', 'NIC', 'idx_guarantor_nic'],
        ['t_purchases_sums', 'Invoice_no', 'idx_purchase_invoice'],
        ['t_invoice_sums', 'Invoice_no', 'idx_sales_invoice'],
        ['t_hire_purchase_sums', 'agreement_no', 'idx_hp_agreement'],
        ['t_service_returns', 'ticket_no', 'idx_service_ticket'],
        ['m_chartof_accounts', 'code', 'idx_chart_code'],
    ];

    public function up(): void
    {
        foreach ($this->indexes as [$table, $columns, $name]) {
            if (! $this->canIndex($table, $columns) || Schema::hasIndex($table, $name)) {
                continue;
            }

            Schema::table($table, fn ($blueprint) => $blueprint->index($columns, $name));
        }

        foreach ($this->duplicates as [$table, $column, $name]) {
            if ($this->isRedundant($table, $column, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->dropIndex($name));
            }
        }
    }

    public function down(): void
    {
        foreach ($this->duplicates as [$table, $column, $name]) {
            if ($this->canIndex($table, [$column]) && ! Schema::hasIndex($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->index($column, $name));
            }
        }

        foreach ($this->indexes as [$table, , $name]) {
            if (Schema::hasTable($table) && Schema::hasIndex($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->dropIndex($name));
            }
        }
    }

    /** @param array<int, string> $columns */
    private function canIndex(string $table, array $columns): bool
    {
        if (! Schema::hasTable($table)) {
            return false;
        }

        foreach ($columns as $column) {
            if (! Schema::hasColumn($table, $column)) {
                return false;
            }
        }

        return true;
    }

    /** True only if $name exists and another UNIQUE index covers exactly [$column]. */
    private function isRedundant(string $table, string $column, string $name): bool
    {
        if (! Schema::hasTable($table) || ! Schema::hasIndex($table, $name)) {
            return false;
        }

        foreach (Schema::getIndexes($table) as $index) {
            if ($index['name'] === $name || ! ($index['unique'] || $index['primary'])) {
                continue;
            }

            if (array_map('strtolower', $index['columns']) === [strtolower($column)]) {
                return true;
            }
        }

        return false;
    }
};
