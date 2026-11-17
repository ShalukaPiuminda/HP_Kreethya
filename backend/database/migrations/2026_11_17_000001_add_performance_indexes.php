<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

/**
 * Performance indexes for hot lookups: journal duplicate checks, customer
 * NIC-lock subqueries, installment aggregates, dashboard sums and the
 * per-day document number counters (BC + created_at).
 */
return new class extends Migration
{
    /** @var array<int, array{0: string, 1: array<int, string>, 2: string}> */
    private array $indexes = [
        ['t_account_trans', ['BC', 'trance_type', 'trance_no'], 'idx_ledger_bc_trance'],
        ['t_hire_purchase_sums', ['BC', 'customer_code'], 'idx_hp_bc_customer'],
        ['t_hire_purchase_sums', ['customer_nic'], 'idx_hp_customer_nic'],
        ['t_hire_purchase_sums', ['BC', 'created_at'], 'idx_hp_bc_created'],
        ['t_invoice_sums', ['BC', 'Customer_NIC'], 'idx_sales_bc_nic'],
        ['t_invoice_sums', ['BC', 'status'], 'idx_sales_bc_status'],
        ['t_instalments', ['BC', 'invoice_no', 'status'], 'idx_instalment_bc_invoice_status'],
        ['t_instalments', ['customer_code'], 'idx_instalment_customer'],
        ['t_hp_installment_payments', ['invoice_no'], 'idx_hp_payment_invoice'],
        ['t_hp_installment_payments', ['BC', 'created_at'], 'idx_hp_payment_bc_created'],
        ['t_service_customer_payments', ['BC', 'payment_date'], 'idx_srv_payment_bc_date'],
        ['t_service_invoices', ['BC'], 'idx_srv_invoice_bc'],
        ['t_service_dispatches', ['BC'], 'idx_srv_dispatch_bc'],
        ['t_item_serial_movements', ['bc', 'item_code', 'store_id'], 'idx_serial_bc_item_store'],
        ['t_item_movements', ['BC', 'trans_code', 'created_at'], 'idx_movement_bc_code_created'],
        ['t_invoice_deils', ['Item_code'], 'idx_invoice_detail_item'],
        ['t_sales_return_sums', ['invoice_no'], 'idx_sales_return_invoice'],
        ['t_hire_purchase_return_sums', ['invoice_no'], 'idx_hp_return_invoice'],
        ['t_hire_purchase_return_sums', ['bc', 'created_at'], 'idx_hp_return_bc_created'],
        ['t_hire_purchase_to_sales', ['BC', 'created_at'], 'idx_hp_conversion_bc_created'],
        ['t_payment_vouchers', ['BC', 'created_at'], 'idx_voucher_bc_created'],
        ['t_expenses', ['BC', 'created_at'], 'idx_expense_bc_created'],
        ['t_bank_entries', ['BC', 'created_at'], 'idx_bank_entry_bc_created'],
        ['warranty_claims', ['BC', 'created_at'], 'idx_warranty_bc_created'],
    ];

    public function up(): void
    {
        foreach ($this->indexes as [$table, $columns, $name]) {
            if (! $this->canIndex($table, $columns) || Schema::hasIndex($table, $name)) {
                continue;
            }

            Schema::table($table, fn ($blueprint) => $blueprint->index($columns, $name));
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
};
