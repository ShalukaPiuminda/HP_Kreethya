<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

/**
 * Third index pass (performance audit, Dec 2026).
 *
 * Adds indexes for queries that had none to use:
 *  - stock in hand / inventory: serial balances grouped by item, store, serial,
 *    covering qun_in/qun_out so the sums read only the index
 *  - trial balance (every dashboard load): GL totals per account up to a date,
 *    covering the amounts
 *  - activity log filters (user, module), SMS log date filters and the arrears
 *    "already messaged" check, warranty claim dates, return lists by date,
 *    seizure lists by branch + status
 *
 * Then drops indexes that only add write cost: each is dropped only when another
 * index on the table starts with the same columns (checked at run time, so a
 * foreign key always keeps an index), or, for single-column status/type flags,
 * when a composite index above replaces it.
 */
return new class extends Migration
{
    /** @var array<int, array{0: string, 1: array<int, string>, 2: string}> */
    private array $indexes = [
        ['t_item_serial_movements', ['bc', 'item_code', 'store_id', 'item_serial_no', 'qun_in', 'qun_out'], 'idx_serial_bc_item_store_serial'],
        ['t_account_trans', ['BC', 'Ddate', 'AccCode', 'dr_amount', 'cr_amount'], 'idx_ledger_bc_date_account'],
        ['activity_logs', ['user_id'], 'idx_activity_logs_user'],
        ['activity_logs', ['module'], 'idx_activity_logs_module'],
        ['sms_logs', ['BC', 'created_at'], 'idx_sms_logs_bc_created'],
        ['sms_logs', ['type', 'created_at'], 'idx_sms_logs_type_created'],
        ['warranty_claims', ['BC', 'claim_date'], 'idx_warranty_bc_claim_date'],
        ['t_sales_return_sums', ['BC', 'return_date'], 'idx_sales_return_bc_date'],
        ['t_purchase_return_sums', ['BC', 'return_date'], 'idx_purchase_return_bc_date'],
        ['t_hp_seizures', ['BC', 'status'], 'idx_hp_seizure_bc_status'],
    ];

    /**
     * Indexes whose columns are a leading part of another index on the same table.
     *
     * @var array<int, array{0: string, 1: string}>
     */
    private array $covered = [
        ['t_item_serial_movements', 'idx_serial_bc_item_store'],      // by idx_serial_bc_item_store_serial
        ['t_account_trans', 'idx_ledger_bc_date'],                    // by idx_ledger_bc_date_account
        ['sms_logs', 'sms_logs_bc_index'],                            // by idx_sms_logs_bc_created
        ['sms_logs', 'sms_logs_type_index'],                          // by idx_sms_logs_type_created
        ['t_sales_return_sums', 'idx_sales_return_bc'],               // by idx_sales_return_bc_date
        ['t_purchase_return_sums', 't_purchase_return_sums_bc_index'], // by idx_purchase_return_bc_date
        ['t_hp_seizures', 't_hp_seizures_bc_index'],                  // by idx_hp_seizure_bc_status
        ['t_service_invoices', 'idx_srv_invoice_ticket'],             // by UNIQUE idx_service_invoice_ticket_unique
        ['item_batches', 'idx_batch_no'],                             // by UNIQUE idx_batch_item_store
        ['t_instalments', 'idx_instalment_bc'],                       // by idx_hp_installment_status
        ['t_cus_cheques', 'idx_cus_chq_bc'],                          // by idx_cus_cheque_status_due
        ['t_sup_cheques', 'idx_sup_chq_bc'],                          // by idx_sup_cheque_status_release
        ['t_service_returns', 'idx_service_bc'],                      // by idx_service_status_date
    ];

    /**
     * Single-column flags with a handful of values; every query on them also
     * filters by branch (or, for sms_logs.status, by a date range), which the
     * composite indexes above serve.
     *
     * @var array<int, array{0: string, 1: string}>
     */
    private array $lowValue = [
        ['sms_logs', 'sms_logs_status_index'],
        ['t_hp_seizures', 't_hp_seizures_status_index'],
        ['t_supplier_payments', 't_supplier_payments_status_index'],
    ];

    public function up(): void
    {
        foreach ($this->indexes as [$table, $columns, $name]) {
            if ($this->canIndex($table, $columns) && ! Schema::hasIndex($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->index($columns, $name));
            }
        }

        foreach ($this->covered as [$table, $name]) {
            if ($this->isCovered($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->dropIndex($name));
            }
        }

        foreach ($this->lowValue as [$table, $name]) {
            if ($this->isDroppable($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->dropIndex($name));
            }
        }
    }

    public function down(): void
    {
        $restore = [
            ['t_item_serial_movements', ['bc', 'item_code', 'store_id'], 'idx_serial_bc_item_store'],
            ['t_account_trans', ['BC', 'Ddate'], 'idx_ledger_bc_date'],
            ['sms_logs', ['BC'], 'sms_logs_bc_index'],
            ['sms_logs', ['type'], 'sms_logs_type_index'],
            ['sms_logs', ['status'], 'sms_logs_status_index'],
            ['t_sales_return_sums', ['BC'], 'idx_sales_return_bc'],
            ['t_purchase_return_sums', ['BC'], 't_purchase_return_sums_bc_index'],
            ['t_hp_seizures', ['BC'], 't_hp_seizures_bc_index'],
            ['t_hp_seizures', ['status'], 't_hp_seizures_status_index'],
            ['t_service_invoices', ['ticket_no'], 'idx_srv_invoice_ticket'],
            ['item_batches', ['batch_no'], 'idx_batch_no'],
            ['t_instalments', ['BC'], 'idx_instalment_bc'],
            ['t_cus_cheques', ['BC'], 'idx_cus_chq_bc'],
            ['t_sup_cheques', ['BC'], 'idx_sup_chq_bc'],
            ['t_service_returns', ['BC'], 'idx_service_bc'],
            ['t_supplier_payments', ['status'], 't_supplier_payments_status_index'],
        ];

        foreach ($restore as [$table, $columns, $name]) {
            if ($this->canIndex($table, $columns) && ! Schema::hasIndex($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->index($columns, $name));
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

    /** True if $name exists, is a plain index, and another index starts with all of its columns. */
    private function isCovered(string $table, string $name): bool
    {
        $target = $this->droppableIndex($table, $name);
        if ($target === null) {
            return false;
        }

        $columns = array_map('strtolower', $target['columns']);
        foreach (Schema::getIndexes($table) as $index) {
            if ($index['name'] === $name) {
                continue;
            }
            $leading = array_slice(array_map('strtolower', $index['columns']), 0, count($columns));
            if ($leading === $columns) {
                return true;
            }
        }

        return false;
    }

    /**
     * True if $name is a plain index that may go. A column that is also a foreign
     * key keeps its index unless another index starts with that column.
     */
    private function isDroppable(string $table, string $name): bool
    {
        $target = $this->droppableIndex($table, $name);
        if ($target === null) {
            return false;
        }

        $first = strtolower($target['columns'][0] ?? '');
        foreach (Schema::getForeignKeys($table) as $foreignKey) {
            if (strtolower($foreignKey['columns'][0] ?? '') === $first) {
                return $this->isCovered($table, $name);
            }
        }

        return true;
    }

    /** @return array{name: string, columns: array<int, string>, unique: bool, primary: bool}|null */
    private function droppableIndex(string $table, string $name): ?array
    {
        if (! Schema::hasTable($table)) {
            return null;
        }

        foreach (Schema::getIndexes($table) as $index) {
            if ($index['name'] === $name) {
                return ($index['unique'] || $index['primary']) ? null : $index;
            }
        }

        return null;
    }
};
