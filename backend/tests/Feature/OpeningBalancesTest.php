<?php

namespace Tests\Feature;

use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\Item;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\Store;
use App\Models\TItemMovement;
use App\Models\Supplier;
use App\Models\TAccountTran;
use App\Models\User;
use App\Services\AccountingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OpeningBalancesTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);

        Customer::create([
            'Code' => 'CUST0001', 'name' => 'Old Customer', 'NIC' => '901234567V', 'phone' => '0771234567',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        Supplier::create([
            'Code' => 'SUP0001', 'name' => 'Old Supplier', 'phone' => '0112345678', 'address' => 'Kandy',
            'type' => 'normal', 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        Sanctum::actingAs($this->user);
    }

    private function balance(string $account): float
    {
        return round((float) TAccountTran::query()->where('AccCode', $account)->sum('dr_amount')
            - (float) TAccountTran::query()->where('AccCode', $account)->sum('cr_amount'), 2);
    }

    public function test_customer_opening_balance_posts_to_equity_and_is_settled_by_customer_payment(): void
    {
        $response = $this->postJson('/api/v1/opening-balances/customers', [
            'customer_code' => 'CUST0001',
            'reference_no' => 'OLD-INV-77',
            'invoice_date' => '2026-12-01',
            'due_date' => '2026-12-31',
            'amount' => 10000,
        ])->assertCreated();
        $number = $response->json('data.Invoice_no');

        $this->assertSame(10000.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->assertSame(-10000.0, $this->balance(AccountingService::OPENING_BALANCE_EQUITY));
        $this->assertSame(0.0, $this->balance(AccountingService::CASH));
        $this->assertDatabaseCount('t_item_movements', 0);

        $this->getJson('/api/v1/customer-payments/outstanding?customer_code=CUST0001')
            ->assertOk()
            ->assertJsonPath('data.total_outstanding', 10000)
            ->assertJsonPath('data.invoices.0.invoice_no', $number);

        // Opening balances are not sales: hidden from the invoice list.
        $this->getJson('/api/v1/sales-invoices')->assertOk()->assertJsonPath('meta.total', 0);

        $this->postJson('/api/v1/customer-payments', [
            'payment_date' => today()->format('Y-m-d'),
            'customer_code' => 'CUST0001',
            'payment_amount' => 4000,
            'cash_payment' => 4000,
            'allocations' => [['sales_invoice_no' => $number, 'amount' => 4000]],
        ])->assertCreated();

        $this->getJson('/api/v1/customer-payments/outstanding?customer_code=CUST0001')
            ->assertJsonPath('data.total_outstanding', 6000);
        $this->assertSame(6000.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));

        // Once paid against, it can no longer be voided.
        $id = $response->json('data.id');
        $this->deleteJson("/api/v1/opening-balances/customers/{$id}")->assertStatus(422);
    }

    public function test_supplier_opening_balance_posts_to_payables_and_is_settled_by_supplier_payment(): void
    {
        $response = $this->postJson('/api/v1/opening-balances/suppliers', [
            'supplier_code' => 'SUP0001',
            'reference_no' => 'SUP-BILL-9',
            'invoice_date' => '2026-12-01',
            'amount' => 25000,
        ])->assertCreated();
        $number = $response->json('data.Invoice_no');

        $this->assertSame(-25000.0, $this->balance(AccountingService::ACCOUNTS_PAYABLE));
        $this->assertSame(25000.0, $this->balance(AccountingService::OPENING_BALANCE_EQUITY));
        $this->assertDatabaseCount('t_item_movements', 0);

        $this->getJson('/api/v1/supplier-payments/outstanding?supplier_code=SUP0001')
            ->assertOk()
            ->assertJsonPath('data.total_outstanding', 25000);
        $this->getJson('/api/v1/purchase-receipts')->assertOk()->assertJsonPath('meta.total', 0);

        $this->postJson('/api/v1/supplier-payments', [
            'payment_date' => today()->format('Y-m-d'),
            'supplier_code' => 'SUP0001',
            'payment_amount' => 5000,
            'cash_payment' => 5000,
            'allocations' => [['purchase_invoice_no' => $number, 'amount' => 5000]],
        ])->assertCreated();

        $this->getJson('/api/v1/supplier-payments/outstanding?supplier_code=SUP0001')
            ->assertJsonPath('data.total_outstanding', 20000);
        $this->assertSame(-20000.0, $this->balance(AccountingService::ACCOUNTS_PAYABLE));
    }

    public function test_unpaid_opening_balance_can_be_voided_and_summary_reports_totals(): void
    {
        $id = $this->postJson('/api/v1/opening-balances/customers', [
            'customer_code' => 'CUST0001', 'invoice_date' => '2026-12-01', 'amount' => 1500,
        ])->assertCreated()->json('data.id');
        $this->postJson('/api/v1/opening-balances/suppliers', [
            'supplier_code' => 'SUP0001', 'invoice_date' => '2026-12-01', 'amount' => 700,
        ])->assertCreated();

        $this->getJson('/api/v1/opening-balances/summary')
            ->assertOk()
            ->assertJsonPath('data.customers.amount', 1500)
            ->assertJsonPath('data.suppliers.amount', 700)
            ->assertJsonPath('data.opening_balance_equity', 800)
            ->assertJsonPath('data.trial_balance.difference', 0);

        $this->deleteJson("/api/v1/opening-balances/customers/{$id}")->assertOk();

        $this->assertSame(0.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->getJson('/api/v1/customer-payments/outstanding?customer_code=CUST0001')
            ->assertJsonPath('data.total_outstanding', 0);
        $this->getJson('/api/v1/opening-balances/customers')->assertJsonPath('meta.total', 0);
    }

    private function bank(): array
    {
        $bank = BankDetail::create(['bank_name' => 'Main Bank', 'account_no' => '001-100', 'BC' => 'HQ', 'UID' => 'admin']);
        $branch = BankBranch::create(['bank_id' => $bank->id, 'branch_name' => 'Head Office', 'branch_code' => '001', 'BC' => 'HQ', 'UID' => 'admin']);

        return [$bank, $branch];
    }

    private function openingCheque(array $overrides = []): int
    {
        [$bank, $branch] = $this->bank();

        return $this->postJson('/api/v1/opening-balances/cheques', array_merge([
            'customer_code' => 'CUST0001',
            'bank_id' => $bank->id,
            'bank_branch_id' => $branch->id,
            'cheque_no' => '100200',
            'account_no' => '889900',
            'due_date' => now()->addDays(20)->format('Y-m-d'),
            'received_date' => today()->format('Y-m-d'),
            'amount' => 8000,
            'reference_no' => 'PDC-OLD-5',
        ], $overrides))->assertCreated()->json('data.id');
    }

    public function test_opening_cheque_sits_in_cheques_in_hand_and_passes_to_bank(): void
    {
        $id = $this->openingCheque();
        $bankId = BankDetail::query()->value('id');

        $this->assertSame(8000.0, $this->balance(AccountingService::CHEQUES_IN_HAND));
        $this->assertSame(-8000.0, $this->balance(AccountingService::OPENING_BALANCE_EQUITY));
        $this->assertSame(0.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));

        $this->getJson('/api/v1/opening-balances/cheques')
            ->assertOk()
            ->assertJsonPath('data.0.customer_name', 'Old Customer')
            ->assertJsonPath('data.0.status', 'pending');

        $this->postJson("/api/v1/cheques/customer/{$id}/pass", [
            'action_date' => today()->format('Y-m-d'),
            'bank_detail_id' => $bankId,
        ])->assertOk()->assertJsonPath('data.status', 'passed');

        $this->assertSame(0.0, $this->balance(AccountingService::CHEQUES_IN_HAND));
        $this->assertSame(8000.0, $this->balance(AccountingService::BANK));
        $this->deleteJson("/api/v1/opening-balances/cheques/{$id}")->assertStatus(422);
    }

    public function test_returned_opening_cheque_puts_the_amount_back_on_the_customer(): void
    {
        $id = $this->openingCheque();

        $this->postJson("/api/v1/cheques/customer/{$id}/return", [
            'action_date' => today()->format('Y-m-d'),
            'reason' => 'Insufficient funds',
        ])->assertOk()->assertJsonPath('data.status', 'returned');

        $this->assertSame(0.0, $this->balance(AccountingService::CHEQUES_IN_HAND));
        $this->assertSame(8000.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->getJson('/api/v1/customer-payments/outstanding?customer_code=CUST0001')
            ->assertJsonPath('data.total_outstanding', 8000);
    }

    public function test_pending_opening_cheque_can_be_voided(): void
    {
        $id = $this->openingCheque();
        $this->deleteJson("/api/v1/opening-balances/cheques/{$id}")->assertOk();
        $this->assertSame(0.0, $this->balance(AccountingService::CHEQUES_IN_HAND));
        $this->assertDatabaseCount('t_cus_cheques', 0);
    }

    public function test_opening_advance_credits_customer_without_receiving_money(): void
    {
        $id = $this->postJson('/api/v1/opening-balances/advances', [
            'customer_code' => 'CUST0001',
            'payment_date' => today()->format('Y-m-d'),
            'amount' => 3000,
            'reference_no' => 'OLD-ADV-1',
        ])->assertCreated()->json('data.id');

        $this->assertSame(-3000.0, $this->balance(AccountingService::CUSTOMER_ADVANCES));
        $this->assertSame(3000.0, $this->balance(AccountingService::OPENING_BALANCE_EQUITY));
        $this->assertSame(0.0, $this->balance(AccountingService::CASH));
        $this->assertSame(0.0, $this->balance(AccountingService::BANK));
        $this->assertSame('3000.00', (string) Customer::query()->where('Code', 'CUST0001')->value('advance_balance'));

        $this->getJson('/api/v1/opening-balances/summary')
            ->assertJsonPath('data.advances.count', 1)
            ->assertJsonPath('data.advances.remaining', 3000);

        $this->deleteJson("/api/v1/opening-balances/advances/{$id}")->assertOk();
        $this->assertSame(0.0, $this->balance(AccountingService::CUSTOMER_ADVANCES));
        $this->assertSame('0.00', (string) Customer::query()->where('Code', 'CUST0001')->value('advance_balance'));
    }

    public function test_bank_opening_balance_is_posted_to_the_ledger_and_reposted_on_change(): void
    {
        [$bank] = $this->bank();
        $date = today()->subDay()->format('Y-m-d');

        $this->putJson("/api/v1/opening-balances/banks/{$bank->id}", ['opening_balance' => 50000, 'opening_date' => $date])
            ->assertOk()
            ->assertJsonPath('data.0.in_ledger', true)
            ->assertJsonPath('data.0.ledger_amount', 50000);
        $this->assertSame(50000.0, $this->balance(AccountingService::BANK));

        // Correct it twice: only the live posting is reversed each time.
        $this->putJson("/api/v1/opening-balances/banks/{$bank->id}", ['opening_balance' => 0, 'opening_date' => $date])->assertOk();
        $this->assertSame(0.0, $this->balance(AccountingService::BANK));
        $this->putJson("/api/v1/opening-balances/banks/{$bank->id}", ['opening_balance' => 42000, 'opening_date' => $date])->assertOk();
        $this->assertSame(42000.0, $this->balance(AccountingService::BANK));
        $this->assertSame(-42000.0, $this->balance(AccountingService::OPENING_BALANCE_EQUITY));

        // The Banks page keeps the ledger in step as well.
        $this->putJson("/api/v1/banks/{$bank->id}", ['opening_balance' => 45000])->assertOk();
        $this->assertSame(45000.0, $this->balance(AccountingService::BANK));

        // Bank book and GL now agree.
        $this->getJson('/api/v1/opening-balances/summary')->assertJsonPath('data.trial_balance.difference', 0);
    }

    public function test_bank_opening_is_refused_when_chart_of_accounts_already_holds_one(): void
    {
        [$bank] = $this->bank();
        app(AccountingService::class)->postBalanced('OPENING_BALANCE', 'OB-1002', today()->format('Y-m-d'), AccountingService::BANK, AccountingService::OPENING_BALANCE_EQUITY, 1000, $this->user);

        $this->putJson("/api/v1/opening-balances/banks/{$bank->id}", ['opening_balance' => 500, 'opening_date' => today()->format('Y-m-d')])
            ->assertStatus(422)
            ->assertJsonValidationErrors('opening_balance');
    }

    public function test_first_day_close_opens_with_the_cash_ledger_balance(): void
    {
        app(AccountingService::class)->postBalanced('OPENING_BALANCE', 'OB-1001', today()->subDay()->format('Y-m-d'), AccountingService::CASH, AccountingService::OPENING_BALANCE_EQUITY, 50000, $this->user);

        $this->getJson('/api/v1/reports/day-end-preview?date='.today()->format('Y-m-d'))
            ->assertOk()
            ->assertJsonPath('data.opening_balance', 50000)
            ->assertJsonPath('data.expected_closing', 50000);
    }

    public function test_opening_stock_takes_the_old_cost_for_non_batch_items_and_is_dated_on_go_live(): void
    {
        $store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        Item::create([
            'item_code' => 'TV-32', 'item_description' => 'TV 32"', 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 1, 'standard_purchase_price' => 0, 'standard_sales_price' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $goLive = today()->subDays(2)->format('Y-m-d');

        $this->postJson('/api/v1/stock/receive', [
            'item_code' => 'TV-32', 'store_id' => $store->id, 'qty' => 3,
            'purchase_price' => 40000, 'sales_price' => 55000, 'opening_date' => $goLive,
        ])->assertCreated();

        $this->assertSame(120000.0, $this->balance(AccountingService::INVENTORY));
        $this->assertSame('40000.00', (string) Item::query()->where('item_code', 'TV-32')->value('standard_purchase_price'));
        $this->assertSame($goLive, substr((string) TAccountTran::query()->where('AccCode', AccountingService::INVENTORY)->value('Ddate'), 0, 10));
        $this->assertSame($goLive, substr((string) TItemMovement::query()->where('item_code', 'TV-32')->value('dDate'), 0, 10));

        // Once in stock, a different cost would revalue units already held: refused.
        $this->postJson('/api/v1/stock/receive', [
            'item_code' => 'TV-32', 'store_id' => $store->id, 'qty' => 1,
            'purchase_price' => 38000, 'sales_price' => 55000,
        ])->assertStatus(422)->assertJsonValidationErrors('purchase_price');
    }

    public function test_opening_seized_goods_go_into_stock_linked_to_the_old_agreement(): void
    {
        $store = Store::create(['name' => 'Seize Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        Item::create([
            'item_code' => 'FRIDGE', 'item_description' => 'Fridge', 'is_batch' => true, 'is_serialized' => true,
            'reorder_level' => 1, 'standard_purchase_price' => 0, 'standard_sales_price' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        $response = $this->postJson('/api/v1/opening-balances/seized', [
            'agreement_no' => 'OLD-AGR-55',
            'customer_code' => 'CUST0001',
            'seized_date' => today()->format('Y-m-d'),
            'store_id' => $store->id,
            'outstanding_at_seizure' => 90000,
            'items' => [[
                'item_code' => 'FRIDGE', 'qty' => 1, 'purchase_value' => 60000, 'resale_price' => 85000,
                'serial_numbers' => ['FR-001'],
            ]],
        ])->assertCreated();
        $id = $response->json('data.id');

        $this->assertSame(60000.0, $this->balance(AccountingService::INVENTORY));
        $this->assertSame(-60000.0, $this->balance(AccountingService::OPENING_BALANCE_EQUITY));
        $this->assertSame(0.0, $this->balance(AccountingService::HP_RECEIVABLE));

        // Listed under Seized Items with the old agreement number, in stock.
        $this->getJson('/api/v1/hp-seizures')
            ->assertOk()
            ->assertJsonPath('data.seized.0.agreement_no', 'OLD-AGR-55')
            ->assertJsonPath('data.seized.0.details.0.qty_in_stock', 1);

        $this->deleteJson("/api/v1/opening-balances/seized/{$id}")->assertOk();
        $this->assertSame(0.0, $this->balance(AccountingService::INVENTORY));
    }

    private function uploadDraft(string $type, string $csv): TestResponse
    {
        return $this->post("/api/v1/opening-balances/import/{$type}/draft", [
            'file' => UploadedFile::fake()->createWithContent("{$type}.csv", $csv),
        ], ['Accept' => 'application/json']);
    }

    private function publishDraft(string $type, array $draft): TestResponse
    {
        return $this->postJson("/api/v1/opening-balances/import/{$type}/draft/publish", [
            'draft_id' => $draft['id'],
            'rows' => $draft['rows'],
        ]);
    }

    private function draftPath(string $type, ?User $user = null): string
    {
        return 'opening-imports/'.($user ?? $this->user)->id."/{$type}.json";
    }

    public function test_bulk_import_is_reviewed_then_published_and_the_draft_file_is_deleted(): void
    {
        Storage::fake('local');
        $draft = $this->uploadDraft('customers', "name,nic,phone,address\nKamal Fernando,851234567V,0771112223,Galle\nNimali Jayasinghe,199012345678,0712223334,Matara\n")
            ->assertCreated()
            ->assertJsonPath('data.row_errors', [])
            ->json('data');

        // Uploading only writes the draft.
        $this->assertDatabaseCount('customers', 1);
        $this->assertStringNotContainsString('Kamal', DB::table('activity_logs')->get()->toJson());
        Storage::disk('local')->assertExists($this->draftPath('customers'));
        $types = collect($this->getJson('/api/v1/opening-balances/import-types')->json('data'));
        $this->assertSame(2, $types->firstWhere('type', 'customers')['draft']['rows']);

        $this->publishDraft('customers', $draft)->assertCreated()->assertJsonPath('data.imported', 2);
        $this->assertDatabaseCount('customers', 3);
        $this->assertStringContainsString('Kamal', DB::table('activity_logs')->get()->toJson());
        Storage::disk('local')->assertMissing($this->draftPath('customers'));

        // Publishing the same screen again adds nothing.
        $this->publishDraft('customers', $draft)->assertNotFound();
        $this->assertDatabaseCount('customers', 3);

        $balances = $this->uploadDraft('customer_balances', "customer_nic,reference_no,invoice_date,amount\n851234567V,OLD-1,2026-12-01,12000\n199012345678,OLD-2,2026-12-01,8000\n")
            ->assertCreated()->json('data');
        $this->assertSame(0.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->publishDraft('customer_balances', $balances)->assertCreated();
        $this->assertSame(20000.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->getJson('/api/v1/opening-balances/summary')->assertJsonPath('data.customers.count', 2);

        $this->get('/api/v1/opening-balances/import/customer_balances/template')
            ->assertOk()
            ->assertSee('customer_code,customer_nic,reference_no,invoice_date,due_date,amount,note', false);
    }

    public function test_bulk_import_rows_can_be_removed_and_added_before_publishing(): void
    {
        Storage::fake('local');
        $draft = $this->uploadDraft('customer_balances', "customer_nic,invoice_date,amount\n901234567V,2026-12-01,5000\n000000000V,2026-12-01,7000\n901234567V,2026-12-01,-3\n")
            ->assertCreated()->json('data');
        $this->assertSame([2, 3], array_column($draft['row_errors'], 'id'));
        $this->assertSame([2, 3, 4], array_column($draft['rows'], 'line'));

        // A row with a problem: nothing is saved and the draft stays.
        $this->publishDraft('customer_balances', $draft)
            ->assertStatus(422)
            ->assertJsonPath('data.row_errors.0.id', 2);
        $this->assertSame(0.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->assertDatabaseCount('t_invoice_sums', 0);
        Storage::disk('local')->assertExists($this->draftPath('customer_balances'));

        $this->putJson('/api/v1/opening-balances/import/customer_balances/draft', ['draft_id' => $draft['id'], 'rows' => [
            $draft['rows'][0],
            ['line' => null, 'values' => ['customer_code' => 'CUST0001', 'invoice_date' => '2026-12-02', 'amount' => '1500']],
            ['line' => null, 'values' => ['customer_code' => '', 'amount' => ' ']], // Blank: dropped.
        ]])
            ->assertOk()
            ->assertJsonCount(2, 'data.rows')
            ->assertJsonPath('data.row_errors', []);
        $this->assertDatabaseCount('t_invoice_sums', 0);

        $saved = $this->getJson('/api/v1/opening-balances/import/customer_balances/draft')->assertOk()->json('data');
        $this->publishDraft('customer_balances', $saved)->assertCreated()->assertJsonPath('data.imported', 2);
        $this->assertSame(6500.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        Storage::disk('local')->assertMissing($this->draftPath('customer_balances'));
    }

    public function test_bulk_import_draft_from_an_older_upload_cannot_be_published(): void
    {
        Storage::fake('local');
        $old = $this->uploadDraft('suppliers', "name\nFirst Supplier\n")->assertCreated()->json('data');
        $this->uploadDraft('suppliers', "name\nSecond Supplier\n")->assertCreated();

        $this->publishDraft('suppliers', $old)->assertStatus(409);
        $this->assertDatabaseCount('suppliers', 1);
    }

    public function test_bulk_import_draft_is_private_and_needs_only_create_permission(): void
    {
        Storage::fake('local');
        $this->uploadDraft('customer_balances', "customer_nic,invoice_date,amount\n901234567V,2026-12-01,5000\n")->assertCreated();

        $role = Role::create(['name' => 'Data Entry', 'description' => 'Imports only']);
        RolePermission::create([
            'role_id' => $role->id, 'module' => 'opening-balances',
            'can_create' => true, 'can_read' => true, 'can_update' => false, 'can_delete' => false,
            'BC' => 'HQ', 'UID' => 'system',
        ]);
        $clerk = User::create(['username' => 'clerk', 'email' => 'clerk@example.com', 'password' => 'password', 'role_id' => $role->id, 'BC' => 'HQ']);
        Sanctum::actingAs($clerk);
        $url = '/api/v1/opening-balances/import/customer_balances/draft';

        $this->getJson($url)->assertNotFound();
        $this->uploadDraft('customers', "name\nSomeone\n")->assertForbidden();

        $draft = $this->uploadDraft('customer_balances', "customer_nic,invoice_date,amount\n901234567V,2026-12-01,900\n")->assertCreated()->json('data');
        $this->putJson($url, ['draft_id' => $draft['id'], 'rows' => $draft['rows']])->assertOk();
        $this->deleteJson($url)->assertOk();

        Storage::disk('local')->assertMissing($this->draftPath('customer_balances', $clerk));
        Storage::disk('local')->assertExists($this->draftPath('customer_balances'));
        $this->assertDatabaseCount('t_invoice_sums', 0);
    }

    public function test_abandoned_bulk_import_drafts_are_pruned(): void
    {
        Storage::fake('local');
        $this->uploadDraft('suppliers', "name\nOld Draft\n")->assertCreated();
        $this->uploadDraft('customers', "name\nNew Draft\n")->assertCreated();
        touch(Storage::disk('local')->path($this->draftPath('suppliers')), now()->subDays(8)->getTimestamp());

        $this->artisan('opening-imports:prune')->assertSuccessful();

        Storage::disk('local')->assertMissing($this->draftPath('suppliers'));
        Storage::disk('local')->assertExists($this->draftPath('customers'));
    }

    public function test_opening_balance_rejects_unknown_customer_and_future_date(): void
    {
        $this->postJson('/api/v1/opening-balances/customers', [
            'customer_code' => 'NOPE', 'invoice_date' => now()->addDays(3)->format('Y-m-d'), 'amount' => 100,
        ])->assertStatus(422)->assertJsonValidationErrors(['customer_code', 'invoice_date']);
    }
}
