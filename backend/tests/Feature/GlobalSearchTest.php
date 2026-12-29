<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\Store;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class GlobalSearchTest extends TestCase
{
    use RefreshDatabase;

    private function actingAsAdmin(string $branch = 'HQ'): void
    {
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test admin']);
        Sanctum::actingAs(User::create([
            'username' => 'search-admin', 'email' => 'search@example.com',
            'password' => 'password', 'role_id' => $role->id, 'BC' => $branch,
        ]));
    }

    /** @param  array<int, string>  $modules */
    private function actingAsRole(array $modules): void
    {
        $role = Role::create(['name' => 'Cashier', 'description' => 'Limited']);
        foreach ($modules as $module) {
            RolePermission::create([
                'role_id' => $role->id, 'module' => $module, 'can_read' => true,
                'can_create' => false, 'can_update' => false, 'can_delete' => false, 'BC' => 'HQ', 'UID' => 'x',
            ]);
        }
        Sanctum::actingAs(User::create([
            'username' => 'cashier', 'email' => 'cashier@example.com',
            'password' => 'password', 'role_id' => $role->id, 'BC' => 'HQ',
        ]));
    }

    private function customer(string $code, string $name, string $nic, string $phone, string $branch = 'HQ'): void
    {
        Customer::create(['Code' => $code, 'name' => $name, 'NIC' => $nic, 'phone' => $phone, 'BC' => $branch, 'UID' => 'x']);
    }

    private function invoice(string $no, string $name, string $branch = 'HQ'): void
    {
        DB::table('t_invoice_sums')->insert([
            'Invoice_no' => $no, 'Invoice_date' => '2026-12-01', 'Customer_NIC' => '901234567V',
            'Customer_Name' => $name, 'Gross_Amount' => 1000, 'Net_Amount' => 1000, 'BC' => $branch, 'UID' => 'x',
        ]);
    }

    /** @return array<string, array<int, array<string, mixed>>> */
    private function search(string $q): array
    {
        $groups = $this->getJson('/api/v1/search?q='.urlencode($q))->assertOk()->json('data.groups');

        return collect($groups)->mapWithKeys(fn ($group) => [$group['key'] => $group['items']])->all();
    }

    public function test_finds_customers_by_code_nic_phone_and_name(): void
    {
        $this->actingAsAdmin();
        $this->customer('CUS-0101', 'Nimal Perera', '901234567V', '0771234567');

        foreach (['CUS-01', '9012345', '0771234', '+94 77 123 4567', 'perera'] as $q) {
            $results = $this->search($q);
            $this->assertSame('Nimal Perera', $results['customers'][0]['title'] ?? null, "query: {$q}");
            $this->assertSame('/dashboard/customers?q=CUS-0101', $results['customers'][0]['href']);
        }
    }

    public function test_finds_documents_items_and_serials(): void
    {
        $this->actingAsAdmin();
        $this->invoice('INV-00045', 'Kamal');
        $store = Store::create(['name' => 'Main', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'x']);
        Item::create([
            'item_code' => 'TV-55', 'item_description' => 'Samsung 55 inch TV', 'barcode' => '4800001',
            'is_batch' => true, 'is_serialized' => true, 'reorder_level' => 1,
            'standard_purchase_price' => 0, 'standard_sales_price' => 150000, 'BC' => 'HQ', 'UID' => 'x',
        ]);
        DB::table('t_item_serial_movements')->insert([
            ['trans_no' => 'G1', 'trans_code' => 'GRN', 'item_code' => 'TV-55', 'item_description' => 'Samsung 55 inch TV',
                'item_serial_no' => 'SN-ABC-1', 'qun_in' => 1, 'qun_out' => 0, 'store_id' => $store->id, 'dDate' => '2026-12-01', 'bc' => 'HQ', 'UID' => 'x'],
            ['trans_no' => 'S1', 'trans_code' => 'SALE', 'item_code' => 'TV-55', 'item_description' => 'Samsung 55 inch TV',
                'item_serial_no' => 'SN-ABC-1', 'qun_in' => 0, 'qun_out' => 1, 'store_id' => $store->id, 'dDate' => '2026-12-02', 'bc' => 'HQ', 'UID' => 'x'],
        ]);

        $this->assertSame('INV-00045', $this->search('INV-000')['sales'][0]['title']);
        $this->assertSame('/dashboard/sales?q=INV-00045', $this->search('INV-000')['sales'][0]['href']);
        $this->assertSame('/dashboard/items?q=TV-55', $this->search('4800')['items'][0]['href']);
        $this->assertSame('Samsung 55 inch TV', $this->search('samsung')['items'][0]['title']);

        $serials = $this->search('SN-ABC')['serials'];
        $this->assertCount(1, $serials, 'Serial with several movements appears once.');
        $this->assertSame('/dashboard/warranty-lookup?serial=SN-ABC-1', $serials[0]['href']);
    }

    public function test_other_branch_documents_are_excluded_but_customers_are_shared(): void
    {
        $this->actingAsAdmin();
        $this->customer('CUS-0201', 'Local Person', '911111111V', '0711111111');
        $this->customer('CUS-0202', 'Remote Person', '922222222V', '0722222222', 'BR02');
        $this->invoice('INV-R-1', 'Remote', 'BR02');

        // Customers are shared by all branches; invoices belong to the branch that made them.
        $results = $this->search('Person');
        $this->assertCount(2, $results['customers']);
        $this->assertArrayNotHasKey('sales', $this->search('INV-R'));
    }

    public function test_groups_are_hidden_without_read_permission(): void
    {
        $this->actingAsRole(['customers']);
        $this->customer('CUS-0301', 'Shared Name', '933333333V', '0733333333');
        $this->invoice('INV-0301', 'Shared Name');

        $results = $this->search('Shared');
        $this->assertArrayHasKey('customers', $results);
        $this->assertArrayNotHasKey('sales', $results);
    }

    public function test_short_or_missing_query_is_rejected(): void
    {
        $this->actingAsAdmin();

        $this->getJson('/api/v1/search?q=a')->assertStatus(422);
        $this->getJson('/api/v1/search')->assertStatus(422);
    }
}
