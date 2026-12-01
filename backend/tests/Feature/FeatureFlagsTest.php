<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\SmsLog;
use App\Models\Store;
use App\Models\THirePurchaseSum;
use App\Models\User;
use App\Services\StockService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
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

    public function test_guarantor_is_required_unless_optional_guarantors_is_enabled(): void
    {
        $this->postJson('/api/v1/hp', $this->agreementPayload(['guarantor_1_code' => null]))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('guarantor_1_code');

        $this->enableFeatures(Features::OPTIONAL_GUARANTORS);

        $this->postJson('/api/v1/hp', $this->agreementPayload(['guarantor_1_code' => null]))
            ->assertCreated();
    }

    public function test_split_down_payment_is_ignored_unless_split_down_payment_is_enabled(): void
    {
        $this->postJson('/api/v1/hp', $this->agreementPayload(['down_payment_received' => 5000]))
            ->assertCreated();

        $this->assertEqualsWithDelta(0, (float) THirePurchaseSum::query()->latest('id')->value('down_payment_outstanding'), 0.001);

        $this->enableFeatures(Features::SPLIT_DOWN_PAYMENT);

        $this->postJson('/api/v1/hp', $this->agreementPayload(['down_payment_received' => 5000]))
            ->assertCreated();

        $this->assertEqualsWithDelta(15000, (float) THirePurchaseSum::query()->latest('id')->value('down_payment_outstanding'), 0.001);
    }

    public function test_down_payment_sms_balance_includes_the_unpaid_down_payment(): void
    {
        // No gateway credentials: the message is logged but never sent.
        config(['services.notifylk.api_key' => null]);
        Http::fake();
        $this->enableFeatures(Features::SMS, Features::SPLIT_DOWN_PAYMENT);

        $this->postJson('/api/v1/hp', $this->agreementPayload(['down_payment_received' => 5000]))
            ->assertCreated();

        $agreement = THirePurchaseSum::query()->latest('id')->firstOrFail();
        $this->assertEqualsWithDelta(15000, (float) $agreement->down_payment_outstanding, 0.001);

        $balance = number_format((float) $agreement->outstanding_amount + 15000, 2);
        $message = SmsLog::query()->where('type', 'down_payment')->value('message');
        $this->assertStringContainsString("Balance Rs.{$balance}.", (string) $message);
        Http::assertNothingSent();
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

    public function test_customer_guarantor_toggle_is_ignored_unless_customers_as_guarantors_is_enabled(): void
    {
        $this->putJson("/api/v1/customers/{$this->customer->id}", [
            'name' => $this->customer->name,
            'NIC' => $this->customer->NIC,
            'phone' => $this->customer->phone,
            'address' => $this->customer->address,
            'is_guarantor' => true,
        ])->assertOk();

        $this->assertFalse(MGuarantor::query()->where('customer_code', $this->customer->Code)->exists());

        $this->enableFeatures(Features::CUSTOMERS_AS_GUARANTORS);

        $this->putJson("/api/v1/customers/{$this->customer->id}", [
            'name' => $this->customer->name,
            'NIC' => $this->customer->NIC,
            'phone' => $this->customer->phone,
            'address' => $this->customer->address,
            'is_guarantor' => true,
        ])->assertOk();

        $this->assertTrue(MGuarantor::query()->where('customer_code', $this->customer->Code)->exists());
    }

    public function test_legacy_hp_extras_enables_all_subfeatures(): void
    {
        $this->assertFalse(Features::enabled(Features::SPLIT_DOWN_PAYMENT));
        $this->assertFalse(Features::enabled(Features::OPTIONAL_GUARANTORS));
        $this->assertFalse(Features::enabled(Features::PAID_INTEREST_ON_PAY_AT_ONCE));
        $this->assertFalse(Features::enabled(Features::CUSTOMERS_AS_GUARANTORS));

        $this->enableFeatures(Features::HP_EXTRAS);

        $this->assertTrue(Features::enabled(Features::SPLIT_DOWN_PAYMENT));
        $this->assertTrue(Features::enabled(Features::OPTIONAL_GUARANTORS));
        $this->assertTrue(Features::enabled(Features::PAID_INTEREST_ON_PAY_AT_ONCE));
        $this->assertTrue(Features::enabled(Features::CUSTOMERS_AS_GUARANTORS));
    }

    public function test_installment_receipt_routes_are_locked_unless_enabled(): void
    {
        $this->getJson('/api/v1/hp/installment-receipts/RCPT-1')
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true)
            ->assertJsonPath('feature', Features::INSTALLMENT_RECEIPTS);

        $this->postJson('/api/v1/hp/installment-receipts/RCPT-1/cancel', ['reason' => 'x'])
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true)
            ->assertJsonPath('feature', Features::INSTALLMENT_CORRECTIONS);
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

    public function test_selling_above_max_price_is_blocked_unless_feature_is_enabled(): void
    {
        $this->item->forceFill([
            'sales_criteria_enabled' => true,
            'max_sales_price' => 55000,
        ])->save();

        // 1. In Sales invoice: unit_price 60000 > 55000 fails when feature is off
        $salePayload = [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'payment_method' => 'cash',
            'cash_payment' => 60000,
            'items' => [
                ['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 60000],
            ],
        ];

        $this->postJson('/api/v1/sales-invoices', $salePayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.unit_price');

        // 2. In HP agreement: unit_price 60000 > 55000 fails when feature is off
        $hpPayload = $this->agreementPayload([
            'items' => [
                ['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 60000],
            ],
        ]);

        $this->postJson('/api/v1/hp', $hpPayload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.unit_price');

        // 3. Enable SELL_ABOVE_MAX_PRICE
        $this->enableFeatures(Features::SELL_ABOVE_MAX_PRICE, Features::OPTIONAL_GUARANTORS);

        // Add more stock so both transactions can succeed
        app(\App\Services\StockService::class)->receiveStock('OPEN-FF-2', 'OPENING', $this->item->item_code, null, $this->store->id, 5, 40000, 54990, 'HQ', 'admin');

        $this->postJson('/api/v1/sales-invoices', $salePayload)
            ->assertCreated();

        $this->postJson('/api/v1/hp', $hpPayload)
            ->assertCreated();
    }

    public function test_wholesale_tier_max_price_is_allowed_when_feature_is_enabled(): void
    {
        $this->enableFeatures(Features::WHOLESALE_PRICING);

        $this->item->forceFill([
            'wholesale_enabled' => true,
            'standard_wholesale_price' => 45000,
            'wholesale_max_price' => 48000,
            'wholesale_min_qty' => 1,
            'wholesale_max_qty' => 10,
        ])->save();

        app(\App\Services\StockService::class)->receiveStock('OPEN-FF-3', 'OPENING', $this->item->item_code, null, $this->store->id, 5, 40000, 54990, 'HQ', 'admin');

        $payload = [
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'payment_method' => 'cash',
            'cash_payment' => 50000,
            'items' => [
                ['item_code' => $this->item->item_code, 'qty' => 1, 'unit_price' => 50000, 'price_type' => 'wholesale'],
            ],
        ];

        $this->postJson('/api/v1/sales-invoices', $payload)
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items.0.unit_price');

        $this->enableFeatures(Features::WHOLESALE_PRICING, Features::SELL_ABOVE_MAX_PRICE);

        $this->postJson('/api/v1/sales-invoices', $payload)
            ->assertCreated();
    }

    public function test_only_developer_can_toggle_features(): void
    {
        $this->putJson('/api/v1/developer/features/'.Features::SPLIT_DOWN_PAYMENT, ['enabled' => true])->assertForbidden();

        $developer = User::create([
            'username' => 'dev', 'email' => 'dev@example.com', 'password' => 'password',
            'role_id' => $this->user->role_id, 'BC' => 'HQ',
        ]);
        $developer->forceFill(['is_developer' => true])->save();
        Sanctum::actingAs($developer);

        $this->getJson('/api/v1/developer/features')->assertOk()
            ->assertJsonFragment(['key' => Features::SPLIT_DOWN_PAYMENT, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::OPTIONAL_GUARANTORS, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::PAID_INTEREST_ON_PAY_AT_ONCE, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::CUSTOMERS_AS_GUARANTORS, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::INSTALLMENT_RECEIPTS, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::INSTALLMENT_CORRECTIONS, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::SELL_ABOVE_MAX_PRICE, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::PURCHASE_RETURN, 'premium' => false, 'enabled' => false])
            ->assertJsonFragment(['key' => Features::SMS, 'premium' => true]);

        $this->putJson('/api/v1/developer/features/'.Features::SPLIT_DOWN_PAYMENT, ['enabled' => true])->assertOk();

        Sanctum::actingAs($this->user);
        $this->getJson('/api/v1/features')->assertOk()->assertJsonPath('data.'.Features::SPLIT_DOWN_PAYMENT, true);
    }
}
