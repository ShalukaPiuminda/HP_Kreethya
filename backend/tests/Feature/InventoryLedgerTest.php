<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\Role;
use App\Models\SalesReturnReason;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Services\AccountingService as A;
use App\Services\InventoryLedgerService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Perpetual inventory: every stock movement posts at cost, so GL Inventory equals the stock
 * valuation, GL Accounts Payable equals the supplier ledger and GL Receivable the customer ledger.
 */
class InventoryLedgerTest extends TestCase
{
    use RefreshDatabase;

    private Customer $customer;
    private Supplier $supplier;
    private Store $store;
    private Item $item;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::PURCHASE_RETURN, Features::SALES_INVOICE_EDIT);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUS-1', 'name' => 'Customer', 'NIC' => '901234567V', 'phone' => '0771234567',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->supplier = Supplier::create(['Code' => 'SUP-1', 'name' => 'Supplier', 'type' => 'normal', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'FAN', 'item_description' => 'Table Fan', 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 100, 'standard_sales_price' => 250, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        Sanctum::actingAs($admin);
    }

    /** Opening stock 2, GRN 10 (300 paid in cash), sell 3, return 1, return 2 to supplier, lose 1. */
    private function runFlow(): string
    {
        $this->postJson('/api/v1/stock/receive', [
            'item_code' => 'FAN', 'store_id' => $this->store->id, 'qty' => 2, 'purchase_price' => 100, 'sales_price' => 250,
        ])->assertCreated();

        $grn = $this->postJson('/api/v1/purchase-receipts', [
            'invoice_date' => '2026-06-10',
            'supplier_code' => $this->supplier->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 300,
            'items' => [['item_code' => 'FAN', 'qty' => 10, 'unit_price' => 100, 'sales_price' => 250]],
        ])->assertCreated()->json('data');

        $invoice = $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-06-11',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 750,
            'items' => [['item_code' => 'FAN', 'qty' => 3]],
        ])->assertCreated()->json('data');

        $reason = SalesReturnReason::create(['reason' => 'Faulty', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->postJson('/api/v1/sales-returns', [
            'return_date' => '2026-06-12',
            'invoice_no' => $invoice['Invoice_no'],
            'reason_id' => $reason->id,
            'refund_method' => 'cash',
            'items' => [['invoice_detail_id' => $invoice['details'][0]['id'], 'qty' => 1]],
        ])->assertCreated();

        $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-06-13',
            'grn_no' => $grn['Invoice_no'],
            'items' => [['purchase_detail_id' => $grn['details'][0]['id'], 'qty' => 2]],
        ])->assertCreated();

        $this->postJson('/api/v1/stock-adjustments', [
            'item_code' => 'FAN', 'store_id' => $this->store->id, 'current_qty' => 8, 'new_qty' => 7,
            'reason' => 'LOST', 'note' => 'Missing at count',
        ])->assertCreated();

        return $invoice['Invoice_no'];
    }

    private function net(string $code): float
    {
        return round((float) DB::table('t_account_trans')->where('AccCode', $code)->sum(DB::raw('dr_amount - cr_amount')), 2);
    }

    private function balances(): array
    {
        return collect([A::INVENTORY, A::ACCOUNTS_PAYABLE, A::ACCOUNTS_RECEIVABLE, A::CASH, A::COST_OF_SALES,
            A::STOCK_ADJUSTMENT, A::SALES_DISCOUNT, A::SALES_INCOME, A::OPENING_BALANCE_EQUITY])
            ->mapWithKeys(fn ($code) => [$code => $this->net($code)])
            ->all();
    }

    public function test_every_stock_movement_posts_at_cost_and_ledgers_agree(): void
    {
        $this->runFlow();

        // 7 units left at cost 100.
        $this->assertEqualsWithDelta(700, $this->net(A::INVENTORY), 0.001);
        $this->assertEqualsWithDelta(-200, $this->net(A::OPENING_BALANCE_EQUITY), 0.001);
        // Sold 3 at cost, 1 came back.
        $this->assertEqualsWithDelta(200, $this->net(A::COST_OF_SALES), 0.001);
        $this->assertEqualsWithDelta(100, $this->net(A::STOCK_ADJUSTMENT), 0.001);
        // GRN 1000 less 300 cash and 200 returned.
        $this->assertEqualsWithDelta(-500, $this->net(A::ACCOUNTS_PAYABLE), 0.001);
        $this->assertEqualsWithDelta(
            (float) DB::table('t_sup_purchase_trances')->sum(DB::raw('dr_amount - cr_amount')),
            $this->net(A::ACCOUNTS_PAYABLE),
            0.001
        );
        // Paid invoice, then a cash refund for the returned unit.
        $this->assertEqualsWithDelta(0, $this->net(A::ACCOUNTS_RECEIVABLE), 0.001);
        $this->assertEqualsWithDelta(
            (float) DB::table('t_customer_account_trances')->sum(DB::raw('dr_amount - cr_amount')),
            $this->net(A::ACCOUNTS_RECEIVABLE),
            0.001
        );
        $this->assertEqualsWithDelta(250, $this->net(A::SALES_DISCOUNT), 0.001);
        $this->assertEqualsWithDelta(-300 + 750 - 250, $this->net(A::CASH), 0.001);
        $this->assertEqualsWithDelta(
            (float) DB::table('t_account_trans')->sum('dr_amount'),
            (float) DB::table('t_account_trans')->sum('cr_amount'),
            0.001
        );

        // The balance sheet now carries the stock and still balances.
        $sheet = $this->getJson('/api/v1/reports/balance-sheet?as_of=2027-01-31')->assertOk()->json('data.totals');
        $this->assertEqualsWithDelta(0, $sheet['difference'], 0.001);
        $this->assertEqualsWithDelta(500, $sheet['liabilities'], 0.001);
    }

    public function test_invoice_edit_reverses_the_cost_of_the_old_version(): void
    {
        $invoice = $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-06-11', 'customer_code' => $this->customer->Code, 'store_id' => $this->store->id,
            'items' => [['item_code' => 'FAN', 'qty' => 1]],
        ]);
        // No stock yet: receive some first, then sell.
        $invoice->assertUnprocessable();
        $this->postJson('/api/v1/stock/receive', [
            'item_code' => 'FAN', 'store_id' => $this->store->id, 'qty' => 5, 'purchase_price' => 100, 'sales_price' => 250,
        ])->assertCreated();
        $id = $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-06-11', 'customer_code' => $this->customer->Code, 'store_id' => $this->store->id,
            'items' => [['item_code' => 'FAN', 'qty' => 3]],
        ])->assertCreated()->json('data.id');
        $this->assertEqualsWithDelta(300, $this->net(A::COST_OF_SALES), 0.001);

        $this->putJson("/api/v1/sales-invoices/{$id}", [
            'invoice_date' => '2026-06-11', 'customer_code' => $this->customer->Code, 'store_id' => $this->store->id,
            'items' => [['item_code' => 'FAN', 'qty' => 2]],
            'reason' => 'Customer took two',
        ])->assertOk();

        $this->assertEqualsWithDelta(200, $this->net(A::COST_OF_SALES), 0.001);
        $this->assertEqualsWithDelta(300, $this->net(A::INVENTORY), 0.001);
    }

    public function test_backfill_rebuilds_the_same_entries_once(): void
    {
        $this->runFlow();
        $expected = $this->balances();

        // Simulate documents saved before perpetual inventory.
        DB::table('t_account_trans')->whereIn('trance_type', [
            'PURCHASE', 'PURCHASE_PAYMENT', 'PURCHASE_RETURN', 'SALES_COGS', 'SALE_RETURN', 'SALE_RETURN_REFUND',
            'SALE_RETURN_COGS', 'STOCK_ADJUSTMENT', 'OPENING_STOCK',
        ])->delete();
        $this->assertNotEquals($expected, $this->balances());

        $migration = require database_path('migrations/2026_12_10_000007_backfill_inventory_gl.php');
        $migration->up();
        $migration->up();

        $this->assertEquals($expected, $this->balances());
        $this->assertSame(2, DB::table('t_account_trans')->where('trance_type', InventoryLedgerService::SALES_COGS)->count());
    }
}
