<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\DayEndBalance;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\Store;
use App\Models\User;
use App\Services\ActivityLogger;
use App\Services\StockService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class HirePurchaseEditTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private MGuarantor $guarantor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::OPTIONAL_GUARANTORS, Features::HP_AGREEMENT_EDIT);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUS-HP-1', 'name' => 'HP Customer', 'NIC' => '901111111V', 'phone' => '0771111111',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-HP-1', 'name' => 'Primary Guarantor', 'NIC' => '882222222V', 'phone' => '0772222222',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        foreach ([['HP-4', false], ['HP-FIRST', true]] as [$type, $collectFirst]) {
            MSchema::create([
                'SchemaType' => $type, 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 10, 'NoOfInstallment' => 4,
                'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5,
                'CollectFirstInstallment' => $collectFirst, 'BC' => 'HQ', 'UID' => 'admin',
            ]);
        }
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'HP-TV-1', 'item_description' => 'Hire Purchase Television', 'is_batch' => false,
            'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 70000,
            'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-HP', 'OPENING', $this->item->item_code, null, $this->store->id, 3, 70000, 100000, 'HQ', 'admin');
        Sanctum::actingAs($this->admin);
    }

    public function test_edited_agreement_ends_up_exactly_like_a_fresh_one(): void
    {
        $this->postJson('/api/v1/customer-advances', [
            'payment_date' => '2026-06-10', 'customer_code' => $this->customer->Code, 'amount' => 5000, 'cash_payment' => 5000,
        ])->assertCreated();

        $edited = $this->payload([
            'schema_type' => 'HP-FIRST',
            'down_payment' => 50000,
            'advance_amount' => 3000,
            'first_installment_amount' => 10000,
            'instalment_due_date' => 20,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 2]],
        ]);

        // What the books look like when the edited version is posted directly.
        DB::beginTransaction();
        try {
            $this->postJson('/api/v1/hp', $edited)->assertCreated();
            $expected = $this->state();
        } finally {
            DB::rollBack();
        }

        $created = $this->postJson('/api/v1/hp', $this->payload(['advance_amount' => 5000]))->assertCreated();
        $id = $created->json('data.id');
        $invoiceNo = $created->json('data.invoice_no');
        $agreementNo = $created->json('data.agreement_no');
        $this->assertEquals(0, (float) $this->customer->fresh()->advance_balance);

        $this->getJson("/api/v1/hp/{$id}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.can_edit', true);

        $this->putJson("/api/v1/hp/{$id}", $edited + ['reason' => 'Customer took two units'])
            ->assertOk()
            ->assertJsonPath('data.invoice_no', $invoiceNo)
            ->assertJsonPath('data.agreement_no', $agreementNo)
            ->assertJsonPath('data.schema_type', 'HP-FIRST')
            ->assertJsonPath('data.edit_count', 1)
            ->assertJsonCount(1, 'data.details')
            ->assertJsonPath('data.instalments.0.status', 'partial');

        $this->assertEquals($expected, $this->state());
        $this->assertSame(1, (int) DB::table('t_hp_installment_payments')->where('invoice_no', $invoiceNo)->count());
        $this->assertDatabaseHas('hp_status_histories', ['invoice_no' => $invoiceNo, 'event' => 'agreement_edited']);
        app(ActivityLogger::class)->flush();
        $this->assertSame(1, DB::table('activity_logs')->where('event', 'agreement_edited')->count());

        // Second edit back to one unit, no 1st installment.
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['reason' => 'Back to one unit']))
            ->assertOk()
            ->assertJsonPath('data.edit_count', 2)
            ->assertJsonPath('data.first_installment_collected', '0.00');
        $this->assertSame(2, $this->stockInHand());
        $this->assertEquals(5000, (float) $this->customer->fresh()->advance_balance);
        $this->assertSame(0, (int) DB::table('t_hp_installment_payments')->where('invoice_no', $invoiceNo)->count());
        $this->assertBooksBalance();
    }

    public function test_agreement_note_is_saved_and_can_be_changed_by_an_edit(): void
    {
        $id = $this->postJson('/api/v1/hp', $this->payload(['agreement_note' => "Free delivery\nBracket later"]))
            ->assertCreated()
            ->assertJsonPath('data.agreement_note', "Free delivery\nBracket later")
            ->json('data.id');

        // Not sent: kept. Sent: replaced. Sent empty: removed.
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['reason' => 'No note sent']))->assertOk();
        $this->getJson("/api/v1/hp/{$id}")->assertJsonPath('data.agreement_note', "Free delivery\nBracket later");
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['agreement_note' => 'New note', 'reason' => 'Change note']))
            ->assertOk()->assertJsonPath('data.agreement_note', 'New note');
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['agreement_note' => null, 'reason' => 'Remove note']))
            ->assertOk()->assertJsonPath('data.agreement_note', null);

        $this->postJson('/api/v1/hp', $this->payload(['agreement_note' => str_repeat('x', 501)]))
            ->assertUnprocessable()->assertJsonValidationErrors('agreement_note');
    }

    public function test_editing_is_locked_until_the_developer_enables_the_feature(): void
    {
        $id = $this->postJson('/api/v1/hp', $this->payload())->assertCreated()->json('data.id');
        $this->disableFeatures(Features::HP_AGREEMENT_EDIT);

        $this->getJson("/api/v1/hp/{$id}/edit-check")
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true);
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['reason' => 'fix']))
            ->assertForbidden();
    }

    public function test_edit_needs_the_permission_and_is_blocked_after_a_collection(): void
    {
        $created = $this->postJson('/api/v1/hp', $this->payload())->assertCreated();
        $id = $created->json('data.id');

        $manager = $this->manager();
        Sanctum::actingAs($manager);
        $this->getJson("/api/v1/hp/{$id}/edit-check")->assertForbidden();
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['reason' => 'fix']))->assertForbidden();

        $this->grant($manager, 'hp-edit', ['can_update' => true]);
        $updated = $this->putJson("/api/v1/hp/{$id}", $this->payload(['down_payment' => 30000, 'reason' => 'Down payment was 30000']))
            ->assertOk()
            ->assertJsonPath('data.down_payment', '30000.00');

        Sanctum::actingAs($this->admin);
        $this->postJson('/api/v1/installments/'.$updated->json('data.instalments.0.id').'/pay', [
            'payment_date' => '2026-07-15', 'amount' => 1000, 'payment_method' => 'cash',
        ])->assertOk();

        $check = $this->getJson("/api/v1/hp/{$id}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.can_edit', false);
        $this->assertStringStartsWith('Installment receipt', $check->json('data.blockers.0'));
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['reason' => 'again']))
            ->assertStatus(422)
            ->assertJsonValidationErrors('agreement');
    }

    public function test_closed_day_agreement_can_only_be_edited_by_super_admin_with_override(): void
    {
        $created = $this->postJson('/api/v1/hp', $this->payload())->assertCreated();
        $id = $created->json('data.id');
        DayEndBalance::create([
            'BC' => 'HQ', 'close_date' => '2026-06-14', 'opening_balance' => 0, 'closing_balance' => 0,
            'counted_cash' => 0, 'variance' => 0, 'total_dr' => 0, 'total_cr' => 0, 'closed_by' => $this->admin->id,
        ]);
        $closedDay = $this->glTotalsOn('2026-06-14');

        $manager = $this->manager();
        $this->grant($manager, 'hp-edit', ['can_update' => true]);
        Sanctum::actingAs($manager);
        $this->getJson("/api/v1/hp/{$id}/edit-check")
            ->assertOk()
            ->assertJsonPath('data.day_closed', true)
            ->assertJsonPath('data.can_edit', false);
        $this->putJson("/api/v1/hp/{$id}", $this->payload(['reason' => 'fix', 'override_closed_day' => true]))
            ->assertStatus(422)
            ->assertJsonValidationErrors('day_closed');

        Sanctum::actingAs($this->admin);
        $this->putJson("/api/v1/hp/{$id}", $this->payload([
            'down_payment' => 30000, 'reason' => 'Down payment was 30000', 'override_closed_day' => true,
        ]))->assertOk()
            ->assertJsonPath('data.invoice_date', '2026-06-14');

        $this->assertEquals($closedDay, $this->glTotalsOn('2026-06-14'));
        $this->assertDatabaseHas('t_account_trans', [
            'trance_type' => 'HP_AGREEMENT_EDIT_REV',
            'trance_no' => $created->json('data.invoice_no').'-R1',
            'Ddate' => today()->format('Y-m-d'),
        ]);
        $this->assertBooksBalance();
    }

    private function payload(array $overrides = []): array
    {
        return array_merge([
            'invoice_date' => '2026-06-14', 'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code, 'schema_type' => 'HP-4', 'store_id' => $this->store->id,
            'down_payment' => 20000, 'down_payment_method' => 'cash', 'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ], $overrides);
    }

    private function state(): array
    {
        $agreement = DB::table('t_hire_purchase_sums')->orderByDesc('id')->first();

        return [
            'agreement' => collect(['schema_type', 'net_amount', 'down_payment', 'advance_applied', 'contract_amount',
                'paid_amount', 'outstanding_amount', 'instalment', 'first_installment_collected', 'status'])
                ->mapWithKeys(fn ($field) => [$field => $agreement->{$field}])->all(),
            'instalments' => DB::table('t_instalments')->where('invoice_no', $agreement->invoice_no)->orderBy('instalment_no')
                ->get(['instalment_no', 'instalment_date', 'instalment_amount', 'amount_pay', 'balance_amount', 'status'])
                ->map(fn ($row) => (array) $row)->all(),
            'gl' => DB::table('t_account_trans')->groupBy('AccCode')->orderBy('AccCode')
                ->selectRaw('AccCode, ROUND(SUM(dr_amount) - SUM(cr_amount), 2) as net')->pluck('net', 'AccCode')
                ->map(fn ($net) => round((float) $net, 2))->filter(fn ($net) => abs($net) > 0.001)->all(),
            'customer_ledger' => round((float) DB::table('t_customer_account_trances')
                ->selectRaw('COALESCE(SUM(dr_amount) - SUM(cr_amount), 0) as net')->value('net'), 2),
            'advance_balance' => round((float) $this->customer->fresh()->advance_balance, 2),
            'stock' => $this->stockInHand(),
        ];
    }

    private function stockInHand(): int
    {
        return (int) DB::table('t_item_movements')->where('item_code', $this->item->item_code)->sum(DB::raw('qun_in - qun_out'));
    }

    private function manager(): User
    {
        $role = Role::create(['name' => 'Manager', 'description' => 'Manager']);
        $user = User::create([
            'username' => 'manager', 'email' => 'manager@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->grant($user, 'hire-purchase', ['can_read' => true, 'can_create' => true]);

        return $user;
    }

    private function grant(User $user, string $module, array $flags): void
    {
        RolePermission::updateOrCreate(
            ['role_id' => $user->role_id, 'module' => $module],
            array_merge(['can_read' => false, 'can_create' => false, 'can_update' => false, 'can_delete' => false], $flags, ['BC' => 'HQ', 'UID' => 'admin'])
        );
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

    private function assertBooksBalance(): void
    {
        $this->assertEqualsWithDelta(
            (float) DB::table('t_account_trans')->sum('dr_amount'),
            (float) DB::table('t_account_trans')->sum('cr_amount'),
            0.001
        );
    }
}
