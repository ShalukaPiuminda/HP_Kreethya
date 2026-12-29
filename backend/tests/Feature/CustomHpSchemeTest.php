<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\Store;
use App\Models\THirePurchaseSum;
use App\Models\User;
use App\Services\StockService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use App\Support\Features;
use Tests\TestCase;

class CustomHpSchemeTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private MGuarantor $guarantor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::CUSTOM_HP_SCHEME, Features::OPTIONAL_GUARANTORS, Features::SPLIT_DOWN_PAYMENT, Features::HP_MONTHLY_INTEREST);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        Sanctum::actingAs($this->user);

        $this->customer = Customer::create([
            'Code' => 'CUS-DOC-1',
            'name' => 'Doc Customer',
            'NIC' => '901111111V',
            'phone' => '0771111111',
            'address' => 'Colombo',
            'advance_balance' => 0,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-DOC-1',
            'name' => 'Doc Guarantor',
            'NIC' => '882222222V',
            'phone' => '0772222222',
            'address' => 'Colombo',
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
            'item_code' => 'ITM-DOC-1',
            'item_description' => 'Doc Item',
            'is_batch' => false,
            'is_serialized' => false,
            'reorder_level' => 0,
            'standard_purchase_price' => 5000,
            'standard_sales_price' => 10000,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);

        app(StockService::class)->receiveStock(
            'OPEN-DOC',
            'OPENING',
            $this->item->item_code,
            null,
            $this->store->id,
            10,
            5000,
            10000,
            'HQ',
            'admin'
        );
    }

    public function test_custom_scheme_is_built_in_and_cannot_be_deleted_or_renamed(): void
    {
        $rows = $this->getJson('/api/v1/schemas?all=1')->assertOk()->json('data');
        $custom = collect($rows)->firstWhere('is_custom', true);
        $this->assertNotNull($custom);
        $this->assertSame('CUSTOM', $custom['SchemaType']);

        // Listing again does not create a second one.
        $this->getJson('/api/v1/schemas?all=1')->assertOk();
        $this->assertSame(1, MSchema::where('is_custom', true)->count());

        $this->deleteJson("/api/v1/schemas/{$custom['id']}")->assertUnprocessable();
        $this->putJson("/api/v1/schemas/{$custom['id']}", ['SchemaType' => 'RENAMED'])->assertUnprocessable();

        // Its default values can be edited.
        $this->putJson("/api/v1/schemas/{$custom['id']}", ['InstallmentRate' => 15, 'NoOfInstallment' => 10, 'DocumentCharagePrecentage' => 2])
            ->assertOk()->assertJsonPath('data.NoOfInstallment', 10);
    }

    public function test_overrides_apply_only_to_the_custom_scheme(): void
    {
        MSchema::ensureCustom('HQ');
        MSchema::create([
            'SchemaType' => 'NORMAL', 'DownpaymentPrecentage' => 10, 'InstallmentRate' => 1, 'NoOfInstallment' => 10,
            'DocumentCharagePrecentage' => 0, 'PanaltyCharage' => 2, 'GracePeriodDays' => 5, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $overrides = ['InstallmentRate' => 5, 'NoOfInstallment' => 4, 'DocumentChargeType' => 'fixed', 'DocumentChargeAmount' => 400];

        // Custom: 10,000 + 5% x 4 months interest + 400 document charge = 12,400 over 4 = 3,100.
        $this->postJson('/api/v1/hp/calculate', ['schema_type' => 'CUSTOM', 'net_amount' => 10000, 'scheme' => $overrides])
            ->assertOk()
            ->assertJsonPath('data.no_of_installments', 4)
            ->assertJsonPath('data.document_charge', 400)
            ->assertJsonPath('data.installment_monthly', 3100);

        // Normal scheme ignores them: 10,000 + 1% x 10 months = 11,000 over 10 = 1,100.
        $this->postJson('/api/v1/hp/calculate', ['schema_type' => 'NORMAL', 'net_amount' => 10000, 'scheme' => $overrides])
            ->assertOk()
            ->assertJsonPath('data.no_of_installments', 10)
            ->assertJsonPath('data.installment_monthly', 1100);
    }

    public function test_agreement_can_be_created_without_a_guarantor(): void
    {
        $custom = MSchema::ensureCustom('HQ');

        $id = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => null,
            'schema_type' => $custom->SchemaType,
            'store_id' => $this->store->id,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated()->json('data.id');

        $this->assertDatabaseHas('t_hire_purchase_sums', ['id' => $id, 'guarantor_1_code' => null, 'guarantor_2_code' => null]);
    }

    public function test_opening_agreement_uses_its_own_custom_terms(): void
    {
        $custom = MSchema::ensureCustom('HQ');

        // 10,000 + 5% x 4 months interest + 400 document charge = 12,400 over 4 = 3,100; no down payment.
        $response = $this->postJson('/api/v1/hp/opening', [
            'invoice_date' => '2026-01-01',
            'opening_date' => '2026-03-15',
            'down_payment' => 0,
            'penalty_rate' => 4,
            'customer_code' => $this->customer->Code,
            'schema_type' => $custom->SchemaType,
            'store_id' => $this->store->id,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 10000, 'net_value' => 10000]],
            'scheme' => [
                'DownpaymentRequired' => false, 'InstallmentRate' => 5, 'NoOfInstallment' => 4,
                'DocumentChargeType' => 'fixed', 'DocumentChargeAmount' => 400,
                'PanaltyCharage' => 4, 'GracePeriodDays' => 3,
            ],
            'installments' => [
                ['instalment_no' => 1, 'instalment_date' => '2026-02-01', 'base_amount' => 3100, 'amount_pay' => 3100, 'balance_amount' => 0],
                ['instalment_no' => 2, 'instalment_date' => '2026-03-01', 'base_amount' => 3100, 'amount_pay' => 0, 'balance_amount' => 3100],
                ['instalment_no' => 3, 'instalment_date' => '2026-04-01', 'base_amount' => 3100, 'amount_pay' => 0, 'balance_amount' => 3100],
                ['instalment_no' => 4, 'instalment_date' => '2026-05-01', 'base_amount' => 3100, 'amount_pay' => 0, 'balance_amount' => 3100],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.instalment', '3100.00')
            ->assertJsonPath('data.document_charge', '400.00')
            ->assertJsonPath('data.outstanding_amount', '9300.00');

        $this->assertDatabaseHas('t_hire_purchase_sums', [
            'id' => $response->json('data.id'), 'schema_type' => 'CUSTOM', 'no_of_instalment' => 4,
            'instalment_rate' => 5, 'down_payment' => 0, 'penalty_rate' => 4, 'grace_period_days' => 3,
        ]);
    }

    public function test_agreement_keeps_its_own_custom_terms(): void
    {
        $custom = MSchema::ensureCustom('HQ');

        $id = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => $custom->SchemaType,
            'store_id' => $this->store->id,
            'down_payment' => 2000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
            'scheme' => [
                'DownpaymentRequired' => true, 'DownpaymentPrecentage' => 20,
                'InstallmentRate' => 12, 'NoOfInstallment' => 8,
                'PanaltyCharage' => 3.5, 'GracePeriodDays' => 7,
            ],
        ])->assertCreated()->json('data.id');

        $this->assertDatabaseHas('t_hire_purchase_sums', [
            'id' => $id, 'schema_type' => 'CUSTOM', 'no_of_instalment' => 8,
            'instalment_rate' => 12, 'down_payment_rate' => 20,
            'penalty_rate' => 3.5, 'grace_period_days' => 7,
        ]);
        $this->assertSame(8, DB::table('t_instalments')->where('invoice_no', THirePurchaseSum::find($id)->invoice_no)->count());

        // Later edits to the Custom defaults do not change this agreement's penalty terms.
        $custom->update(['PanaltyCharage' => 9, 'GracePeriodDays' => 1]);
        $agreement = THirePurchaseSum::find($id);
        $this->assertSame(3.5, $agreement->penaltyRate());
        $this->assertSame(7, $agreement->gracePeriodDays());
    }
}
