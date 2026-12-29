<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\DayEndBalance;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\Store;
use App\Models\User;
use App\Services\AccountingService;
use App\Services\ActivityLogger;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SalesInvoiceEditTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private Customer $customer;
    private Store $store;
    private Item $item;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::SALES_INVOICE_EDIT);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUST0001', 'name' => 'Test Customer', 'NIC' => '901234567V', 'phone' => '0771234567',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'ITM-BATCH', 'item_description' => 'Batch Television', 'is_batch' => true,
            'is_serialized' => false, 'reorder_level' => 1, 'standard_purchase_price' => 0,
            'standard_sales_price' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        foreach ([['SALE-BATCH', 350, 500], ['SALE-BATCH-2', 450, 700]] as [$batchNo, $cost, $price]) {
            ItemBatch::create([
                'batch_no' => $batchNo, 'item_code' => $this->item->item_code, 'store_id' => $this->store->id,
                'purchase_price' => $cost, 'sales_price' => $price, 'qty_in_hand' => 5, 'BC' => 'HQ', 'UID' => 'admin',
            ]);
        }

        Sanctum::actingAs($this->admin);
    }

    public function test_edit_reverses_and_reposts_stock_advance_and_books_under_the_same_number(): void
    {
        $this->postJson('/api/v1/customer-advances', [
            'payment_date' => '2026-06-14', 'customer_code' => $this->customer->Code, 'amount' => 500, 'cash_payment' => 500,
        ])->assertCreated();

        $invoice = $this->createInvoice(['advance_amount' => 300, 'cash_payment' => 200]);
        $invoiceId = $invoice->json('data.id');
        $invoiceNo = $invoice->json('data.Invoice_no');

        $this->getJson("/api/v1/sales-invoices/{$invoiceId}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.can_edit', true)
            ->assertJsonPath('data.blockers', []);

        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload([
            'invoice_date' => '2026-06-15',
            'cash_payment' => 1000,
            'items' => [['item_code' => $this->item->item_code, 'batch_no' => 'SALE-BATCH-2', 'qty' => 3]],
            'reason' => 'Wrong batch and quantity',
        ]))->assertOk()
            ->assertJsonPath('data.Invoice_no', $invoiceNo)
            ->assertJsonPath('data.Invoice_date', '2026-06-15')
            ->assertJsonPath('data.Net_Amount', '2100.00')
            ->assertJsonPath('data.advance_applied', '0.00')
            ->assertJsonPath('data.Credite', '1100.00')
            ->assertJsonPath('data.edit_count', 1)
            ->assertJsonCount(1, 'data.details');

        $this->assertSame(5, (int) ItemBatch::where('batch_no', 'SALE-BATCH')->value('qty_in_hand'));
        $this->assertSame(2, (int) ItemBatch::where('batch_no', 'SALE-BATCH-2')->value('qty_in_hand'));
        $this->assertEquals(500, (float) $this->customer->fresh()->advance_balance);
        $this->assertSame(0, DB::table('t_customer_advance_allocations')->count());

        // Every account nets to what a fresh invoice for the new version would post.
        $this->assertEqualsWithDelta(1100, $this->glNet(AccountingService::ACCOUNTS_RECEIVABLE), 0.001);
        $this->assertEqualsWithDelta(-2100, $this->glNet(AccountingService::SALES_INCOME), 0.001);
        $this->assertEqualsWithDelta(1500, $this->glNet(AccountingService::CASH), 0.001);
        $this->assertEqualsWithDelta(-500, $this->glNet(AccountingService::CUSTOMER_ADVANCES), 0.001);
        $this->assertBooksBalance();
        // Advance 500 cr, invoice 2100 dr, paid 1000 cr.
        $this->assertEqualsWithDelta(600, $this->customerLedgerNet(), 0.001);
        $this->assertDatabaseHas('t_account_trans', ['trance_type' => 'SALES_INVOICE', 'trance_no' => $invoiceNo.'-E1', 'Ddate' => '2026-06-15']);
        $this->assertDatabaseHas('t_account_trans', ['trance_type' => 'SALES_INVOICE_EDIT_REV', 'trance_no' => $invoiceNo.'-R1', 'Ddate' => '2026-06-14']);

        // A second edit reverses only the first edit's postings.
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload([
            'cash_payment' => 500,
            'items' => [['item_code' => $this->item->item_code, 'batch_no' => 'SALE-BATCH', 'qty' => 1]],
            'reason' => 'Customer took one unit',
        ]))->assertOk()
            ->assertJsonPath('data.Net_Amount', '500.00')
            ->assertJsonPath('data.payment_status', 'paid')
            ->assertJsonPath('data.edit_count', 2);

        $this->assertSame(4, (int) ItemBatch::where('batch_no', 'SALE-BATCH')->value('qty_in_hand'));
        $this->assertSame(5, (int) ItemBatch::where('batch_no', 'SALE-BATCH-2')->value('qty_in_hand'));
        $this->assertEqualsWithDelta(0, $this->glNet(AccountingService::ACCOUNTS_RECEIVABLE), 0.001);
        $this->assertEqualsWithDelta(-500, $this->glNet(AccountingService::SALES_INCOME), 0.001);
        $this->assertBooksBalance();
        $this->assertEqualsWithDelta(-500, $this->customerLedgerNet(), 0.001);

        app(ActivityLogger::class)->flush();
        $this->assertSame(2, DB::table('activity_logs')->where('event', 'invoice_edited')->count());
    }

    public function test_editing_is_locked_until_the_developer_enables_the_feature(): void
    {
        $invoiceId = $this->createInvoice()->json('data.id');
        $this->disableFeatures(Features::SALES_INVOICE_EDIT);

        $this->getJson("/api/v1/sales-invoices/{$invoiceId}/edit-check")
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true);
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload(['reason' => 'fix']))
            ->assertForbidden();
    }

    public function test_edit_needs_the_permission_and_is_blocked_by_customer_payments(): void
    {
        $invoice = $this->createInvoice();
        $invoiceId = $invoice->json('data.id');
        $invoiceNo = $invoice->json('data.Invoice_no');

        $manager = $this->manager();
        Sanctum::actingAs($manager);
        $this->getJson("/api/v1/sales-invoices/{$invoiceId}/edit-check")->assertForbidden();
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload(['reason' => 'fix']))->assertForbidden();

        $this->grant($manager, 'sales-invoice-edit', ['can_update' => true]);
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload(['reason' => 'Correct qty']))
            ->assertOk()
            ->assertJsonPath('data.edit_count', 1);

        $this->postJson('/api/v1/customer-payments', [
            'payment_date' => '2026-06-16', 'customer_code' => $this->customer->Code, 'payment_amount' => 100,
            'cash_payment' => 100, 'allocations' => [['sales_invoice_no' => $invoiceNo, 'amount' => 100]],
        ])->assertCreated();

        $this->getJson("/api/v1/sales-invoices/{$invoiceId}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.can_edit', false)
            ->assertJsonPath('data.blockers.0', 'Customer payments were received against this invoice. Cancel them first.');
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload(['reason' => 'again']))
            ->assertStatus(422)
            ->assertJsonValidationErrors('invoice');
    }

    public function test_closed_day_invoice_can_only_be_edited_by_super_admin_with_override(): void
    {
        $invoice = $this->createInvoice(['cash_payment' => 500]);
        $invoiceId = $invoice->json('data.id');
        $invoiceNo = $invoice->json('data.Invoice_no');
        DayEndBalance::create([
            'BC' => 'HQ', 'close_date' => '2026-06-14', 'opening_balance' => 0, 'closing_balance' => 0,
            'counted_cash' => 0, 'variance' => 0, 'total_dr' => 0, 'total_cr' => 0, 'closed_by' => $this->admin->id,
        ]);
        $closedDayTotals = $this->glTotalsOn('2026-06-14');

        $manager = $this->manager();
        $this->grant($manager, 'sales-invoice-edit', ['can_update' => true]);
        Sanctum::actingAs($manager);
        $this->getJson("/api/v1/sales-invoices/{$invoiceId}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.day_closed', true)
            ->assertJsonPath('data.can_override_closed_day', false)
            ->assertJsonPath('data.can_edit', false);
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload(['reason' => 'fix', 'override_closed_day' => true]))
            ->assertStatus(422)
            ->assertJsonValidationErrors('day_closed');

        Sanctum::actingAs($this->admin);
        $this->getJson("/api/v1/sales-invoices/{$invoiceId}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.can_override_closed_day', true)
            ->assertJsonPath('data.can_edit', true);
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload(['reason' => 'fix']))
            ->assertStatus(422)
            ->assertJsonValidationErrors('day_closed');
        $this->putJson("/api/v1/sales-invoices/{$invoiceId}", $this->payload([
            'cash_payment' => 1000,
            'items' => [['item_code' => $this->item->item_code, 'batch_no' => 'SALE-BATCH', 'qty' => 2]],
            'reason' => 'Two units were sold',
            'override_closed_day' => true,
        ]))->assertOk()
            ->assertJsonPath('data.Invoice_date', '2026-06-14')
            ->assertJsonPath('data.Net_Amount', '1000.00');

        // The closed day's books are untouched; reversal and re-post land on today.
        $this->assertEquals($closedDayTotals, $this->glTotalsOn('2026-06-14'));
        $today = today()->format('Y-m-d');
        $this->assertDatabaseHas('t_account_trans', ['trance_type' => 'SALES_INVOICE_EDIT_REV', 'trance_no' => $invoiceNo.'-R1', 'Ddate' => $today]);
        $this->assertDatabaseHas('t_account_trans', ['trance_type' => 'SALES_INVOICE', 'trance_no' => $invoiceNo.'-E1', 'Ddate' => $today]);
        $this->assertBooksBalance();
    }

    private function createInvoice(array $overrides = [])
    {
        return $this->postJson('/api/v1/sales-invoices', $this->payload($overrides))->assertCreated();
    }

    private function payload(array $overrides = []): array
    {
        return array_merge([
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'items' => [['item_code' => $this->item->item_code, 'batch_no' => 'SALE-BATCH', 'qty' => 1]],
        ], $overrides);
    }

    private function manager(): User
    {
        $role = Role::create(['name' => 'Manager', 'description' => 'Manager']);
        $user = User::create([
            'username' => 'manager', 'email' => 'manager@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->grant($user, 'sales', ['can_read' => true, 'can_create' => true]);

        return $user;
    }

    private function grant(User $user, string $module, array $flags): void
    {
        RolePermission::updateOrCreate(
            ['role_id' => $user->role_id, 'module' => $module],
            array_merge(['can_read' => false, 'can_create' => false, 'can_update' => false, 'can_delete' => false], $flags, ['BC' => 'HQ', 'UID' => 'admin'])
        );
    }

    private function glNet(string $account): float
    {
        return (float) DB::table('t_account_trans')->where('AccCode', $account)->sum(DB::raw('dr_amount - cr_amount'));
    }

    private function glTotalsOn(string $date): array
    {
        return DB::table('t_account_trans')
            ->whereDate('Ddate', $date)
            ->selectRaw('AccCode, SUM(dr_amount) as dr, SUM(cr_amount) as cr')
            ->groupBy('AccCode')
            ->orderBy('AccCode')
            ->get()
            ->map(fn ($row) => [$row->AccCode, round((float) $row->dr, 2), round((float) $row->cr, 2)])
            ->all();
    }

    private function customerLedgerNet(): float
    {
        return (float) DB::table('t_customer_account_trances')
            ->where('customer_code', $this->customer->Code)
            ->sum(DB::raw('dr_amount - cr_amount'));
    }

    private function assertBooksBalance(): void
    {
        $this->assertEqualsWithDelta(
            (float) DB::table('t_account_trans')->sum('dr_amount'),
            (float) DB::table('t_account_trans')->sum('cr_amount'),
            0.001
        );
    }
}
