<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\DocumentNumberFormat;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\Store;
use App\Models\THirePurchaseSum;
use App\Models\User;
use App\Services\DocumentNumberService;
use App\Services\StockService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DocumentNumberFormatTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 12, 2)->setTime(10, 0));
        $this->enableFeatures(Features::NUMBER_FORMATS);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
    }

    private function numbers(): DocumentNumberService
    {
        return app(DocumentNumberService::class);
    }

    private function next(string $branch = 'HQ', string $document = 'hp_agreement'): string
    {
        return $this->numbers()->next($document, $branch, THirePurchaseSum::class, 'agreement_no', fn () => 'LEGACY');
    }

    private function format(array $overrides = []): DocumentNumberFormat
    {
        return DocumentNumberFormat::create(array_merge([
            'document_key' => 'hp_agreement', 'pattern' => 'AGR/{YYYY}/{SEQ}', 'seq_padding' => 5,
            'reset_period' => 'yearly', 'start_number' => 1, 'active' => true,
        ], $overrides));
    }

    public function test_unconfigured_or_inactive_documents_use_the_standard_generator(): void
    {
        $this->assertSame('LEGACY', $this->next());

        $this->format(['active' => false]);
        $this->assertSame('LEGACY', $this->next());
    }

    public function test_feature_off_hides_the_setup_and_uses_standard_numbers(): void
    {
        $this->format();
        $this->disableFeatures(Features::NUMBER_FORMATS);

        // Saved format is kept but not used while the developer has the feature off.
        $this->assertSame('LEGACY', $this->next());
        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/number-formats')->assertForbidden();

        $this->enableFeatures(Features::NUMBER_FORMATS);
        $this->assertSame('AGR/2026/00001', $this->next());
    }

    public function test_custom_format_counts_up_and_resets_each_year(): void
    {
        $this->format();

        $this->assertSame('AGR/2026/00001', $this->next());
        $this->assertSame('AGR/2026/00002', $this->next());

        $this->travelTo(now()->setDate(2027, 1, 1));
        $this->assertSame('AGR/2027/00001', $this->next());
    }

    public function test_branch_token_gives_each_branch_its_own_counter(): void
    {
        $this->format(['pattern' => '{BRANCH}-{YY}{MM}-{SEQ}', 'seq_padding' => 3, 'reset_period' => 'monthly']);

        $this->assertSame('HQ-2612-001', $this->next('HQ'));
        $this->assertSame('KDY-2612-001', $this->next('KDY'));
        $this->assertSame('HQ-2612-002', $this->next('HQ'));
    }

    public function test_without_branch_token_all_branches_share_one_counter(): void
    {
        $this->format(['pattern' => 'A{SEQ}', 'reset_period' => 'never', 'seq_padding' => 4]);

        $this->assertSame('A0001', $this->next('HQ'));
        $this->assertSame('A0002', $this->next('KDY'));
    }

    public function test_start_number_is_respected_and_existing_numbers_are_skipped(): void
    {
        $this->format(['pattern' => 'A{SEQ}', 'reset_period' => 'never', 'seq_padding' => 1, 'start_number' => 100]);
        // Any table works for the "already taken" check; stores need the fewest columns.
        Store::create(['name' => 'A100', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $next = fn () => $this->numbers()->next('hp_agreement', 'HQ', Store::class, 'name', fn () => 'LEGACY');

        $this->assertSame('A101', $next());
        $this->assertSame('A102', $next());
    }

    public function test_api_lists_saves_previews_and_resets_formats(): void
    {
        Sanctum::actingAs($this->admin);

        $this->getJson('/api/v1/number-formats')->assertOk()
            ->assertJsonPath('data.documents.0.document_key', 'hp_agreement')
            ->assertJsonPath('data.documents.0.format', null)
            ->assertJsonPath('data.documents.0.next_example', 'AGR-HQ-20261202-0001');

        $body = ['pattern' => 'AG-{BRANCH}-{YYYY}-{SEQ}', 'seq_padding' => 4, 'reset_period' => 'yearly', 'start_number' => 50, 'active' => true];
        $this->postJson('/api/v1/number-formats/hp_agreement/preview', $body)->assertOk()
            ->assertJsonPath('data.example', 'AG-HQ-2026-0050');

        $this->putJson('/api/v1/number-formats/hp_agreement', $body)->assertOk();
        $this->getJson('/api/v1/number-formats')->assertOk()
            ->assertJsonPath('data.documents.0.format.pattern', 'AG-{BRANCH}-{YYYY}-{SEQ}')
            ->assertJsonPath('data.documents.0.next_example', 'AG-HQ-2026-0050');
        $this->assertSame('AG-HQ-2026-0050', $this->next());

        $this->deleteJson('/api/v1/number-formats/hp_agreement')->assertOk();
        $this->assertSame('LEGACY', $this->next());

        $this->putJson('/api/v1/number-formats/unknown', $body)->assertNotFound();
    }

    public function test_invalid_formats_are_rejected(): void
    {
        Sanctum::actingAs($this->admin);
        $base = ['seq_padding' => 4, 'reset_period' => 'never', 'start_number' => 1, 'active' => true];

        $this->putJson('/api/v1/number-formats/hp_invoice', $base + ['pattern' => 'HP-{YYYY}'])
            ->assertStatus(422)->assertJsonValidationErrors('pattern');
        $this->putJson('/api/v1/number-formats/hp_invoice', $base + ['pattern' => 'HP-{FOO}-{SEQ}'])
            ->assertStatus(422)->assertJsonValidationErrors('pattern');
        $this->putJson('/api/v1/number-formats/hp_invoice', $base + ['pattern' => 'HP #{SEQ}'])
            ->assertStatus(422)->assertJsonValidationErrors('pattern');
        $this->putJson('/api/v1/number-formats/hp_invoice', $base + ['pattern' => str_repeat('X', 48).'{SEQ}'])
            ->assertStatus(422)->assertJsonValidationErrors('pattern');
        $this->putJson('/api/v1/number-formats/hp_invoice', ['reset_period' => 'monthly'] + $base + ['pattern' => 'HP-{YYYY}-{SEQ}'])
            ->assertStatus(422)->assertJsonValidationErrors('reset_period');
    }

    public function test_editing_formats_needs_the_number_format_permission(): void
    {
        $role = Role::create(['name' => 'Cashier', 'description' => 'Cashier']);
        $cashier = User::create([
            'username' => 'cashier', 'email' => 'cashier@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $body = ['pattern' => 'X{SEQ}', 'seq_padding' => 4, 'reset_period' => 'never', 'start_number' => 1, 'active' => true];

        Sanctum::actingAs($cashier);
        $this->getJson('/api/v1/number-formats')->assertForbidden();
        $this->putJson('/api/v1/number-formats/sales_invoice', $body)->assertForbidden();

        RolePermission::create([
            'role_id' => $role->id, 'module' => 'number-format', 'can_read' => true, 'can_update' => true,
            'can_create' => false, 'can_delete' => false, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $cashier->refresh();
        Sanctum::actingAs($cashier);
        $this->getJson('/api/v1/number-formats')->assertOk();
        $this->putJson('/api/v1/number-formats/sales_invoice', $body)->assertOk();
        $this->deleteJson('/api/v1/number-formats/sales_invoice')->assertForbidden();
    }

    public function test_new_hp_agreement_uses_the_configured_formats(): void
    {
        $this->enableFeatures(Features::NUMBER_FORMATS, Features::OPTIONAL_GUARANTORS);
        $payload = $this->hpSetup();
        Sanctum::actingAs($this->admin);

        $standard = $this->postJson('/api/v1/hp', $payload)->assertCreated();
        $this->assertSame('HP-HQ-20261202-0001', $standard->json('data.invoice_no'));
        $this->assertSame('AGR-HQ-20261202-0001', $standard->json('data.agreement_no'));

        $this->format(['pattern' => 'KR/AGR/{YY}/{SEQ}', 'seq_padding' => 4]);
        $this->format(['document_key' => 'hp_invoice', 'pattern' => 'KR/HP/{SEQ}', 'reset_period' => 'never', 'seq_padding' => 6]);

        $custom = $this->postJson('/api/v1/hp', $payload)->assertCreated();
        $this->assertSame('KR/HP/000001', $custom->json('data.invoice_no'));
        $this->assertSame('KR/AGR/26/0001', $custom->json('data.agreement_no'));
    }

    public function test_opening_hp_uses_the_opening_agreement_format(): void
    {
        $this->enableFeatures(Features::NUMBER_FORMATS, Features::OPTIONAL_GUARANTORS);
        $payload = $this->hpSetup();
        Sanctum::actingAs($this->admin);
        $opening = fn () => [
            'invoice_date' => '2026-11-01',
            'opening_date' => '2026-12-02',
            'customer_code' => $payload['customer_code'],
            'schema_type' => 'HP-4',
            'store_id' => $payload['store_id'],
            'items' => [['item_code' => $payload['items'][0]['item_code'], 'qty' => 1, 'unit_price' => 100000, 'net_value' => 100000]],
            'installments' => [
                ['instalment_no' => 1, 'instalment_date' => '2026-12-15', 'base_amount' => 50000, 'amount_pay' => 0, 'balance_amount' => 50000],
                ['instalment_no' => 2, 'instalment_date' => '2027-01-15', 'base_amount' => 50000, 'amount_pay' => 0, 'balance_amount' => 50000],
            ],
        ];

        // No opening format: opening agreements still get their own standard series, not the normal agreement format.
        $this->format(['pattern' => 'KR/AGR/{YY}/{SEQ}', 'seq_padding' => 4]);
        $standard = $this->postJson('/api/v1/hp/opening', $opening())->assertCreated();
        $this->assertStringStartsWith('OAGR-HQ-', $standard->json('data.agreement_no'));
        $this->assertStringStartsWith('OHP-HQ-', $standard->json('data.invoice_no'));

        // Opening agreement format set: it takes over for opening agreements only.
        $this->format(['document_key' => 'hp_opening_agreement', 'pattern' => 'OPN/{SEQ}', 'reset_period' => 'never', 'seq_padding' => 3]);
        $this->format(['document_key' => 'hp_opening_invoice', 'pattern' => 'OINV/{SEQ}', 'reset_period' => 'never', 'seq_padding' => 3]);
        $created = $this->postJson('/api/v1/hp/opening', $opening())->assertCreated();
        $this->assertSame('OPN/001', $created->json('data.agreement_no'));
        $this->assertSame('OINV/001', $created->json('data.invoice_no'));

        $this->assertSame('KR/AGR/26/0001', $this->postJson('/api/v1/hp', $payload)->assertCreated()->json('data.agreement_no'));
    }

    private function hpSetup(): array
    {
        $customer = Customer::create([
            'Code' => 'CUS-HP-1', 'name' => 'HP Customer', 'NIC' => '901111111V', 'phone' => '0771111111',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $guarantor = MGuarantor::create([
            'Code' => 'GUA-HP-1', 'name' => 'Primary Guarantor', 'NIC' => '882222222V', 'phone' => '0772222222',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        MSchema::create([
            'SchemaType' => 'HP-4', 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 10, 'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5,
            'CollectFirstInstallment' => false, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $item = Item::create([
            'item_code' => 'HP-TV-1', 'item_description' => 'Hire Purchase Television', 'is_batch' => false,
            'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 70000,
            'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-HP', 'OPENING', $item->item_code, null, $store->id, 3, 70000, 100000, 'HQ', 'admin');

        return [
            'invoice_date' => '2026-12-02', 'customer_code' => $customer->Code,
            'guarantor_1_code' => $guarantor->Code, 'schema_type' => 'HP-4', 'store_id' => $store->id,
            'down_payment' => 20000, 'down_payment_method' => 'cash', 'instalment_due_date' => 15,
            'items' => [['item_code' => $item->item_code, 'qty' => 1]],
        ];
    }
}
