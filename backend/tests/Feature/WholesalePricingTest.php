<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Role;
use App\Models\Store;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use App\Support\Features;
use Tests\TestCase;

class WholesalePricingTest extends TestCase
{
    use RefreshDatabase;

    private Customer $customer;
    private Store $store;
    private Item $item;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::WHOLESALE_PRICING);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        $user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);

        $this->customer = Customer::create([
            'Code' => 'CUST0001',
            'name' => 'Test Customer',
            'NIC' => '901234567V',
            'phone' => '0771234567',
            'address' => 'Colombo',
            'advance_balance' => 0,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);

        $this->item = Item::create([
            'item_code' => 'ITM-WS',
            'item_description' => 'Rice Bag',
            'is_batch' => true,
            'default_batch_price_mode' => 'batch',
            'is_serialized' => false,
            'reorder_level' => 0,
            'standard_purchase_price' => 0,
            'standard_sales_price' => 0,
            'wholesale_enabled' => true,
            'retail_max_qty' => 9,
            'wholesale_min_qty' => 10,
            'wholesale_min_price' => 80,
            'wholesale_max_price' => 90,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        ItemBatch::create([
            'batch_no' => 'B1',
            'item_code' => $this->item->item_code,
            'store_id' => $this->store->id,
            'purchase_price' => 70,
            'sales_price' => 100,
            'wholesale_price' => 85,
            'retail_max_qty' => 9,
            'wholesale_min_qty' => 10,
            'wholesale_min_price' => 80,
            'wholesale_max_price' => 90,
            'qty_in_hand' => 50,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        Sanctum::actingAs($user);
    }

    private function sell(array $line)
    {
        return $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-11-19',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 0,
            'items' => [array_merge(['item_code' => $this->item->item_code, 'batch_no' => 'B1'], $line)],
        ]);
    }

    public function test_wholesale_line_uses_batch_wholesale_price(): void
    {
        $this->sell(['qty' => 10, 'price_type' => 'wholesale'])->assertCreated();

        $this->assertDatabaseHas('t_invoice_deils', [
            'Item_code' => 'ITM-WS',
            'Unit_price' => 85,
            'price_type' => 'wholesale',
        ]);
    }

    public function test_retail_line_uses_batch_sales_price(): void
    {
        $this->sell(['qty' => 2])->assertCreated();

        $this->assertDatabaseHas('t_invoice_deils', [
            'Item_code' => 'ITM-WS',
            'Unit_price' => 100,
            'price_type' => 'retail',
        ]);
    }

    public function test_wholesale_quantity_below_minimum_is_rejected(): void
    {
        $this->sell(['qty' => 5, 'price_type' => 'wholesale'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.qty');
    }

    public function test_retail_quantity_above_maximum_is_rejected(): void
    {
        $this->sell(['qty' => 12, 'price_type' => 'retail'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.qty');
    }

    public function test_wholesale_price_outside_range_is_rejected(): void
    {
        ItemBatch::query()->where('batch_no', 'B1')->update(['wholesale_price' => 95]);

        $this->sell(['qty' => 10, 'price_type' => 'wholesale'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.unit_price');
    }

    public function test_items_without_wholesale_ignore_price_type(): void
    {
        $this->item->update(['wholesale_enabled' => false, 'retail_max_qty' => null, 'wholesale_min_qty' => null]);

        $this->sell(['qty' => 3, 'price_type' => 'wholesale'])->assertCreated();

        $this->assertDatabaseHas('t_invoice_deils', [
            'Item_code' => 'ITM-WS',
            'Unit_price' => 100,
            'price_type' => 'retail',
        ]);
    }

    public function test_item_api_validates_wholesale_settings(): void
    {
        $base = [
            'item_description' => 'Sugar',
            'is_batch' => false,
            'standard_purchase_price' => 50,
            'standard_sales_price' => 70,
            'wholesale_enabled' => true,
        ];

        $this->postJson('/api/v1/items', $base)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('standard_wholesale_price');

        $this->postJson('/api/v1/items', $base + [
            'standard_wholesale_price' => 60,
            'wholesale_min_price' => 62,
        ])->assertUnprocessable()->assertJsonValidationErrors('standard_wholesale_price');

        $this->postJson('/api/v1/items', $base + [
            'standard_wholesale_price' => 60,
            'wholesale_min_qty' => 10,
            'wholesale_max_qty' => 5,
        ])->assertUnprocessable()->assertJsonValidationErrors('wholesale_max_qty');

        $this->postJson('/api/v1/items', $base + [
            'standard_wholesale_price' => 60,
            'wholesale_min_qty' => 10,
            'sales_criteria_enabled' => true,
            'min_sales_qty' => 2,
        ])->assertCreated();

        $this->assertDatabaseHas('items', [
            'item_description' => 'Sugar',
            'wholesale_enabled' => true,
            'standard_wholesale_price' => 60,
            'wholesale_min_qty' => 10,
            'sales_criteria_enabled' => false,
            'min_sales_qty' => null,
        ]);
    }

    public function test_grn_requires_and_stores_batch_wholesale_price(): void
    {
        $supplier = \App\Models\Supplier::create([
            'Code' => 'SUP0001',
            'name' => 'Main Supplier',
            'phone' => '0112000000',
            'address' => 'Colombo',
            'type' => 'normal',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        $payload = fn (array $line) => [
            'invoice_date' => '2026-11-19',
            'supplier_code' => $supplier->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 0,
            'items' => [array_merge([
                'item_code' => $this->item->item_code,
                'qty' => 20,
                'unit_price' => 70,
                'sales_price' => 100,
                'batch_no' => 'B2',
            ], $line)],
        ];

        $this->postJson('/api/v1/purchase-receipts', $payload([]))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.wholesale_price');

        $this->postJson('/api/v1/purchase-receipts', $payload([
            'wholesale_price' => 82,
            'retail_min_qty' => 1,
            'retail_max_qty' => 9,
            'retail_min_price' => 90,
            'retail_max_price' => 110,
            'wholesale_min_qty' => 10,
            'wholesale_max_qty' => 20,
            'wholesale_min_price' => 80,
            'wholesale_max_price' => 90,
        ]))
            ->assertCreated();

        $this->assertDatabaseHas('item_batches', [
            'batch_no' => 'B2',
            'item_code' => $this->item->item_code,
            'sales_price' => 100,
            'wholesale_price' => 82,
        ]);

        $this->assertDatabaseHas('item_batches', [
            'batch_no' => 'B2',
            'retail_min_qty' => 1,
            'retail_max_qty' => 9,
            'retail_min_price' => 90,
            'retail_max_price' => 110,
            'wholesale_min_qty' => 10,
            'wholesale_max_qty' => 20,
            'wholesale_min_price' => 80,
            'wholesale_max_price' => 90,
        ]);
    }

    public function test_grn_defaults_batch_minimum_prices_to_entered_batch_prices(): void
    {
        $supplier = \App\Models\Supplier::create([
            'Code' => 'SUP0002',
            'name' => 'Default Supplier',
            'phone' => '0112000000',
            'address' => 'Colombo',
            'type' => 'normal',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        $this->postJson('/api/v1/purchase-receipts', [
            'invoice_date' => '2026-11-19',
            'supplier_code' => $supplier->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 0,
            'items' => [[
                'item_code' => $this->item->item_code,
                'qty' => 20,
                'unit_price' => 70,
                'sales_price' => 105,
                'wholesale_price' => 88,
                'batch_no' => 'B3',
            ]],
        ])->assertCreated();

        $this->assertDatabaseHas('item_batches', [
            'batch_no' => 'B3',
            'sales_price' => 105,
            'wholesale_price' => 88,
            'retail_min_price' => 105,
            'wholesale_min_price' => 88,
        ]);
    }

    public function test_item_api_accepts_and_updates_prices_inside_tier_ranges(): void
    {
        $this->putJson('/api/v1/items/'.$this->item->id, [
            'item_description' => 'Rice Bag',
            'is_batch' => false,
            'standard_purchase_price' => 50,
            'standard_sales_price' => 100,
            'wholesale_enabled' => true,
            'standard_wholesale_price' => 85.50,
            'retail_min_price' => 90,
            'retail_max_price' => 110,
            'wholesale_min_price' => 80,
            'wholesale_max_price' => 90,
        ])->assertOk();

        $this->assertDatabaseHas('items', [
            'id' => $this->item->id,
            'standard_sales_price' => 100,
            'standard_wholesale_price' => 85.50,
        ]);
    }

    public function test_disabling_wholesale_clears_its_settings(): void
    {
        $this->postJson('/api/v1/items', [
            'item_description' => 'Flour',
            'is_batch' => false,
            'standard_purchase_price' => 50,
            'standard_sales_price' => 70,
            'wholesale_enabled' => false,
            'standard_wholesale_price' => 60,
            'wholesale_min_qty' => 10,
        ])->assertCreated();

        $this->assertDatabaseHas('items', [
            'item_description' => 'Flour',
            'wholesale_enabled' => false,
            'standard_wholesale_price' => null,
            'wholesale_min_qty' => null,
        ]);
    }
}
