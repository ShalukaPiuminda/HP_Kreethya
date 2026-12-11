<?php

namespace Tests\Feature;

use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\Item;
use App\Models\Role;
use App\Models\Store;
use App\Models\TItemMovement;
use App\Models\Supplier;
use App\Models\TAccountTran;
use App\Models\User;
use App\Services\AccountingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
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

    public function test_bulk_import_creates_customers_then_balances_by_nic(): void
    {
        $customers = "name,nic,phone,address\nKamal Fernando,851234567V,0771112223,Galle\nNimali Jayasinghe,199012345678,0712223334,Matara\n";
        $this->post('/api/v1/opening-balances/import/customers', [
            'file' => UploadedFile::fake()->createWithContent('customers.csv', $customers),
        ], ['Accept' => 'application/json'])->assertCreated()->assertJsonPath('data.imported', 2);

        $balances = "customer_nic,reference_no,invoice_date,amount\n851234567V,OLD-1,2026-12-01,12000\n199012345678,OLD-2,2026-12-01,8000\n";
        $this->post('/api/v1/opening-balances/import/customer_balances', [
            'file' => UploadedFile::fake()->createWithContent('balances.csv', $balances),
        ], ['Accept' => 'application/json'])->assertCreated();

        $this->assertSame(20000.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->getJson('/api/v1/opening-balances/summary')->assertJsonPath('data.customers.count', 2);

        $this->get('/api/v1/opening-balances/import/customer_balances/template')
            ->assertOk()
            ->assertSee('customer_code,customer_nic,reference_no,invoice_date,due_date,amount,note', false);
    }

    public function test_bulk_import_saves_nothing_when_any_row_fails(): void
    {
        $file = "customer_nic,invoice_date,amount\n901234567V,2026-12-01,5000\n000000000V,2026-12-01,7000\n901234567V,2026-12-01,-3\n";

        $response = $this->post('/api/v1/opening-balances/import/customer_balances', [
            'file' => UploadedFile::fake()->createWithContent('balances.csv', $file),
        ], ['Accept' => 'application/json'])->assertStatus(422);

        $this->assertSame([3, 4], array_column($response->json('row_errors'), 'row'));
        $this->assertSame(0.0, $this->balance(AccountingService::ACCOUNTS_RECEIVABLE));
        $this->assertDatabaseCount('t_invoice_sums', 0);
    }

    public function test_opening_balance_rejects_unknown_customer_and_future_date(): void
    {
        $this->postJson('/api/v1/opening-balances/customers', [
            'customer_code' => 'NOPE', 'invoice_date' => now()->addDays(3)->format('Y-m-d'), 'amount' => 100,
        ])->assertStatus(422)->assertJsonValidationErrors(['customer_code', 'invoice_date']);
    }
}
