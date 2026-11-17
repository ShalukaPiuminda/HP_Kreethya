<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Role;
use App\Models\Store;
use App\Models\User;
use App\Services\ActivityLogger;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ActivityLogTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test admin']);
        $this->admin = User::create([
            'username' => 'audit-admin', 'email' => 'audit@example.com',
            'password' => 'password', 'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        app(ActivityLogger::class)->flush();
        DB::table('activity_logs')->delete();
        Sanctum::actingAs($this->admin);
    }

    private function logs(string $type)
    {
        return DB::table('activity_logs')->where('subject_type', $type)->orderBy('id')->get();
    }

    public function test_create_and_update_are_logged_with_user_branch_and_only_changed_fields(): void
    {
        $id = $this->postJson('/api/v1/customers', ['name' => 'Audit Customer', 'phone' => '0771234567'])
            ->assertSuccessful()->json('data.id');
        $this->putJson("/api/v1/customers/{$id}", ['name' => 'Renamed Customer'])->assertSuccessful();

        $rows = $this->logs('Customer');
        $created = $rows->firstWhere('event', 'created');
        $this->assertNotNull($created);
        $this->assertSame('customers', $created->module);
        $this->assertSame('audit-admin', $created->username);
        $this->assertSame('HQ', $created->BC);
        $this->assertSame((string) $id, $created->subject_id);

        $updated = $rows->firstWhere('event', 'updated');
        $this->assertNotNull($updated);
        $changes = json_decode($updated->changes, true);
        $this->assertSame(['name' => 'Renamed Customer'], $changes['new']);
        $this->assertSame(['name' => 'Audit Customer'], $changes['old']);
    }

    public function test_nothing_is_written_until_flush_and_rolled_back_saves_are_not_logged(): void
    {
        $logger = app(ActivityLogger::class);

        Customer::create(['Code' => 'C-KEEP', 'name' => 'Kept', 'BC' => 'HQ', 'UID' => 'x']);
        $this->assertSame(0, DB::table('activity_logs')->count(), 'must not hit the DB during the request');
        $this->assertCount(1, $logger->pending());

        try {
            DB::transaction(function () {
                Customer::create(['Code' => 'C-ROLL', 'name' => 'Rolled back', 'BC' => 'HQ', 'UID' => 'x']);
                throw new \RuntimeException('boom');
            });
        } catch (\RuntimeException) {
        }

        $logger->flush();
        $this->assertSame(['C-KEEP'], $this->logs('Customer')->pluck('subject_label')->all());
    }

    public function test_invoice_save_logs_the_header_not_each_line(): void
    {
        $store = Store::create(['name' => 'Main', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'x']);
        $customer = Customer::create(['Code' => 'CUST01', 'name' => 'Buyer', 'NIC' => '901234567V', 'BC' => 'HQ', 'UID' => 'x']);
        $item = Item::create([
            'item_code' => 'ITM1', 'item_description' => 'TV', 'is_batch' => true, 'is_serialized' => false,
            'reorder_level' => 1, 'standard_purchase_price' => 0, 'standard_sales_price' => 0, 'BC' => 'HQ', 'UID' => 'x',
        ]);
        ItemBatch::create([
            'batch_no' => 'B1', 'item_code' => 'ITM1', 'store_id' => $store->id, 'purchase_price' => 100,
            'sales_price' => 150, 'qty_in_hand' => 10, 'BC' => 'HQ', 'UID' => 'x',
        ]);

        $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-07-01', 'customer_code' => $customer->Code, 'store_id' => $store->id,
            'items' => [
                ['item_code' => $item->item_code, 'batch_no' => 'B1', 'qty' => 1],
                ['item_code' => $item->item_code, 'batch_no' => 'B1', 'qty' => 2],
                ['item_code' => $item->item_code, 'batch_no' => 'B1', 'qty' => 3],
            ],
        ])->assertCreated();

        $this->assertSame(1, $this->logs('TInvoiceSum')->where('event', 'created')->count());
        $this->assertSame(0, $this->logs('TInvoiceDeil')->count());
    }

    public function test_logging_failure_never_breaks_the_users_save(): void
    {
        Schema::drop('activity_logs');

        $this->postJson('/api/v1/customers', ['name' => 'Still saved'])->assertSuccessful();
        $this->assertTrue(Customer::where('name', 'Still saved')->exists());
    }

    public function test_without_logging_skips_entries(): void
    {
        app(ActivityLogger::class)->withoutLogging(fn () => Customer::create(['Code' => 'C-SEED', 'name' => 'Seed', 'BC' => 'HQ', 'UID' => 'x']));
        app(ActivityLogger::class)->flush();
        $this->assertSame(0, $this->logs('Customer')->count());
    }

    public function test_viewer_lists_filters_and_shows_details_for_super_admin_only(): void
    {
        $id = $this->postJson('/api/v1/customers', ['name' => 'Viewer Customer'])->assertSuccessful()->json('data.id');

        $list = $this->getJson('/api/v1/activity-logs?module=customers')->assertOk();
        $row = collect($list->json('data.items'))->firstWhere('subject_id', (string) $id);
        $this->assertNotNull($row);
        $this->assertArrayNotHasKey('changes', $row);
        $this->assertFalse($list->json('data.has_more'));

        $this->getJson("/api/v1/activity-logs/{$row['id']}")->assertOk()
            ->assertJsonPath('data.changes.new.name', 'Viewer Customer');
        $this->getJson('/api/v1/activity-logs/filters')->assertOk()->assertJsonFragment(['username' => 'audit-admin']);

        $clerkRole = Role::create(['name' => 'Clerk', 'description' => 'No admin']);
        Sanctum::actingAs(User::create([
            'username' => 'clerk', 'email' => 'clerk@example.com', 'password' => 'password',
            'role_id' => $clerkRole->id, 'BC' => 'HQ',
        ]));
        $this->getJson('/api/v1/activity-logs')->assertForbidden();
    }

    public function test_prune_command_removes_old_rows(): void
    {
        DB::table('activity_logs')->insert([
            ['event' => 'created', 'module' => 'x', 'created_at' => now()->subDays(400)],
            ['event' => 'created', 'module' => 'x', 'created_at' => now()->subDays(10)],
        ]);
        $this->artisan('activity-logs:prune', ['--days' => 365])->assertSuccessful();
        $this->assertSame(1, DB::table('activity_logs')->count());
    }
}
