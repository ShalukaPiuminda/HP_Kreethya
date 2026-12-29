<?php

namespace Tests\Feature;

use App\Models\BranchDel;
use App\Models\Category;
use App\Models\Customer;
use App\Models\Item;
use App\Models\MArea;
use App\Models\Brand;
use App\Models\MRoute;
use App\Models\Role;
use App\Models\TInvoiceSum;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Items, customers and their masters are shared by all branches; stock, documents and balances are not.
 */
class SharedMasterDataTest extends TestCase
{
    use RefreshDatabase;

    private User $kandy;

    protected function setUp(): void
    {
        parent::setUp();
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        BranchDel::create(['bccode' => 'HQ', 'name' => 'Head Office']);
        BranchDel::create(['bccode' => 'KDY', 'name' => 'Kandy']);
        $this->kandy = User::create([
            'username' => 'kandy', 'email' => 'kandy@example.com', 'password' => 'password', 'role_id' => $role->id, 'BC' => 'KDY',
        ]);
        Sanctum::actingAs($this->kandy);
    }

    public function test_item_and_customer_created_in_hq_are_listed_and_editable_in_kandy(): void
    {
        $brand = Brand::create(['name' => 'Singer', 'BC' => 'HQ', 'UID' => 'hq']);
        $item = Item::create([
            'item_code' => 'ITEM-001', 'item_description' => 'Rice cooker', 'brand_id' => $brand->id, 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 1000, 'standard_sales_price' => 1500, 'BC' => 'HQ', 'UID' => 'hq',
        ]);
        $customer = Customer::create(['Code' => 'CUS-1', 'name' => 'Nimal', 'NIC' => '901234567V', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'hq']);

        $this->getJson('/api/v1/items')->assertOk()->assertJsonPath('data.0.item_code', 'ITEM-001');
        $this->getJson('/api/v1/brands')->assertOk()->assertJsonPath('data.0.name', 'Singer');
        $this->getJson("/api/v1/customers/{$customer->id}")->assertOk()->assertJsonPath('data.Code', 'CUS-1');
        $this->putJson("/api/v1/customers/{$customer->id}", ['phone' => '0771234567'])->assertOk();

        // The same NIC cannot be registered again in another branch: it is the same customer.
        $this->postJson('/api/v1/customers', ['name' => 'Nimal again', 'NIC' => '901234567V'])
            ->assertUnprocessable()->assertJsonValidationErrors('NIC');

        // A new item made in Kandy records Kandy as the creating branch and is visible everywhere.
        $created = $this->postJson('/api/v1/items', [
            'item_description' => 'Kettle', 'standard_purchase_price' => 500, 'standard_sales_price' => 800,
        ])->assertCreated()->json('data');
        $this->assertSame('KDY', Item::where('item_code', $created['item_code'])->value('BC'));
        $this->assertSame(1500.0, (float) $item->fresh()->standard_sales_price);
    }

    public function test_customer_outstanding_lists_dues_in_other_branches(): void
    {
        Customer::create(['Code' => 'CUS-1', 'name' => 'Nimal', 'NIC' => '901234567V', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'hq']);
        TInvoiceSum::create([
            'Invoice_no' => 'INV-HQ-1', 'Invoice_date' => '2026-12-01', 'customer_code' => 'CUS-1', 'Gross_Amount' => 5000, 'Discount' => 0, 'Net_Amount' => 5000,
            'paid_amount' => 1000, 'returned_amount' => 0, 'status' => 'posted', 'BC' => 'HQ', 'UID' => 'hq',
        ]);

        $this->getJson('/api/v1/customer-payments/outstanding?customer_code=CUS-1')
            ->assertOk()
            ->assertJsonPath('data.total_outstanding', 0)
            ->assertJsonPath('data.other_branches.0.BC', 'HQ')
            ->assertJsonPath('data.other_branches.0.branch_name', 'Head Office')
            ->assertJsonPath('data.other_branches.0.total_outstanding', 4000);
    }

    public function test_migration_merges_masters_that_two_branches_created_with_the_same_name(): void
    {
        $hqBrand = Brand::create(['name' => 'Singer', 'BC' => 'HQ', 'UID' => 'hq']);
        $kdyBrand = Brand::create(['name' => 'singer ', 'BC' => 'KDY', 'UID' => 'kdy']);
        $hqParent = Category::create(['name' => 'Kitchen', 'BC' => 'HQ', 'UID' => 'hq']);
        $kdyParent = Category::create(['name' => 'Kitchen', 'BC' => 'KDY', 'UID' => 'kdy']);
        $hqChild = Category::create(['name' => 'Cookers', 'parent_id' => $hqParent->id, 'BC' => 'HQ', 'UID' => 'hq']);
        $kdyChild = Category::create(['name' => 'Cookers', 'parent_id' => $kdyParent->id, 'BC' => 'KDY', 'UID' => 'kdy']);
        $area = MArea::create(['name' => 'Central', 'BC' => 'HQ', 'UID' => 'hq']);
        $hqRoute = MRoute::create(['name' => 'Route 1', 'area_id' => $area->id, 'BC' => 'HQ', 'UID' => 'hq']);
        $kdyRoute = MRoute::create(['name' => 'Route 1', 'area_id' => $area->id, 'BC' => 'KDY', 'UID' => 'kdy']);
        $item = Item::create([
            'item_code' => 'K-1', 'item_description' => 'Cooker', 'brand_id' => $kdyBrand->id, 'category_id' => $kdyChild->id,
            'is_batch' => false, 'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 1, 'standard_sales_price' => 2,
            'BC' => 'KDY', 'UID' => 'kdy',
        ]);
        $customer = Customer::create([
            'Code' => 'CUS-9', 'name' => 'Sunil', 'area_id' => $area->id, 'route_id' => $kdyRoute->id, 'advance_balance' => 0, 'BC' => 'KDY', 'UID' => 'kdy',
        ]);

        $migration = require database_path('migrations/2026_12_29_000002_share_master_data_across_branches.php');
        $merge = (new \ReflectionClass($migration))->getMethod('mergeCategories');
        $merge->invoke($migration);
        $other = (new \ReflectionClass($migration))->getMethod('merge');
        $other->invoke($migration, 'm_brands', ['name'], [['items', 'brand_id']]);
        $other->invoke($migration, 'm_routes', ['name', 'area_id'], [['customers', 'route_id']]);

        $item->refresh();
        $this->assertSame($hqBrand->id, $item->brand_id);
        $this->assertSame($hqChild->id, $item->category_id);
        $this->assertSame(2, Category::count());
        $this->assertSame(1, Brand::count());
        $this->assertSame($hqRoute->id, $customer->fresh()->route_id);
        $this->assertNull(DB::table('m_routes')->find($kdyRoute->id));
    }
}
