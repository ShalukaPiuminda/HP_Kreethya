<?php

namespace Tests\Feature;

use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\Store;
use App\Models\User;
use App\Services\StockService;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use App\Support\Features;
use Tests\TestCase;

class HirePurchaseWorkflowTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private MGuarantor $guarantor;
    private BankDetail $bank;
    private BankBranch $bankBranch;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(
            Features::SPLIT_DOWN_PAYMENT,
            Features::OPTIONAL_GUARANTORS,
            Features::PAID_INTEREST_ON_PAY_AT_ONCE,
            Features::CUSTOMERS_AS_GUARANTORS,
            Features::HP_MONTHLY_INTEREST,
            Features::INSTALLMENT_RECEIPTS,
            Features::CUSTOM_HP_SCHEME
        );

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUS-HP-1',
            'name' => 'HP Customer',
            'NIC' => '901111111V',
            'phone' => '0771111111',
            'address' => 'Colombo',
            'advance_balance' => 0,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-HP-1',
            'name' => 'Primary Guarantor',
            'NIC' => '882222222V',
            'phone' => '0772222222',
            'address' => 'Colombo',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        MSchema::create([
            'SchemaType' => 'HP-4',
            'DownpaymentPrecentage' => 20,
            'InstallmentRate' => 2.5, // monthly: 10% over 4 installments
            'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2,
            'PanaltyCharage' => 2.5,
            'GracePeriodDays' => 5,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        $this->store = Store::create([
            'name' => 'Main Store',
            'location' => 'HQ',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        $this->item = Item::create([
            'item_code' => 'HP-TV-1',
            'item_description' => 'Hire Purchase Television',
            'is_batch' => false,
            'is_serialized' => false,
            'reorder_level' => 0,
            'standard_purchase_price' => 70000,
            'standard_sales_price' => 100000,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        $this->bank = BankDetail::create([
            'bank_name' => 'Customer Bank',
            'account_no' => 'SOURCE-001',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        $this->bankBranch = BankBranch::create([
            'bank_id' => $this->bank->id,
            'branch_name' => 'Colombo',
            'branch_code' => 'COL-01',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock(
            'OPEN-HP',
            'OPENING',
            $this->item->item_code,
            null,
            $this->store->id,
            2,
            70000,
            100000,
            'HQ',
            'admin'
        );
        Sanctum::actingAs($this->user);
    }

    public function test_installments_are_rounded_up_to_whole_numbers(): void
    {
        // Raw HP amount = 80000 + 8000 interest + 1600 doc + 1001 transport = 90601
        // 90601 / 4 = 22650.25 -> rounded up to 22651, HP total 90604 (round-up 3.00)
        $agreement = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'transport' => 1001,
            'instalment_due_date' => 1,
            'items' => [
                ['item_code' => $this->item->item_code, 'qty' => 1],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.instalment', '22651.00')
            ->assertJsonPath('data.instalment_amount', '8003.00')
            ->assertJsonPath('data.due_amount', '90604.00')
            ->assertJsonPath('data.contract_amount', '110604.00')
            ->assertJsonCount(4, 'data.instalments');

        foreach ($agreement->json('data.instalments') as $instalment) {
            $this->assertSame(22651.0, (float) $instalment['base_amount']);
        }

        $this->assertSame(
            (float) \DB::table('t_account_trans')->sum('dr_amount'),
            (float) \DB::table('t_account_trans')->sum('cr_amount')
        );
    }

    public function test_agreement_uses_net_less_downpayment_and_supports_installment_and_conversion(): void
    {
        $agreement = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'transport' => 1000,
            'instalment_due_date' => 1,
            'items' => [
                [
                    'item_code' => $this->item->item_code,
                    'qty' => 1,
                ],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.net_amount', '100000.00')
            ->assertJsonPath('data.instalment_amount', '8000.00')
            ->assertJsonPath('data.document_charge', '1600.00')
            ->assertJsonPath('data.due_amount', '90600.00')
            ->assertJsonPath('data.contract_amount', '110600.00')
            ->assertJsonPath('data.outstanding_amount', '90600.00')
            ->assertJsonCount(4, 'data.instalments');

        $agreementId = $agreement->json('data.id');
        $firstInstallmentId = $agreement->json('data.instalments.0.id');

        $penalty = $this->getJson("/api/v1/installments/{$firstInstallmentId}?as_of=2026-03-05")
            ->assertOk()
            ->json('data.penalty.penalty_amount');
        $this->assertGreaterThan(0, $penalty);

        $firstBalance = (float) $agreement->json('data.instalments.0.balance_amount');
        $this->postJson("/api/v1/installments/{$firstInstallmentId}/pay", [
            'payment_date' => '2026-03-05',
            'amount' => $firstBalance + (float) $penalty,
            'payment_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.instalments.0.status', 'paid');

        $fresh = $this->getJson("/api/v1/hp/{$agreementId}")->assertOk();
        $outstanding = (float) $fresh->json('data.outstanding_amount');

        $this->postJson("/api/v1/hp/{$agreementId}/convert", [
            'conversion_date' => '2026-03-06',
            'amount' => $outstanding - 100,
            'discount' => 100,
            'payment_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.status', 'converted')
            ->assertJsonPath('data.outstanding_amount', '0.00');

        $this->assertDatabaseHas('t_item_movements', [
            'trans_code' => 'HP-SALE',
            'item_code' => $this->item->item_code,
            'qun_out' => 1,
        ]);
        $this->assertSame(
            (float) \DB::table('t_account_trans')->sum('dr_amount'),
            (float) \DB::table('t_account_trans')->sum('cr_amount')
        );
    }

    public function test_installment_list_filters_by_search_view_aging_and_returns_summary(): void
    {
        $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();

        // Due dates: 2026-02-01, 03-01, 04-01, 05-01. Three are overdue on 2026-04-10.
        Carbon::setTestNow('2026-04-10 10:00:00');

        $response = $this->getJson('/api/v1/hp/installments?status=unpaid&search=901111111V')
            ->assertOk()
            ->assertJsonPath('meta.total', 4)
            ->assertJsonPath('summary.count', 4)
            ->assertJsonPath('summary.overdue_count', 3)
            ->assertJsonPath('summary.overdue_agreements', 1)
            ->assertJsonPath('data.0.days_overdue', 68)
            ->assertJsonPath('data.0.sum.customer_phone', '0771111111');
        $this->assertGreaterThan(0, $response->json('data.0.estimated_penalty'));
        $this->assertEquals(0, $response->json('data.3.estimated_penalty'));

        $this->getJson('/api/v1/hp/installments?search=nobody-matches')
            ->assertOk()->assertJsonPath('meta.total', 0);
        $this->getJson('/api/v1/hp/installments?view=overdue')
            ->assertOk()->assertJsonPath('meta.total', 3);
        $this->getJson('/api/v1/hp/installments?view=upcoming')
            ->assertOk()->assertJsonPath('meta.total', 1);
        $this->getJson('/api/v1/hp/installments?view=month')
            ->assertOk()->assertJsonPath('data.0.instalment_date', '2026-04-01');
        $this->getJson('/api/v1/hp/installments?aging=61-90')
            ->assertOk()->assertJsonPath('meta.total', 1)->assertJsonPath('data.0.instalment_date', '2026-02-01');
        $this->getJson('/api/v1/hp/installments?aging=31-60')
            ->assertOk()->assertJsonPath('data.0.instalment_date', '2026-03-01');
        $this->getJson('/api/v1/hp/installments?aging=90%2B')
            ->assertOk()->assertJsonPath('meta.total', 0);
        $this->getJson('/api/v1/hp/installments?sort=instalment_date&direction=desc')
            ->assertOk()->assertJsonPath('data.0.instalment_date', '2026-05-01');
        $this->getJson('/api/v1/hp/installments?aging=bogus')->assertStatus(422);

        Carbon::setTestNow();
    }

    public function test_installments_grouped_by_agreement_with_statement_and_arrears_collection(): void
    {
        $created = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();
        $agreementId = $created->json('data.id');

        // Due dates: 2026-02-01, 03-01, 04-01, 05-01. Three are overdue on 2026-04-10.
        Carbon::setTestNow('2026-04-10 10:00:00');

        $row = $this->getJson('/api/v1/hp/installments/agreements?status=unpaid&search=901111111V')
            ->assertOk()
            ->assertJsonPath('meta.total', 1)
            ->assertJsonPath('summary.count', 1)
            ->assertJsonPath('summary.arrears_agreements', 1)
            ->assertJsonPath('data.0.id', $agreementId)
            ->assertJsonPath('data.0.instalment_count', 4)
            ->assertJsonPath('data.0.paid_count', 0)
            ->assertJsonPath('data.0.arrears_count', 3)
            ->assertJsonPath('data.0.next_due_date', '2026-02-01')
            ->assertJsonPath('data.0.days_overdue', 68)
            ->json('data.0');
        $this->assertEqualsWithDelta((float) $created->json('data.outstanding_amount'), $row['outstanding_total'], 0.01);
        $this->assertGreaterThan(0, $row['estimated_penalty']);
        $this->assertEqualsWithDelta($row['arrears_amount'] + $row['estimated_penalty'], $row['payable_now'], 0.01);

        // Aging uses the oldest unpaid installment (68 days), so the agreement sits in one bucket only.
        $this->getJson('/api/v1/hp/installments/agreements?aging=61-90')->assertOk()->assertJsonPath('meta.total', 1);
        $this->getJson('/api/v1/hp/installments/agreements?aging=31-60')->assertOk()->assertJsonPath('meta.total', 0);
        $this->getJson('/api/v1/hp/installments/agreements?view=upcoming')->assertOk()->assertJsonPath('meta.total', 1);
        $this->getJson('/api/v1/hp/installments/agreements?search=nobody-matches')->assertOk()->assertJsonPath('meta.total', 0);
        $this->getJson('/api/v1/hp/installments/agreements?sort=arrears_amount&direction=desc')->assertOk();
        $this->getJson('/api/v1/hp/installments/agreements?sort=bogus')->assertStatus(422);

        $statement = $this->getJson("/api/v1/hp/installments/agreements/{$agreementId}")
            ->assertOk()
            ->assertJsonCount(4, 'data.agreement.instalments')
            ->assertJsonPath('data.totals.instalment_count', 4)
            ->assertJsonPath('data.totals.arrears_count', 3)
            ->assertJsonPath('data.agreement.instalments.0.days_overdue', 68)
            ->assertJsonPath('data.agreement.instalments.3.estimated_penalty', 0)
            ->json('data.totals');
        $this->assertEqualsWithDelta($row['payable_now'], $statement['payable_now'], 0.01);
        $this->assertSame($row['next_instalment_id'], $statement['next_instalment_id']);

        // Payment numbers are sequenced off the DB clock, so stop faking "now" before posting.
        Carbon::setTestNow();

        // Collecting "payable now" (dated 2026-04-10) from the oldest installment clears exactly the arrears.
        $this->postJson("/api/v1/installments/{$statement['next_instalment_id']}/pay", [
            'payment_date' => '2026-04-10',
            'amount' => $statement['payable_now'],
            'payment_method' => 'cash',
        ])->assertOk();

        $this->getJson("/api/v1/hp/installments/agreements/{$agreementId}")
            ->assertOk()
            ->assertJsonPath('data.totals.paid_count', 3)
            ->assertJsonPath('data.totals.next_due_date', '2026-05-01');
    }

    public function test_opening_hire_purchase_imports_existing_installments_without_stock_dispatch(): void
    {
        $response = $this->postJson('/api/v1/hp/opening', [
            'invoice_date' => '2026-07-21',
            'opening_reference_no' => 'OLD-HP-009',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'opening_note' => 'Migrated from previous ledger.',
            'items' => [
                [
                    'item_code' => $this->item->item_code,
                    'qty' => 1,
                    'unit_price' => 100000,
                    'net_value' => 100000,
                ],
            ],
            'installments' => [
                [
                    'instalment_no' => 1,
                    'instalment_date' => '2026-06-21',
                    'base_amount' => 25000,
                    'amount_pay' => 25000,
                    'balance_amount' => 0,
                ],
                [
                    'instalment_no' => 2,
                    'instalment_date' => '2026-07-21',
                    'base_amount' => 25000,
                    'amount_pay' => 10000,
                    'balance_amount' => 15000,
                ],
                [
                    'instalment_no' => 3,
                    'instalment_date' => '2026-08-21',
                    'base_amount' => 25000,
                    'amount_pay' => 0,
                    'balance_amount' => 25000,
                ],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.is_opening', true)
            ->assertJsonPath('data.opening_reference_no', 'OLD-HP-009')
            ->assertJsonPath('data.contract_amount', '75000.00')
            ->assertJsonPath('data.paid_amount', '35000.00')
            ->assertJsonPath('data.outstanding_amount', '40000.00')
            ->assertJsonCount(3, 'data.instalments');

        $invoiceNo = $response->json('data.invoice_no');

        $this->assertDatabaseMissing('t_item_movements', [
            'trans_no' => $invoiceNo,
            'trans_code' => 'HP-SALE',
        ]);
        $this->assertDatabaseHas('t_customer_account_trances', [
            'no' => $invoiceNo,
            'trance_type' => 'HP_OPENING',
            'dr_amount' => 40000,
        ]);
        $this->assertSame(
            (float) \DB::table('t_account_trans')->sum('dr_amount'),
            (float) \DB::table('t_account_trans')->sum('cr_amount')
        );
    }

    public function test_generated_opening_hire_purchase_uses_scheme_terms_down_payment_and_penalty(): void
    {
        // HP-4: 20,000 down -> 80,000 principal + 8,000 interest + 1,600 doc charge = 4 x 22,400.
        // Paid 2 installments; installments 3 and 4 are overdue with 30,000 still in arrears.
        $response = $this->postJson('/api/v1/hp/opening', [
            'invoice_date' => '2026-03-10',
            'opening_date' => '2026-07-21',
            'down_payment' => 20000,
            'penalty_rate' => 3,
            'customer_code' => $this->customer->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'items' => [
                ['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 100000, 'net_value' => 100000],
            ],
            'installments' => [
                ['instalment_no' => 1, 'instalment_date' => '2026-04-10', 'base_amount' => 22400, 'amount_pay' => 22400, 'balance_amount' => 0],
                ['instalment_no' => 2, 'instalment_date' => '2026-05-10', 'base_amount' => 22400, 'amount_pay' => 22400, 'balance_amount' => 0],
                ['instalment_no' => 3, 'instalment_date' => '2026-06-10', 'base_amount' => 22400, 'amount_pay' => 14800, 'balance_amount' => 7600],
                ['instalment_no' => 4, 'instalment_date' => '2026-07-10', 'base_amount' => 22400, 'amount_pay' => 0, 'balance_amount' => 22400],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.is_opening', true)
            ->assertJsonPath('data.down_payment', '20000.00')
            ->assertJsonPath('data.instalment', '22400.00')
            ->assertJsonPath('data.instalment_amount', '8000.00')
            ->assertJsonPath('data.document_charge', '1600.00')
            ->assertJsonPath('data.contract_amount', '109600.00')
            ->assertJsonPath('data.paid_amount', '79600.00')
            ->assertJsonPath('data.outstanding_amount', '30000.00')
            ->assertJsonPath('data.instalment_due_date', 10)
            ->assertJsonCount(4, 'data.instalments');

        $this->assertEqualsWithDelta(3.0, (float) $response->json('data.penalty_rate'), 0.001);
        $this->assertDatabaseHas('t_customer_account_trances', [
            'no' => $response->json('data.invoice_no'),
            'trance_type' => 'HP_OPENING',
            'dr_amount' => 30000,
            'dDate' => '2026-07-21',
        ]);
    }

    public function test_opening_previous_penalty_is_collected_first_restored_on_cancel_and_can_be_waived(): void
    {
        $this->enableFeatures(Features::INSTALLMENT_CORRECTIONS);

        $agreement = $this->postJson('/api/v1/hp/opening', [
            'invoice_date' => '2026-07-21',
            'opening_date' => '2026-07-21',
            'previous_penalty' => 1500,
            'customer_code' => $this->customer->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 50000, 'net_value' => 50000]],
            'installments' => [
                ['instalment_no' => 1, 'instalment_date' => '2026-08-21', 'base_amount' => 25000, 'amount_pay' => 0, 'balance_amount' => 25000],
                ['instalment_no' => 2, 'instalment_date' => '2026-09-21', 'base_amount' => 25000, 'amount_pay' => 0, 'balance_amount' => 25000],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.opening_penalty', '1500.00')
            ->assertJsonPath('data.opening_penalty_balance', '1500.00')
            ->json('data');
        $firstId = $agreement['instalments'][0]['id'];

        $this->getJson("/api/v1/installments/{$firstId}")
            ->assertOk()
            ->assertJsonPath('data.previous_penalty', 1500);

        // 6,500 pays the 1,500 previous penalty first, then 5,000 principal.
        $receiptNo = $this->postJson("/api/v1/installments/{$firstId}/pay", [
            'payment_date' => '2026-07-25',
            'amount' => 6500,
            'payment_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.opening_penalty_balance', '0.00')
            ->assertJsonPath('data.outstanding_amount', '45000.00')
            ->json('data.receipt_no');
        $this->assertDatabaseHas('t_hp_installment_payments', [
            'collection_no' => $receiptNo,
            'principal_amount' => 5000,
            'penalty_amount' => 1500,
            'opening_penalty_amount' => 1500,
        ]);

        // Cancelling the receipt puts the previous penalty back.
        $this->postJson('/api/v1/hp/installment-receipts/'.rawurlencode($receiptNo).'/cancel', ['reason' => 'Wrong amount'])
            ->assertOk();
        $this->assertDatabaseHas('t_hire_purchase_sums', ['id' => $agreement['id'], 'opening_penalty_balance' => 1500, 'outstanding_amount' => 50000]);

        // Waiving writes it off; the whole payment goes to principal.
        $this->postJson("/api/v1/installments/{$firstId}/pay", [
            'payment_date' => '2026-07-26',
            'amount' => 5000,
            'payment_method' => 'cash',
            'waive_penalty' => true,
        ])->assertOk()
            ->assertJsonPath('data.opening_penalty_balance', '0.00')
            ->assertJsonPath('data.outstanding_amount', '45000.00');
        $this->assertDatabaseHas('t_hp_installment_payments', [
            'payment_date' => '2026-07-26',
            'principal_amount' => 5000,
            'penalty_amount' => 0,
            'opening_penalty_waived' => 1500,
        ]);
    }

    public function test_agreement_list_can_show_only_opening_or_only_new_agreements(): void
    {
        $new = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated()->json('data.agreement_no');
        $opening = $this->postJson('/api/v1/hp/opening', [
            'invoice_date' => '2026-07-21',
            'customer_code' => $this->customer->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 50000, 'net_value' => 50000]],
            'installments' => [['instalment_no' => 1, 'instalment_date' => '2026-08-21', 'base_amount' => 50000, 'amount_pay' => 0, 'balance_amount' => 50000]],
        ])->assertCreated()->json('data.agreement_no');

        $this->assertSame([$opening], collect($this->getJson('/api/v1/hp?type=opening')->assertOk()->json('data'))->pluck('agreement_no')->all());
        $this->assertSame([$new], collect($this->getJson('/api/v1/hp?type=new')->assertOk()->json('data'))->pluck('agreement_no')->all());
        $this->assertCount(2, $this->getJson('/api/v1/hp')->assertOk()->json('data'));
    }

    public function test_agreement_list_can_be_searched_by_customer_mobile_number(): void
    {
        $this->customer->update(['phone' => '0771234567']);
        $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();
        $count = fn (string $search) => count($this->getJson('/api/v1/hp?search='.urlencode($search))->assertOk()->json('data'));

        foreach (['0771234567', '1234567', '077 123 4567', '+94 77 123 4567'] as $search) {
            $this->assertSame(1, $count($search), $search);
        }
        $this->assertSame(0, $count('0779999999'));

        // The number on the agreement and the customer's new numbers are all found.
        $this->customer->update(['phone' => '0715555555', 'phone2' => '0112223334']);
        foreach (['0771234567', '0715555555', '0112223334'] as $search) {
            $this->assertSame(1, $count($search), $search);
        }
    }

    public function test_active_agreement_can_be_returned_and_stock_is_restored(): void
    {
        $agreement = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();

        $this->postJson('/api/v1/hp/'.$agreement->json('data.id').'/return', [
            'return_date' => '2026-06-20',
            'store_id' => $this->store->id,
            'reason' => 'Customer surrendered the item.',
            'refund_amount' => 5000,
            'refund_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.status', 'returned')
            ->assertJsonPath('data.outstanding_amount', '0.00')
            ->assertJsonCount(1, 'data.returns');

        $this->assertDatabaseHas('t_item_movements', [
            'trans_code' => 'HP-RETURN',
            'item_code' => $this->item->item_code,
            'qun_in' => 1,
        ]);
    }

    public function test_hire_purchase_enforces_item_sales_price_criteria(): void
    {
        $this->item->forceFill([
            'sales_criteria_enabled' => true,
            'min_sales_price' => 110000,
        ])->save();

        $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.unit_price');
    }

    public function test_customer_advance_is_carried_into_hp_and_bounced_cheque_restores_hp_balance(): void
    {
        $advance = $this->postJson('/api/v1/customer-advances', [
            'payment_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'amount' => 5000,
            'cheque_payment' => 5000,
            'cheque' => [
                'bank_id' => $this->bank->id,
                'bank_branch_id' => $this->bankBranch->id,
                'cheque_no' => 'ADV-HP-001',
                'account_no' => '900-001',
                'due_date' => '2026-06-16',
            ],
        ])->assertCreated();

        $agreement = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'advance_amount' => 5000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated()
            ->assertJsonPath('data.advance_applied', '5000.00')
            ->assertJsonPath('data.paid_amount', '20000.00');

        $invoiceNo = $agreement->json('data.invoice_no');
        $this->assertDatabaseHas('t_customer_hp_advance_allocations', [
            'advance_payment_no' => $advance->json('data.payment_no'),
            'hp_invoice_no' => $invoiceNo,
            'amount_allocated' => 5000,
        ]);
        $this->assertDatabaseHas('customers', [
            'Code' => $this->customer->Code,
            'advance_balance' => 0,
        ]);

        $chequeId = $this->getJson('/api/v1/cheques/customer?status=pending')
            ->assertOk()
            ->json('data.0.id');
        $this->postJson("/api/v1/cheques/customer/{$chequeId}/return", [
            'action_date' => '2026-06-17',
            'reason' => 'Account closed',
        ])->assertOk();

        $this->assertDatabaseHas('t_hire_purchase_sums', [
            'invoice_no' => $invoiceNo,
            'advance_applied' => 0,
            'paid_amount' => 15000,
            'down_payment_outstanding' => 5000,
        ]);
        $this->assertDatabaseMissing('t_customer_hp_advance_allocations', [
            'hp_invoice_no' => $invoiceNo,
        ]);
        $this->assertDatabaseHas('t_account_trans', [
            'trance_type' => 'CUSTOMER_CHEQUE_RETURN',
            'AccCode' => '1301',
            'dr_amount' => 5000,
        ]);

        $this->getJson('/api/v1/customer-payments/outstanding?customer_code='.$this->customer->Code)
            ->assertOk()
            ->assertJsonPath('data.advance_balance', 0)
            ->assertJsonPath('data.hp_outstanding', 94600)
            ->assertJsonPath('data.total_account_outstanding', 94600);
    }

    public function test_returned_hp_installment_cheque_restores_schedule_and_accounting(): void
    {
        $agreement = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();

        $firstInstallmentId = $agreement->json('data.instalments.0.id');
        $firstBalance = (float) $agreement->json('data.instalments.0.balance_amount');

        $this->postJson("/api/v1/installments/{$firstInstallmentId}/pay", [
            'payment_date' => '2026-07-15',
            'amount' => $firstBalance,
            'payment_method' => 'cheque',
            'cheque' => [
                'bank_id' => $this->bank->id,
                'bank_branch_id' => $this->bankBranch->id,
                'cheque_no' => 'HP-INST-001',
                'account_no' => '900-002',
                'due_date' => '2026-07-20',
            ],
        ])->assertOk()
            ->assertJsonPath('data.instalments.0.status', 'paid');

        $chequeId = $this->getJson('/api/v1/cheques/customer?status=pending')
            ->assertOk()
            ->assertJsonPath('data.0.trans_type', 'HP_INSTALLMENT')
            ->json('data.0.id');

        $this->postJson("/api/v1/cheques/customer/{$chequeId}/return", [
            'action_date' => '2026-07-21',
            'reason' => 'Insufficient funds',
        ])->assertOk()
            ->assertJsonPath('data.status', 'returned')
            ->assertJsonPath('data.return_reason', 'Insufficient funds');

        $this->assertDatabaseHas('t_instalments', [
            'id' => $firstInstallmentId,
            'amount_pay' => 0,
            'balance_amount' => $firstBalance,
            'status' => 'pending',
        ]);
        $this->assertDatabaseHas('t_hp_installment_payments', [
            'instalment_id' => $firstInstallmentId,
            'status' => 'returned',
            'return_reason' => 'Insufficient funds',
        ]);
        $this->assertDatabaseHas('t_hire_purchase_sums', [
            'invoice_no' => $agreement->json('data.invoice_no'),
            'paid_amount' => 20000,
            'outstanding_amount' => 89600,
            'status' => 'active',
        ]);
        $this->assertDatabaseHas('t_account_trans', [
            'trance_type' => 'CUSTOMER_CHEQUE_RETURN',
            'AccCode' => '1301',
            'dr_amount' => $firstBalance,
        ]);
    }

    public function test_interest_rate_is_monthly(): void
    {
        $this->createSchemeOption('HP-12', [
            'InstallmentRate' => 3,
            'NoOfInstallment' => 12,
            'DocumentCharagePrecentage' => 0,
        ]);

        // 34,990 financed x 3% x 12 months = 12,596.40 interest; 47,586.40 / 12 = 3,965.53 -> 3,966.
        $this->postJson('/api/v1/hp/calculate', [
            'schema_type' => 'HP-12',
            'net_amount' => 54990,
            'down_payment' => 20000,
        ])->assertOk()
            ->assertJsonPath('data.interest_amount', 12596.4)
            ->assertJsonPath('data.installment_monthly', 3966)
            ->assertJsonPath('data.gross_hp_amount', 47592)
            ->assertJsonPath('data.rounding_adjustment', 5.6)
            ->assertJsonPath('data.contract_amount', 67592);
    }

    public function test_monthly_installment_never_rounds_down(): void
    {
        $this->createSchemeOption('HP-ROUND', ['IncludeDocumentCharge' => false]);

        // Financed 88000.01 over 4 = 22000.0025: must round up to 22001, never down to 22000.
        $this->postJson('/api/v1/hp/calculate', [
            'schema_type' => 'HP-ROUND',
            'net_amount' => 100000,
            'down_payment' => 20000,
            'transport' => 0.01,
        ])->assertOk()
            ->assertJsonPath('data.installment_monthly', 22001)
            ->assertJsonPath('data.gross_hp_amount', 88004)
            ->assertJsonPath('data.rounding_adjustment', 3.99);
    }

    public function test_document_charge_outside_capital_is_collected_upfront(): void
    {
        $this->createSchemeOption('HP-DOC-UP', ['IncludeDocumentCharge' => false]);

        // Principal 80000 + interest 8000 = 88000 financed (22000 x 4).
        // Document charge 1600 is collected now with the 20000 down payment.
        $this->postJson('/api/v1/hp/calculate', [
            'schema_type' => 'HP-DOC-UP',
            'net_amount' => 100000,
            'down_payment' => 20000,
        ])->assertOk()
            ->assertJsonPath('data.upfront_document_charge', 1600)
            ->assertJsonPath('data.gross_hp_amount', 88000)
            ->assertJsonPath('data.installment_monthly', 22000);

        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-DOC-UP', ['down_payment' => 20000]))
            ->assertStatus(422)
            ->assertJsonValidationErrors('document_charge_confirmed');

        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-DOC-UP', [
            'down_payment' => 20000,
            'document_charge_confirmed' => true,
        ]))
            ->assertCreated()
            ->assertJsonPath('data.document_charge', '1600.00')
            ->assertJsonPath('data.document_charge_in_capital', false)
            ->assertJsonPath('data.instalment', '22000.00')
            ->assertJsonPath('data.due_amount', '88000.00')
            ->assertJsonPath('data.contract_amount', '109600.00')
            ->assertJsonPath('data.paid_amount', '21600.00')
            ->assertJsonPath('data.outstanding_amount', '88000.00');

        $this->assertDatabaseHas('t_customer_account_trances', [
            'trance_type' => 'HP_DOWN_PAYMENT',
            'cr_amount' => 21600,
        ]);
        $this->assertBooksBalance();
    }

    public function test_down_payment_requirement_follows_scheme(): void
    {
        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-4', ['down_payment' => 0]))
            ->assertStatus(422)
            ->assertJsonValidationErrors('down_payment');

        $this->createSchemeOption('HP-NO-DP', ['DownpaymentRequired' => false, 'DownpaymentPrecentage' => 0]);

        // Any amount sent is ignored: principal is the full 100000.
        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-NO-DP', ['down_payment' => 5000]))
            ->assertCreated()
            ->assertJsonPath('data.down_payment', '0.00')
            ->assertJsonPath('data.due_amount', '112000.00')
            ->assertJsonPath('data.instalment', '28000.00')
            ->assertJsonPath('data.paid_amount', '0.00');

        $this->assertBooksBalance();
    }

    public function test_first_installment_can_be_collected_at_sale(): void
    {
        $this->createSchemeOption('HP-FIRST', ['CollectFirstInstallment' => true]);

        // Financed 80000 + 8000 + 1600 = 89600 -> 22400 monthly.
        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-FIRST', ['down_payment' => 20000]))
            ->assertStatus(422)
            ->assertJsonValidationErrors('first_installment_amount');
        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-FIRST', [
            'down_payment' => 20000,
            'first_installment_amount' => 22401,
        ]))->assertStatus(422)
            ->assertJsonValidationErrors('first_installment_amount');

        $full = $this->postJson('/api/v1/hp', $this->agreementPayload('HP-FIRST', [
            'down_payment' => 20000,
            'first_installment_amount' => 22400,
        ]))->assertCreated()
            ->assertJsonPath('data.first_installment_collected', '22400.00')
            ->assertJsonPath('data.instalments.0.status', 'paid')
            ->assertJsonPath('data.instalments.1.status', 'pending')
            ->assertJsonPath('data.paid_amount', '42400.00')
            ->assertJsonPath('data.outstanding_amount', '67200.00')
            ->assertJsonCount(1, 'data.instalments.0.payments');
        $this->assertSame('cash', $full->json('data.instalments.0.payments.0.payment_method'));

        $this->postJson('/api/v1/hp', $this->agreementPayload('HP-FIRST', [
            'down_payment' => 20000,
            'first_installment_amount' => 10000,
        ]))->assertCreated()
            ->assertJsonPath('data.instalments.0.status', 'partial')
            ->assertJsonPath('data.instalments.0.balance_amount', '12400.00')
            ->assertJsonPath('data.outstanding_amount', '79600.00');

        $this->assertBooksBalance();
    }

    private function createSchemeOption(string $type, array $overrides): void
    {
        MSchema::create(array_merge([
            'SchemaType' => $type,
            'DownpaymentPrecentage' => 20,
            'InstallmentRate' => 2.5,
            'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2,
            'PanaltyCharage' => 2.5,
            'GracePeriodDays' => 5,
            'BC' => 'HQ',
            'UID' => 'admin',
        ], $overrides));
    }

    private function agreementPayload(string $schemaType, array $overrides = []): array
    {
        return array_merge([
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => $schemaType,
            'store_id' => $this->store->id,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [
                ['item_code' => $this->item->item_code, 'qty' => 1],
            ],
        ], $overrides);
    }

    private function createPartialDownPaymentAgreement(float $received): \Illuminate\Testing\TestResponse
    {
        return $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_received' => $received,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();
    }

    public function test_partial_down_payment_leaves_balance_that_can_be_collected_later(): void
    {
        $agreement = $this->createPartialDownPaymentAgreement(8000)
            ->assertJsonPath('data.down_payment', '20000.00')
            ->assertJsonPath('data.down_payment_outstanding', '12000.00')
            ->assertJsonPath('data.paid_amount', '8000.00')
            // The schedule is still based on the full agreed down payment.
            ->assertJsonPath('data.instalment_amount', '8000.00');

        $agreementId = $agreement->json('data.id');
        $invoiceNo = $agreement->json('data.invoice_no');
        $this->assertDatabaseHas('t_customer_account_trances', [
            'no' => $invoiceNo.'-DP',
            'trance_type' => 'HP_DOWN_PAYMENT',
            'cr_amount' => 8000,
        ]);

        // The installment collection form shows the remaining down payment balance.
        $this->getJson('/api/v1/installments/'.$agreement->json('data.instalments.0.id'))
            ->assertOk()
            ->assertJsonPath('data.instalment.sum.down_payment_outstanding', '12000.00');

        // It also gets the schedule, with penalties as of the chosen payment date.
        $firstId = $agreement->json('data.instalments.0.id');
        $dueDate = substr($agreement->json('data.instalments.0.instalment_date'), 0, 10);
        $this->getJson("/api/v1/installments/{$firstId}?as_of={$dueDate}")
            ->assertOk()
            ->assertJsonCount(4, 'data.schedule')
            ->assertJsonPath('data.schedule.0.estimated_penalty', 0);
        $late = $this->getJson("/api/v1/installments/{$firstId}?as_of=".\Carbon\Carbon::parse($dueDate)->addDays(40)->toDateString())
            ->assertOk();
        $this->assertGreaterThan(0, $late->json('data.schedule.0.estimated_penalty'));
        $this->assertSame($late->json('data.penalty.penalty_amount'), $late->json('data.schedule.0.estimated_penalty'));
        $this->assertEquals(0, $late->json('data.schedule.3.estimated_penalty'));

        $this->postJson("/api/v1/hp/{$agreementId}/down-payment", [
            'payment_date' => '2026-06-20',
            'amount' => 12000.01,
            'payment_method' => 'cash',
        ])->assertUnprocessable();

        $this->postJson("/api/v1/hp/{$agreementId}/down-payment", [
            'payment_date' => '2026-06-20',
            'amount' => 5000,
            'payment_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.down_payment_outstanding', '7000.00')
            ->assertJsonPath('data.paid_amount', '13000.00');

        $this->postJson("/api/v1/hp/{$agreementId}/down-payment", [
            'payment_date' => '2026-06-25',
            'amount' => 7000,
            'payment_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.down_payment_outstanding', '0.00')
            ->assertJsonPath('data.paid_amount', '20000.00');

        $this->assertDatabaseHas('t_customer_account_trances', ['no' => $invoiceNo.'-DP2', 'cr_amount' => 5000]);
        $this->assertDatabaseHas('t_customer_account_trances', ['no' => $invoiceNo.'-DP3', 'cr_amount' => 7000]);
        $this->assertSame(2, \DB::table('hp_status_histories')
            ->where('invoice_no', $invoiceNo)
            ->where('event', 'down_payment_collected')
            ->count());

        $this->postJson("/api/v1/hp/{$agreementId}/down-payment", [
            'payment_date' => '2026-06-26',
            'amount' => 1,
            'payment_method' => 'cash',
        ])->assertUnprocessable();

        $this->assertBooksBalance();
    }

    public function test_bounced_later_down_payment_cheque_restores_balance(): void
    {
        $agreement = $this->createPartialDownPaymentAgreement(0)
            ->assertJsonPath('data.down_payment_outstanding', '20000.00')
            ->assertJsonPath('data.paid_amount', '0.00');
        $agreementId = $agreement->json('data.id');

        $this->postJson("/api/v1/hp/{$agreementId}/down-payment", [
            'payment_date' => '2026-06-20',
            'amount' => 20000,
            'payment_method' => 'cheque',
            'cheque' => [
                'bank_id' => $this->bank->id,
                'bank_branch_id' => $this->bankBranch->id,
                'cheque_no' => 'HP-DP-002',
                'account_no' => '900-003',
                'due_date' => '2026-06-30',
            ],
        ])->assertOk()
            ->assertJsonPath('data.down_payment_outstanding', '0.00');

        $chequeId = $this->getJson('/api/v1/cheques/customer?status=pending')
            ->assertOk()
            ->json('data.0.id');
        $this->postJson("/api/v1/cheques/customer/{$chequeId}/return", [
            'action_date' => '2026-07-01',
            'reason' => 'Insufficient funds',
        ])->assertOk();

        $this->getJson("/api/v1/hp/{$agreementId}")
            ->assertOk()
            ->assertJsonPath('data.down_payment_outstanding', '20000.00')
            ->assertJsonPath('data.paid_amount', '0.00');
        $this->assertBooksBalance();
    }

    public function test_pay_at_once_settles_outstanding_down_payment(): void
    {
        $agreement = $this->createPartialDownPaymentAgreement(15000);
        $agreementId = $agreement->json('data.id');
        $installmentOutstanding = (float) $agreement->json('data.outstanding_amount');

        $this->postJson("/api/v1/hp/{$agreementId}/pay-at-once", [
            'conversion_date' => '2026-06-20',
            'amount' => $installmentOutstanding,
            'payment_method' => 'cash',
        ])->assertUnprocessable();

        $this->postJson("/api/v1/hp/{$agreementId}/pay-at-once", [
            'conversion_date' => '2026-06-20',
            'amount' => $installmentOutstanding + 5000,
            'payment_method' => 'cash',
        ])->assertOk()
            ->assertJsonPath('data.status', 'converted')
            ->assertJsonPath('data.down_payment_outstanding', '0.00');
        $this->assertBooksBalance();
    }

    public function test_installment_payment_returns_printable_receipt(): void
    {
        $agreement = $this->createPartialDownPaymentAgreement(20000);
        $first = $agreement->json('data.instalments.0');
        $monthly = (float) $first['balance_amount'];

        $paid = $this->postJson("/api/v1/installments/{$first['id']}/pay", [
            'payment_date' => '2026-07-15',
            'amount' => $monthly + 1000,
            'payment_method' => 'cash',
        ])->assertOk();
        $receiptNo = $paid->json('data.receipt_no');
        $this->assertNotEmpty($receiptNo);
        $balanceAfterFirst = (float) $paid->json('data.outstanding_amount');

        $receipt = $this->getJson('/api/v1/hp/installment-receipts/'.urlencode($receiptNo))
            ->assertOk()
            ->assertJsonPath('data.receipt_no', $receiptNo)
            ->assertJsonPath('data.agreement.invoice_no', $agreement->json('data.invoice_no'))
            ->assertJsonCount(2, 'data.lines');
        $this->assertEqualsWithDelta($monthly + 1000, (float) $receipt->json('data.totals.total'), 0.001);
        $this->assertEqualsWithDelta($balanceAfterFirst, (float) $receipt->json('data.totals.balance_after'), 0.001);

        // A later payment must not change what the first receipt shows as the balance.
        $this->postJson("/api/v1/installments/{$first['id']}/pay", [
            'payment_date' => '2026-08-15',
            'amount' => 500,
            'payment_method' => 'cash',
        ])->assertOk();
        $this->assertEqualsWithDelta(
            $balanceAfterFirst,
            (float) $this->getJson('/api/v1/hp/installment-receipts/'.urlencode($receiptNo))->assertOk()->json('data.totals.balance_after'),
            0.001
        );

        $this->getJson('/api/v1/hp/installment-receipts/NOPE-1')->assertNotFound();
    }

    private function assertBooksBalance(): void
    {
        $this->assertEqualsWithDelta(
            (float) \DB::table('t_account_trans')->sum('dr_amount'),
            (float) \DB::table('t_account_trans')->sum('cr_amount'),
            0.001
        );
    }
}
