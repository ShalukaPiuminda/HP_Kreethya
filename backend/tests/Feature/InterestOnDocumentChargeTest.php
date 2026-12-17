<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\Store;
use App\Models\TAccountTran;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use App\Models\User;
use App\Services\AccountingService;
use App\Services\StockService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Net 100,000, down payment 20,000, document charge 2% (1,600), 3% a month x 12:
 * interest is on 80,000 (28,800) normally and on 81,600 (29,376) with the option on.
 */
class InterestOnDocumentChargeTest extends TestCase
{
    use RefreshDatabase;

    private MSchema $schema;
    private Store $store;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::HP_INTEREST_ON_DOCUMENT_CHARGE, Features::HP_MONTHLY_INTEREST, Features::HP_AGREEMENT_EDIT);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $user = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        Sanctum::actingAs($user);

        Customer::create([
            'Code' => 'CUS-1', 'name' => 'Customer', 'NIC' => '901111111V', 'phone' => '0771111111',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        MGuarantor::create([
            'Code' => 'GUA-1', 'name' => 'Guarantor', 'NIC' => '882222222V', 'phone' => '0772222222',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->schema = MSchema::create([
            'SchemaType' => 'HP-12', 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 3, 'NoOfInstallment' => 12,
            'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2, 'GracePeriodDays' => 5,
            'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $item = Item::create([
            'item_code' => 'TV-1', 'item_description' => 'Television', 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 60000, 'standard_sales_price' => 100000,
            'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-1', 'OPENING', $item->item_code, null, $this->store->id, 5, 60000, 100000, 'HQ', 'admin');
    }

    private function calculate(array $overrides = []): array
    {
        return $this->postJson('/api/v1/hp/calculate', $overrides + [
            'schema_type' => 'HP-12', 'net_amount' => 100000, 'down_payment' => 20000,
        ])->assertOk()->json('data');
    }

    /** The fixture's terms on the Custom scheme, where the agreement makes its own choice. */
    private function customTerms(): array
    {
        $this->enableFeatures(Features::CUSTOM_HP_SCHEME);

        return ['schema_type' => MSchema::ensureCustom('HQ', 'admin')->SchemaType, 'scheme' => [
            'InstallmentRate' => 3, 'NoOfInstallment' => 12, 'DocumentCharagePrecentage' => 2, 'DownpaymentRequired' => true,
        ]];
    }

    private function payload(array $overrides = []): array
    {
        return $overrides + [
            'invoice_date' => today()->toDateString(),
            'customer_code' => 'CUS-1',
            'guarantor_1_code' => 'GUA-1',
            'schema_type' => 'HP-12',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => 'TV-1', 'qty' => 1]],
        ];
    }

    public function test_option_is_ignored_while_the_feature_is_off(): void
    {
        $this->schema->update(['InterestOnDocumentCharge' => true]);
        $this->disableFeatures(Features::HP_INTEREST_ON_DOCUMENT_CHARGE);

        $calc = $this->calculate(['interest_on_document_charge' => true]);
        $this->assertFalse($calc['interest_on_document_charge']);
        $this->assertEquals(28800, $calc['interest_amount']);
        $this->assertEquals(110400, $calc['gross_hp_amount']);

        // Saving the scheme keeps the stored setting.
        $this->putJson("/api/v1/schemas/{$this->schema->id}", ['DocumentCharagePrecentage' => 2, 'InterestOnDocumentCharge' => false])->assertOk();
        $this->assertTrue($this->schema->fresh()->InterestOnDocumentCharge);
    }

    public function test_saved_scheme_decides_and_the_agreement_cannot_change_it(): void
    {
        $this->assertEquals(28800, $this->calculate()['interest_amount']);

        $this->assertEquals(28800, $this->calculate(['interest_on_document_charge' => true])['interest_amount']);

        $this->putJson("/api/v1/schemas/{$this->schema->id}", ['DocumentCharagePrecentage' => 2, 'InterestOnDocumentCharge' => true])->assertOk();
        $on = $this->calculate(['interest_on_document_charge' => false]);
        $this->assertEquals(80000, $on['principal']);
        $this->assertEquals(1600, $on['document_charge']);
        $this->assertEquals(81600, $on['interest_base']);
        $this->assertEquals(29376, $on['interest_amount']);
        $this->assertEquals(110976, $on['gross_hp_amount']);
        $this->assertEquals(9248, $on['installment_monthly']);
    }

    public function test_custom_scheme_starts_with_the_option_on(): void
    {
        $this->enableFeatures(Features::CUSTOM_HP_SCHEME);
        $custom = MSchema::ensureCustom('HQ', 'admin');
        $this->assertTrue($custom->fresh()->InterestOnDocumentCharge);

        $terms = ['schema_type' => $custom->SchemaType, 'scheme' => [
            'InstallmentRate' => 3, 'NoOfInstallment' => 12, 'DocumentCharagePrecentage' => 2, 'DownpaymentRequired' => true,
        ]];
        $this->assertEquals(29376, $this->calculate($terms)['interest_amount']);
        $this->assertEquals(28800, $this->calculate($terms + ['interest_on_document_charge' => false])['interest_amount']);
    }

    public function test_flat_interest_fixed_and_range_charges(): void
    {
        $this->schema->update(['InterestOnDocumentCharge' => true]);
        $this->disableFeatures(Features::HP_MONTHLY_INTEREST);
        $this->assertEquals(2448, $this->calculate()['interest_amount']);

        $this->schema->update(['DocumentChargeType' => 'fixed', 'DocumentChargeAmount' => 5000]);
        $this->assertEquals(2550, $this->calculate()['interest_amount']);

        $this->schema->update(['DocumentChargeType' => 'range']);
        $this->schema->documentChargeRanges()->create(['from_amount' => 0, 'to_amount' => 200000, 'charge_type' => 'fixed', 'charge_value' => 10000, 'BC' => 'HQ']);
        $this->assertEquals(2700, $this->calculate()['interest_amount']);
    }

    public function test_upfront_charge_is_financed_and_the_agreement_is_saved(): void
    {
        $this->schema->update(['IncludeDocumentCharge' => false]);
        $this->postJson('/api/v1/hp', $this->payload())->assertUnprocessable()->assertJsonValidationErrors('document_charge_confirmed');

        $this->schema->update(['InterestOnDocumentCharge' => true]);
        $this->postJson('/api/v1/hp', $this->payload())->assertCreated();

        $agreement = THirePurchaseSum::query()->latest('id')->firstOrFail();
        $this->assertTrue($agreement->interest_on_document_charge);
        $this->assertTrue($agreement->document_charge_in_capital);
        $this->assertEquals(20000, $agreement->paid_amount);
        $this->assertEquals(29376, $agreement->instalment_amount);
        $this->assertEquals(110976, $agreement->outstanding_amount);
        $this->assertEquals(110976, TInstalment::where('invoice_no', $agreement->invoice_no)->sum('base_amount'));

        $gl = TAccountTran::where('trance_no', $agreement->invoice_no)->get();
        $this->assertEqualsWithDelta($gl->sum('dr_amount'), $gl->sum('cr_amount'), 0.001);
        $this->assertEquals(29376, $gl->where('AccCode', AccountingService::HP_INTEREST_INCOME)->sum('cr_amount'));
        $this->assertEquals(1600, $gl->where('AccCode', AccountingService::DOCUMENT_CHARGE_INCOME)->sum('cr_amount'));
    }

    public function test_edit_keeps_or_changes_the_saved_choice(): void
    {
        // The Custom default is on, so OFF proves the saved choice is kept.
        $terms = $this->customTerms();
        $id = $this->postJson('/api/v1/hp', $this->payload($terms + ['interest_on_document_charge' => false]))->assertCreated()->json('data.id');

        $this->putJson("/api/v1/hp/{$id}", $this->payload($terms + ['reason' => 'Fix reference', 'reference_no' => 'R1']))->assertOk();
        $this->assertEquals(110400, THirePurchaseSum::find($id)->outstanding_amount);

        $this->putJson("/api/v1/hp/{$id}", $this->payload($terms + ['reason' => 'Interest on charge', 'interest_on_document_charge' => true]))->assertOk();
        $agreement = THirePurchaseSum::find($id);
        $this->assertTrue($agreement->interest_on_document_charge);
        $this->assertEquals(110976, $agreement->outstanding_amount);
    }

    public function test_reschedule_uses_the_choice_in_preview_and_new_agreement(): void
    {
        $id = $this->postJson('/api/v1/hp', $this->payload())->assertCreated()->json('data.id');
        $terms = ['interest_on_document_charge' => true] + $this->customTerms();

        // Balance 110,400 + 2% (2,208) = 112,608; 36% interest = 40,538.88.
        $this->postJson("/api/v1/hp/{$id}/reschedule/preview", $terms)->assertOk()
            ->assertJsonPath('data.calculation.interest_amount', 40538.88);
        $this->postJson("/api/v1/hp/{$id}/reschedule", $terms + [
            'invoice_date' => today()->toDateString(), 'reason' => 'Cannot pay', 'guarantor_1_code' => 'GUA-1',
        ])->assertCreated()->assertJsonPath('data.interest_on_document_charge', true);
    }

    public function test_opening_agreement_saves_the_choice(): void
    {
        $this->postJson('/api/v1/hp/opening', [
            'invoice_date' => today()->subDay()->toDateString(),
            'opening_date' => today()->toDateString(),
            'down_payment' => 20000,
            'interest_on_document_charge' => true,
            'customer_code' => 'CUS-1',
            ...$this->customTerms(),
            'store_id' => $this->store->id,
            'items' => [['item_code' => 'TV-1', 'qty' => 1, 'unit_price' => 100000]],
            'installments' => [['instalment_no' => 1, 'instalment_date' => today()->addMonth()->toDateString(), 'base_amount' => 110976]],
        ])->assertCreated();

        $agreement = THirePurchaseSum::query()->latest('id')->firstOrFail();
        $this->assertTrue($agreement->interest_on_document_charge);
        $this->assertEquals(29376, $agreement->instalment_amount);
    }
}
