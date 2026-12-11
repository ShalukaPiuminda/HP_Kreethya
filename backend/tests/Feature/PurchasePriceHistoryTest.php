<?php

namespace Tests\Feature;

use App\Models\Item;
use App\Models\Role;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PurchasePriceHistoryTest extends TestCase
{
    use RefreshDatabase;

    private Store $store;
    private Item $item;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);

        $user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);

        foreach ([['SUP0001', 'Alpha Traders'], ['SUP0002', 'Beta Imports']] as [$code, $name]) {
            Supplier::create([
                'Code' => $code,
                'name' => $name,
                'phone' => '0112000000',
                'address' => 'Colombo',
                'type' => 'normal',
                'BC' => 'HQ',
                'UID' => 'admin',
            ]);
        }

        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);

        $this->item = Item::create([
            'item_code' => 'ITM-TV',
            'item_description' => 'Television',
            'is_batch' => false,
            'is_serialized' => false,
            'reorder_level' => 1,
            'standard_purchase_price' => 0,
            'standard_sales_price' => 0,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        Sanctum::actingAs($user);
    }

    private function receive(string $date, string $supplier, int $qty, float $price, array $extra = []): void
    {
        $this->postJson('/api/v1/purchase-receipts', [
            'invoice_date' => $date,
            'reference_no' => 'REF-'.$date.'-'.$supplier,
            'supplier_code' => $supplier,
            'store_id' => $this->store->id,
            'items' => [array_merge([
                'item_code' => $this->item->item_code,
                'qty' => $qty,
                'unit_price' => $price,
                'sales_price' => $price * 1.5,
            ], $extra)],
        ])->assertCreated();
    }

    public function test_history_lists_grn_lines_newest_first_with_supplier_and_effective_cost(): void
    {
        $this->receive('2026-11-01', 'SUP0001', 2, 1000);
        $this->receive('2026-12-01', 'SUP0002', 4, 1100, ['free_qty' => 1, 'discount' => 400]);

        $response = $this->getJson('/api/v1/items/ITM-TV/purchase-price-history')->assertOk();

        $rows = $response->json('data');
        $this->assertCount(2, $rows);
        $this->assertSame('2026-12-01', substr($rows[0]['date'], 0, 10));
        $this->assertSame('SUP0002', $rows[0]['supplier_code']);
        $this->assertSame('Beta Imports', $rows[0]['supplier_name']);
        $this->assertEquals(1100, $rows[0]['unit_price']);
        // (4 * 1100 - 400) / (4 + 1 free)
        $this->assertEquals(800, $rows[0]['effective_unit_cost']);
        $this->assertSame('SUP0001', $rows[1]['supplier_code']);
    }

    public function test_summary_computes_last_change_and_weighted_average(): void
    {
        $this->receive('2026-11-01', 'SUP0001', 2, 1000);
        $this->receive('2026-12-01', 'SUP0002', 4, 1100);

        $this->getJson('/api/v1/items/ITM-TV/purchase-price-summary')
            ->assertOk()
            ->assertJsonPath('data.purchase_count', 2)
            ->assertJsonPath('data.total_qty', 6)
            ->assertJsonPath('data.last_supplier_code', 'SUP0002')
            ->assertJsonPath('data.change_pct', 10)
            ->assertJsonPath('data.min_price', 1000)
            ->assertJsonPath('data.max_price', 1100)
            // (2*1000 + 4*1100) / 6
            ->assertJsonPath('data.avg_price', 1066.67)
            ->assertJsonPath('data.by_supplier.0.supplier_code', 'SUP0001');
    }

    public function test_filters_and_branch_scoping(): void
    {
        $this->receive('2026-11-01', 'SUP0001', 2, 1000);
        $this->receive('2026-12-01', 'SUP0002', 4, 1100);

        $this->getJson('/api/v1/items/ITM-TV/purchase-price-history?supplier_code=SUP0001')
            ->assertOk()
            ->assertJsonCount(1, 'data');

        $this->getJson('/api/v1/items/ITM-TV/purchase-price-history?date_from=2026-11-15&date_to=2026-12-31')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.supplier_code', 'SUP0002');

        $other = User::create([
            'username' => 'branch2',
            'email' => 'b2@example.com',
            'password' => 'password',
            'role_id' => Role::first()->id,
            'BC' => 'BR2',
        ]);
        Sanctum::actingAs($other);

        $this->getJson('/api/v1/items/ITM-TV/purchase-price-history')->assertOk()->assertJsonCount(0, 'data');
        $this->getJson('/api/v1/items/ITM-TV/purchase-price-summary')
            ->assertOk()
            ->assertJsonPath('data.purchase_count', 0)
            ->assertJsonPath('data.last_price', null);
    }
}
