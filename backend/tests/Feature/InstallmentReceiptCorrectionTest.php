<?php

namespace Tests\Feature;

use App\Models\BankBranch;
use App\Models\BankDetail;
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
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use App\Support\Features;
use Tests\TestCase;

class InstallmentReceiptCorrectionTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private MGuarantor $guarantor;
    private BankDetail $bank;
    private BankBranch $bankBranch;

    private const INSTALMENT_FIELDS = [
        'amount_pay', 'balance_amount', 'cash_payment', 'card_payment', 'cheque_payment', 'bank_transfer',
        'discount', 'penalty_amount', 'penalty_total_amount', 'is_waived', 'status', 'up_date',
    ];

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(
            Features::INSTALLMENT_RECEIPTS,
            Features::INSTALLMENT_CORRECTIONS,
            Features::OPTIONAL_GUARANTORS,
            Features::SPLIT_DOWN_PAYMENT,
            Features::HP_MONTHLY_INTEREST
        );

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUS-HP-1', 'name' => 'HP Customer', 'NIC' => '901111111V', 'phone' => '0771111111',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-HP-1', 'name' => 'Primary Guarantor', 'NIC' => '882222222V', 'phone' => '0772222222',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        MSchema::create([
            'SchemaType' => 'HP-4', 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 10, 'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'HP-TV-1', 'item_description' => 'Hire Purchase Television', 'is_batch' => false,
            'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 70000,
            'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->bank = BankDetail::create(['bank_name' => 'Customer Bank', 'account_no' => 'SOURCE-001', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->bankBranch = BankBranch::create([
            'bank_id' => $this->bank->id, 'branch_name' => 'Colombo', 'branch_code' => 'COL-01', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-HP', 'OPENING', $this->item->item_code, null, $this->store->id, 3, 70000, 100000, 'HQ', 'admin');
        Sanctum::actingAs($this->admin);
    }

    public function test_cancelling_latest_receipt_restores_schedule_agreement_ledgers_and_logs(): void
    {
        [$agreementId, $instalments] = $this->createAgreement();
        $before = $this->state($agreementId);

        // Paid late (penalty applies) and spilling into the 2nd installment.
        $receiptNo = $this->pay($instalments[0]['id'], [
            'payment_date' => '2026-09-01',
            'amount' => (float) $instalments[0]['balance_amount'] + 3000,
        ]);
        $paid = $this->state($agreementId);
        $this->assertNotEquals($before['instalments'], $paid['instalments']);
        $this->assertGreaterThan(0, DB::table('t_hp_installment_payments')->where('collection_no', $receiptNo)->sum('penalty_amount'));

        $this->getJson($this->receiptUrl($receiptNo, '/correction-check'))
            ->assertOk()
            ->assertJsonPath('data.can_cancel', true)
            ->assertJsonPath('data.blockers', []);

        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'Entered on wrong agreement'])
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled');

        $after = $this->state($agreementId);
        $this->assertEquals($before['instalments'], $after['instalments']);
        $this->assertEquals($before['agreement'], $after['agreement']);
        $this->assertEquals($before['gl'], $after['gl'], 'every GL account must net back to the pre-payment balance');
        $this->assertEqualsWithDelta($before['customer_ledger'], $after['customer_ledger'], 0.001);
        $this->assertBooksBalance();

        $this->assertSame(0, DB::table('t_hp_installment_payments')->where('collection_no', $receiptNo)->where('status', '!=', 'cancelled')->count());
        $this->assertSame('Entered on wrong agreement', DB::table('t_hp_installment_payments')->where('collection_no', $receiptNo)->value('cancel_reason'));

        $receipt = $this->getJson($this->receiptUrl($receiptNo))->assertOk();
        $receipt->assertJsonPath('data.status', 'cancelled')->assertJsonPath('data.cancel_reason', 'Entered on wrong agreement');

        $events = $this->loggedEvents();
        $this->assertContains('receipt_cancelled', $events);
        $this->assertContains('cancelled', $events);

        // Already cancelled: cannot be cancelled again.
        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'again'])->assertStatus(422);
    }

    public function test_only_the_latest_receipt_can_be_changed(): void
    {
        [, $instalments] = $this->createAgreement();
        $older = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-15', 'amount' => 5000]);
        $newer = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-16', 'amount' => 3000]);

        $this->postJson($this->receiptUrl($older, '/cancel'), ['reason' => 'mistake'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('receipt');
        $this->assertFalse($this->getJson($this->receiptUrl($older, '/correction-check'))->json('data.can_cancel'));

        $this->postJson($this->receiptUrl($newer, '/cancel'), ['reason' => 'mistake'])->assertOk();
        $this->postJson($this->receiptUrl($older, '/cancel'), ['reason' => 'mistake'])->assertOk();
        $this->assertBooksBalance();
    }

    public function test_edit_replaces_receipt_and_preview_writes_nothing(): void
    {
        [$agreementId, $instalments] = $this->createAgreement();
        $original = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-15', 'amount' => 5000]);
        $paymentCount = DB::table('t_hp_installment_payments')->count();
        $glCount = DB::table('t_account_trans')->count();

        $preview = $this->postJson($this->receiptUrl($original, '/edit'), [
            'reason' => 'Wrong amount',
            'preview' => true,
            'payment_date' => '2026-07-15',
            'amount' => 7000,
            'payment_method' => 'cash',
        ])->assertOk()->assertJsonPath('data.preview', true);
        $this->assertEqualsWithDelta(7000, (float) $preview->json('data.after.amount'), 0.001);
        $this->assertSame($paymentCount, DB::table('t_hp_installment_payments')->count());
        $this->assertSame($glCount, DB::table('t_account_trans')->count());
        $this->assertSame(0, DB::table('t_hp_installment_payments')->where('status', 'cancelled')->count());

        $edited = $this->postJson($this->receiptUrl($original, '/edit'), [
            'reason' => 'Wrong amount',
            'payment_date' => '2026-07-15',
            'amount' => 7000,
            'payment_method' => 'card',
            'bank_detail_id' => $this->bank->id,
        ])->assertOk();
        $newReceipt = $edited->json('data.new_receipt_no');
        $this->assertNotSame($original, $newReceipt);

        $this->getJson($this->receiptUrl($original))->assertOk()
            ->assertJsonPath('data.status', 'cancelled')
            ->assertJsonPath('data.replaced_by_receipt', $newReceipt);
        $this->getJson($this->receiptUrl($newReceipt))->assertOk()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.payment_method', 'card')
            ->assertJsonPath('data.replaces_receipt', $original);

        $agreement = DB::table('t_hire_purchase_sums')->find($agreementId);
        $this->assertEqualsWithDelta(20000 + 7000, (float) $agreement->paid_amount, 0.001);
        $this->assertEqualsWithDelta(7000, (float) DB::table('t_instalments')->where('id', $instalments[0]['id'])->value('card_payment'), 0.001);
        $this->assertEqualsWithDelta(0, (float) DB::table('t_instalments')->where('id', $instalments[0]['id'])->value('cash_payment'), 0.001);
        $this->assertBooksBalance();

        $this->assertContains('receipt_edited', $this->loggedEvents());
    }

    public function test_permission_is_required_and_granted_per_role(): void
    {
        [, $instalments] = $this->createAgreement();
        $receiptNo = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-15', 'amount' => 5000]);

        $manager = $this->manager(['installments' => ['can_read' => true, 'can_create' => true]]);
        Sanctum::actingAs($manager);
        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'mistake'])->assertForbidden();
        $this->postJson($this->receiptUrl($receiptNo, '/edit'), $this->editPayload())->assertForbidden();

        // Super Admin grants cancel only.
        $this->grant($manager, 'installment-corrections', ['can_delete' => true]);
        $this->postJson($this->receiptUrl($receiptNo, '/edit'), $this->editPayload())->assertForbidden();
        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'mistake'])->assertOk();
    }

    public function test_closed_day_is_blocked_unless_super_admin_overrides(): void
    {
        [, $instalments] = $this->createAgreement();
        $receiptNo = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-15', 'amount' => 5000]);
        DayEndBalance::create([
            'BC' => 'HQ', 'close_date' => '2026-07-31', 'opening_balance' => 0, 'closing_balance' => 0,
            'counted_cash' => 0, 'variance' => 0, 'total_dr' => 0, 'total_cr' => 0, 'closed_by' => $this->admin->id,
        ]);

        $manager = $this->manager(['installments' => ['can_read' => true]]);
        $this->grant($manager, 'installment-corrections', ['can_update' => true, 'can_delete' => true]);
        Sanctum::actingAs($manager);
        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'mistake', 'override_closed_day' => true])
            ->assertStatus(422)
            ->assertJsonValidationErrors('day_closed');
        $this->assertFalse($this->getJson($this->receiptUrl($receiptNo, '/correction-check'))->json('data.can_cancel'));

        Sanctum::actingAs($this->admin);
        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'late fix'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('day_closed');
        $this->getJson($this->receiptUrl($receiptNo, '/correction-check'))
            ->assertJsonPath('data.day_closed', true)
            ->assertJsonPath('data.can_override_closed_day', true);

        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'late fix', 'override_closed_day' => true])->assertOk();

        // The closed day stays frozen: the reversal is dated today.
        $reversalDates = DB::table('t_account_trans')->where('trance_type', 'HP_INSTALLMENT_CANCEL')->pluck('Ddate')->unique();
        $this->assertCount(1, $reversalDates);
        $this->assertSame(today()->format('Y-m-d'), substr((string) $reversalDates->first(), 0, 10));
        $this->assertTrue((bool) DB::table('t_hp_installment_payments')->where('collection_no', $receiptNo)->value('closed_day_override'));
        $this->assertBooksBalance();
    }

    public function test_cheque_receipt_cancels_pending_cheque_and_blocks_once_cleared(): void
    {
        [, $instalments] = $this->createAgreement();
        $cheque = [
            'bank_id' => $this->bank->id, 'bank_branch_id' => $this->bankBranch->id,
            'cheque_no' => 'CHQ-1', 'account_no' => '900-1', 'due_date' => '2026-07-20',
        ];
        $first = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-15', 'amount' => 5000, 'payment_method' => 'cheque', 'cheque' => $cheque]);

        $this->postJson($this->receiptUrl($first, '/cancel'), ['reason' => 'wrong cheque'])->assertOk();
        $this->assertSame('cancelled', DB::table('t_cus_cheques')->where('trans_no', $first)->value('status'));
        $this->assertSame(1, DB::table('cheque_status_histories')->where('to_status', 'cancelled')->count());

        $second = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-16', 'amount' => 5000, 'payment_method' => 'cheque', 'cheque' => ['cheque_no' => 'CHQ-2'] + $cheque]);
        DB::table('t_cus_cheques')->where('trans_no', $second)->update(['status' => 'passed']);
        $this->postJson($this->receiptUrl($second, '/cancel'), ['reason' => 'mistake'])->assertStatus(422);
        $this->assertBooksBalance();
    }

    public function test_first_installment_collected_at_sale_cannot_be_changed(): void
    {
        MSchema::create([
            'SchemaType' => 'HP-FIRST', 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 10, 'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5,
            'CollectFirstInstallment' => true, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $agreement = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-01-01', 'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code, 'schema_type' => 'HP-FIRST', 'store_id' => $this->store->id,
            'down_payment' => 20000, 'first_installment_amount' => 22400, 'down_payment_method' => 'cash',
            'instalment_due_date' => 1, 'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();
        $receiptNo = DB::table('t_hp_installment_payments')->where('invoice_no', $agreement->json('data.invoice_no'))->value('collection_no');
        $this->assertSame('agreement', DB::table('t_hp_installment_payments')->where('collection_no', $receiptNo)->value('source'));

        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'mistake'])->assertStatus(422);
    }

    public function test_cancelled_payments_are_excluded_from_hp_dashboard_collections(): void
    {
        [, $instalments] = $this->createAgreement();
        $receiptNo = $this->pay($instalments[0]['id'], ['payment_date' => '2026-07-15', 'amount' => 5000]);
        $this->postJson($this->receiptUrl($receiptNo, '/cancel'), ['reason' => 'mistake'])->assertOk();

        $this->assertSame(0.0, (float) DB::table('t_hp_installment_payments')->where('status', 'posted')->sum('total_amount'));
        $dashboard = $this->getJson('/api/v1/hp/dashboard?from=2026-07-01&to=2026-07-31')->assertOk();
        $this->assertStringNotContainsString('5000', json_encode($dashboard->json('data.collections') ?? []));
    }

    // ─── helpers ─────────────────────────────────────────────

    /** @return array{0: int, 1: array} */
    private function createAgreement(): array
    {
        $response = $this->postJson('/api/v1/hp', [
            'invoice_date' => '2026-06-14', 'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code, 'schema_type' => 'HP-4', 'store_id' => $this->store->id,
            'down_payment' => 20000, 'down_payment_method' => 'cash', 'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ])->assertCreated();

        return [$response->json('data.id'), $response->json('data.instalments')];
    }

    private function pay(int $instalmentId, array $data): string
    {
        return $this->postJson("/api/v1/installments/{$instalmentId}/pay", $data + ['payment_method' => 'cash'])
            ->assertOk()
            ->json('data.receipt_no');
    }

    private function editPayload(): array
    {
        return ['reason' => 'fix', 'payment_date' => '2026-07-15', 'amount' => 4000, 'payment_method' => 'cash'];
    }

    private function receiptUrl(string $receiptNo, string $suffix = ''): string
    {
        return '/api/v1/hp/installment-receipts/'.urlencode($receiptNo).$suffix;
    }

    private function state(int $agreementId): array
    {
        $agreement = DB::table('t_hire_purchase_sums')->find($agreementId);

        return [
            'agreement' => [
                'status' => $agreement->status,
                'paid_amount' => round((float) $agreement->paid_amount, 2),
                'outstanding_amount' => round((float) $agreement->outstanding_amount, 2),
            ],
            'instalments' => DB::table('t_instalments')->where('invoice_no', $agreement->invoice_no)->orderBy('instalment_no')->get()
                ->map(fn ($row) => collect(self::INSTALMENT_FIELDS)->mapWithKeys(fn ($field) => [
                    $field => is_numeric($row->{$field}) ? round((float) $row->{$field}, 2) : $row->{$field},
                ])->all())->all(),
            'gl' => DB::table('t_account_trans')->where('BC', 'HQ')->groupBy('AccCode')->orderBy('AccCode')
                ->selectRaw('AccCode, ROUND(SUM(dr_amount) - SUM(cr_amount), 2) as net')->pluck('net', 'AccCode')
                ->map(fn ($net) => round((float) $net, 2))->filter(fn ($net) => abs($net) > 0.001)->all(),
            'customer_ledger' => round((float) DB::table('t_customer_account_trances')->where('customer_code', $this->customer->Code)
                ->selectRaw('COALESCE(SUM(dr_amount) - SUM(cr_amount), 0) as net')->value('net'), 2),
        ];
    }

    private function manager(array $permissions): User
    {
        $role = Role::create(['name' => 'Manager', 'description' => 'Manager']);
        $user = User::create([
            'username' => 'manager', 'email' => 'manager@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        foreach ($permissions as $module => $flags) {
            $this->grant($user, $module, $flags);
        }

        return $user;
    }

    private function grant(User $user, string $module, array $flags): void
    {
        RolePermission::updateOrCreate(
            ['role_id' => $user->role_id, 'module' => $module],
            array_merge(['can_read' => false, 'can_create' => false, 'can_update' => false, 'can_delete' => false], $flags, ['BC' => 'HQ', 'UID' => 'admin'])
        );
    }

    private function loggedEvents(): \Illuminate\Support\Collection
    {
        app(ActivityLogger::class)->flush();

        return DB::table('activity_logs')->pluck('event');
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
