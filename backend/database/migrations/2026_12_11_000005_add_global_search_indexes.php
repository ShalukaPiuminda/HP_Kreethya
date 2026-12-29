<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

/**
 * Indexes for the universal search box (GET /v1/search). It matches phone,
 * NIC and reference numbers by prefix (LIKE 'q%'), which can use an index.
 * Document numbers and master codes are already UNIQUE (indexed), so only the
 * columns without one are added here. An index is skipped when any existing
 * index already starts with that column.
 */
return new class extends Migration
{
    /** @var array<int, array{0: string, 1: string, 2: string}> */
    private array $indexes = [
        ['customers', 'phone', 'idx_search_customer_phone'],
        ['customers', 'phone2', 'idx_search_customer_phone2'],
        ['m_guarantors', 'phone', 'idx_search_guarantor_phone'],
        ['suppliers', 'phone', 'idx_search_supplier_phone'],
        ['t_invoice_sums', 'Customer_NIC', 'idx_search_sales_nic'],
        ['t_invoice_sums', 'Customer_Phone', 'idx_search_sales_phone'],
        ['t_invoice_sums', 'reference_no', 'idx_search_sales_ref'],
        ['t_hire_purchase_sums', 'customer_nic', 'idx_search_hp_nic'],
        ['t_hire_purchase_sums', 'customer_phone', 'idx_search_hp_phone'],
        ['t_hire_purchase_sums', 'reference_no', 'idx_search_hp_ref'],
        ['t_purchases_sums', 'Ref_no', 'idx_search_purchase_ref'],
    ];

    public function up(): void
    {
        foreach ($this->indexes as [$table, $column, $name]) {
            if (! Schema::hasTable($table) || ! Schema::hasColumn($table, $column)) {
                continue;
            }
            if (Schema::hasIndex($table, $name) || $this->leadingIndexExists($table, $column)) {
                continue;
            }

            Schema::table($table, fn ($blueprint) => $blueprint->index($column, $name));
        }
    }

    public function down(): void
    {
        foreach ($this->indexes as [$table, , $name]) {
            if (Schema::hasTable($table) && Schema::hasIndex($table, $name)) {
                Schema::table($table, fn ($blueprint) => $blueprint->dropIndex($name));
            }
        }
    }

    private function leadingIndexExists(string $table, string $column): bool
    {
        foreach (Schema::getIndexes($table) as $index) {
            if (strtolower($index['columns'][0] ?? '') === strtolower($column)) {
                return true;
            }
        }

        return false;
    }
};
