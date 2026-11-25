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
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * With every developer feature switched off (the default), the system behaves like
 * the original release (e.g. the Stylo installation).
 */
class FeatureFlagsTest extends TestCase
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

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUS-FF-1', 'name' => 'Flag Customer', 'NIC' => '901111111V', 'phone' => '0771111111',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-FF-1', 'name' => 'Guarantor', 'NIC' => '882222222V', 'phone' => '0772222222',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        MSchema::create([
            'SchemaType' => 'HP-12', 'DownpaymentPrecentage' => 0, 'InstallmentRate' => 3, 'NoOfInstallment' => 12,
            'DocumentCharagePrecentage' => 0, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5,
            'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'FF-TV-1', 'item_description' => 'Television', 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 40000, 'standard_sales_price' => 54990,
            'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-FF', 'OPENING', $this->item->item_code, null, $this->store->id, 2, 40000, 54990, 'HQ', 'admin');

        Sanctum::actingAs($this->user);
    }

    private function agreementPayload(array $overrides = []): array
    {
        return array_merge([
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-12',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ], $overrides);
    }

    public function test_all_features_default_to_off(): void
    {
        $features = $this->getJson('/api/v1/features')->assertOk()->json('data');

        foreach (array_keys(Features::ALL) as $key) {
            $this->assertFalse($features[$key], "{$key} should be off by default");
        }
    }

    public function test_interest_is_flat_unless_monthly_interest_is_enabled(): void
    {
        $payload = ['schema_type' => 'HP-12', 'net_amount' => 54990, 'down_payment' => 20000];

        // Flat: 34,990 x 3% = 1,049.70
        $this->postJson('/api/v1/hp/calculate', $payload)->assertOk()
            ->assertJsonPath('data.interest_amount', 1049.7);

        $this->enableFeatures(Features::HP_MONTHLY_INTEREST);

        // Monthly: 34,990 x 3% x 12 = 12,596.40
        $this->postJson('/api/v1/hp/calculate', $payload)->assertOk()
            ->assertJsonPath('data.interest_amount', 12596.4);
    }

    public function test_guarantor_is_required_unless_hp_extras_is_enabled(): void
    {
        $this->postJson('/api/v1/hp', $this->agreementPayload(['guarantor_1_code' => null]))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('guarantor_1_code');

        $this->enableFeatures(Features::HP_EXTRAS);

        $this->postJson('/api/v1/hp', $this->agreementPayload(['guarantor_1_code' => null]))
            ->assertCreated();
    }

    public function test_split_down_payment_is_ignored_unless_hp_extras_is_enabled(): void
    {
        $this->postJson('/api/v1/hp', $this->agreementPayload(['down_payment_received' => 5000]))
            ->assertCreated();

        $this->assertEqualsWithDelta(0, (float) THirePurchaseSum::query()->latest('id')->value('down_payment_outstanding'), 0.001);

        $this->enableFeatures(Features::HP_EXTRAS);

        $this->postJson('/api/v1/hp', $this->agreementPayload(['down_payment_received' => 5000]))
            ->assertCreated();

        $this->assertEqualsWithDelta(15000, (float) THirePurchaseSum::query()->latest('id')->value('down_payment_outstanding'), 0.001);
    }

    public function test_custom_scheme_is_hidden_unless_enabled(): void
    {
        $custom = MSchema::ensureCustom('HQ', 'admin');

        $this->getJson('/api/v1/schemas')->assertOk()->assertJsonMissing(['SchemaType' => $custom->SchemaType]);
        $this->getJson('/api/v1/hp/options')->assertOk()->assertJsonMissing(['SchemaType' => $custom->SchemaType]);
        $this->postJson('/api/v1/hp/calculate', [
            'schema_type' => $custom->SchemaType, 'net_amount' => 1000,
        ])->assertNotFound();

        $this->enableFeatures(Features::CUSTOM_HP_SCHEME);

        $this->getJson('/api/v1/schemas')->assertOk()->assertJsonFragment(['SchemaType' => $custom->SchemaType]);
    }

    public function test_customer_guarantor_toggle_is_ignored_unless_hp_extras_is_enabled(): void
    {
        $this->putJson("/api/v1/customers/{$this->customer->id}", [
            'name' => $this->customer->name,
            'NIC' => $this->customer->NIC,
            'phone' => $this->customer->phone,
            'address' => $this->customer->address,
            'is_guarantor' => true,
        ])->assertOk();

        $this->assertFalse(MGuarantor::query()->where('customer_code', $this->customer->Code)->exists());
    }

    public function test_installment_receipt_routes_are_locked_unless_enabled(): void
    {
        $this->getJson('/api/v1/hp/installment-receipts/RCPT-1')
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true)
            ->assertJsonPath('feature', Features::INSTALLMENT_RECEIPTS);

        $this->postJson('/api/v1/hp/installment-receipts/RCPT-1/cancel', ['reason' => 'x'])
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true);
    }

    public function test_wholesale_items_price_as_retail_unless_enabled(): void
    {
        $this->item->forceFill(['wholesale_enabled' => true, 'standard_wholesale_price' => 50000])->save();

        $this->assertFalse($this->item->fresh()->wholesale_enabled);
        // Stored value is kept so switching the feature back on restores it.
        $this->assertSame(1, (int) $this->item->fresh()->getRawOriginal('wholesale_enabled'));

        $this->enableFeatures(Features::WHOLESALE_PRICING);
        $this->assertTrue($this->item->fresh()->wholesale_enabled);
    }

    public function test_item_update_keeps_wholesale_settings_while_feature_is_off(): void
    {
        $this->item->forceFill(['wholesale_enabled' => true, 'standard_wholesale_price' => 50000])->save();

        $this->putJson("/api/v1/items/{$this->item->id}", [
            'item_description' => 'Television (renamed)',
            'wholesale_enabled' => false,
        ])->assertOk();

        $fresh = $this->item->fresh();
        $this->assertSame('Television (renamed)', $fresh->item_description);
        $this->assertSame(1, (int) $fresh->getRawOriginal('wholesale_enabled'));
        $this->assertEqualsWithDelta(50000, (float) $fresh->standard_wholesale_price, 0.001);
    }

    public function test_only_developer_can_toggle_features(): void
    {
        $this->putJson('/api/v1/developer/features/'.Features::HP_EXTRAS, ['enabled' => true])->assertForbidden();

        $developer = User::create([
            'username' => 'dev', 'email' => 'dev@example.com', 'password' => 'password',
            'role_id' => $this->user->role_id, 'BC' => 'HQ',
        ]);
        $developer->forceFill(['is_developer' => true])->save();
        Sanctum::actingAs($developer);

        $this->getJson('/api/v1/developer/features')->assertOk()
            ->assertJsonFragment(['key' => Features::HP_EXTRAS, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::SMS, 'premium' => true]);

        $this->putJson('/api/v1/developer/features/'.Features::HP_EXTRAS, ['enabled' => true])->assertOk();

        Sanctum::actingAs($this->user);
        $this->getJson('/api/v1/features')->assertOk()->assertJsonPath('data.'.Features::HP_EXTRAS, true);
    }
}
