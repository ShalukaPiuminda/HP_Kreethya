<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\SalesReturnReason;
use App\Models\Store;
use App\Models\User;
use App\Services\StockService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class HpSeizureRescheduleTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private Item $serialItem;
    private MGuarantor $guarantor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::HP_MONTHLY_INTEREST);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $this->customer = Customer::create([
            'Code' => 'CUS-1', 'name' => 'HP Customer', 'NIC' => '901111111V', 'phone' => '0771111111',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-1', 'name' => 'Guarantor', 'NIC' => '882222222V', 'phone' => '0772222222',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        // 2.5% a month over 4 installments = 10% interest, 2% document charge.
        MSchema::create([
            'SchemaType' => 'HP-4', 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 2.5, 'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        // No interest or charges, 10 installments: the reschedule spreads the balance only.
        MSchema::create([
            'SchemaType' => 'RS-10', 'DownpaymentPrecentage' => 0, 'InstallmentRate' => 0, 'NoOfInstallment' => 10,
            'DocumentCharagePrecentage' => 0, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'TV-1', 'item_description' => 'Television', 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 70000, 'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->serialItem = Item::create([
            'item_code' => 'FRIDGE-1', 'item_description' => 'Refrigerator', 'is_batch' => true, 'is_serialized' => true,
            'reorder_level' => 0, 'standard_purchase_price' => 70000, 'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $stock = app(StockService::class);
        $stock->receiveStock('OPEN-1', 'OPENING', 'TV-1', null, $this->store->id, 2, 70000, 100000, 'HQ', 'admin');
        $stock->receiveStock('OPEN-2', 'OPENING', 'FRIDGE-1', 'B1', $this->store->id, 1, 70000, 100000, 'HQ', 'admin', ['SN-001']);
        Sanctum::actingAs($this->user);
    }

    public function test_seizing_order_keeps_agreement_active_until_goods_are_collected(): void
    {
        $agreement = $this->createAgreement();
        $id = $agreement->json('data.id');

        $order = $this->postJson('/api/v1/hp-seizures', [
            'agreement_id' => $id,
            'order_date' => '2026-05-01',
            'reason' => 'Three installments unpaid.',
            'collector_name' => 'Nimal',
        ])->assertCreated()
            ->assertJsonPath('data.status', 'ordered')
            ->assertJsonPath('data.outstanding_at_order', '89600.00')
            ->assertJsonCount(1, 'data.details');
        $seizureNo = $order->json('data.seizure_no');

        // Only one open order per agreement.
        $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $id, 'order_date' => '2026-05-01'])
            ->assertUnprocessable();
        // An open order blocks a reschedule.
        $this->postJson("/api/v1/hp/{$id}/reschedule", $this->reschedulePayload())->assertUnprocessable();

        $this->getJson("/api/v1/hp/{$id}")->assertOk()->assertJsonPath('data.status', 'active');
        $this->getJson('/api/v1/hp-seizures')->assertOk()
            ->assertJsonCount(1, 'data.orders')
            ->assertJsonPath('data.orders.0.seizure_no', $seizureNo);
        $this->getJson("/api/v1/hp-seizures/{$seizureNo}/print")->assertOk()
            ->assertJsonPath('data.agreement.invoice_no', $agreement->json('data.invoice_no'));

        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/cancel", ['reason' => 'Customer settled arrears.'])
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled');
        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $this->collectPayload($order->json('data.details.0.id')))
            ->assertUnprocessable();
    }

    public function test_seizing_order_takes_collector_from_master(): void
    {
        $collectorId = $this->postJson('/api/v1/collectors', ['name' => 'Kamal Perera', 'phone' => '0771234567', 'nic' => '901234567V'])
            ->assertCreated()
            ->json('data.id');
        $this->getJson('/api/v1/collectors')->assertOk()->assertJsonPath('data.0.name', 'Kamal Perera');

        $agreement = $this->createAgreement();
        $this->postJson('/api/v1/hp-seizures', [
            'agreement_id' => $agreement->json('data.id'),
            'order_date' => '2026-05-01',
            'collector_id' => $collectorId,
        ])->assertCreated()
            ->assertJsonPath('data.collector_id', $collectorId)
            ->assertJsonPath('data.collector_name', 'Kamal Perera');

        // Renaming the collector later does not rewrite issued orders.
        $this->putJson("/api/v1/collectors/{$collectorId}", ['name' => 'Kamal P.'])->assertOk();
        $this->getJson('/api/v1/hp-seizures')->assertOk()->assertJsonPath('data.orders.0.collector_name', 'Kamal Perera');

        // Unknown collector is rejected.
        $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $agreement->json('data.id'), 'order_date' => '2026-05-01', 'collector_id' => 99999])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('collector_id');
    }

    public function test_collecting_seized_goods_restocks_them_writes_off_balance_and_closes_agreement(): void
    {
        $agreement = $this->createAgreement();
        $id = $agreement->json('data.id');
        $this->payFirstInstallment($agreement);

        $order = $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $id, 'order_date' => '2026-05-01'])->assertCreated();
        $seizureNo = $order->json('data.seizure_no');

        // Outstanding 67,200; goods re-valued at 40,000 cost -> 27,200 written off.
        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $this->collectPayload($order->json('data.details.0.id')))
            ->assertOk()
            ->assertJsonPath('data.status', 'collected')
            ->assertJsonPath('data.outstanding_at_seizure', '67200.00')
            ->assertJsonPath('data.purchase_value_total', '40000.00')
            ->assertJsonPath('data.resale_value_total', '55000.00')
            ->assertJsonPath('data.written_off_amount', '27200.00');

        $this->getJson("/api/v1/hp/{$id}")->assertOk()
            ->assertJsonPath('data.status', 'seized')
            ->assertJsonPath('data.outstanding_amount', '0.00')
            ->assertJsonPath('data.instalments.3.status', 'cancelled');
        $this->assertDatabaseHas('t_item_movements', ['trans_code' => 'HP-SEIZE', 'trans_no' => $seizureNo, 'item_code' => 'TV-1', 'qun_in' => 1]);
        $this->assertDatabaseHas('hp_status_histories', ['invoice_no' => $agreement->json('data.invoice_no'), 'event' => 'agreement_seized']);
        $this->assertEqualsWithDelta(27200, (float) DB::table('t_account_trans')->where('trance_type', 'HP_SEIZURE')->where('AccCode', '5004')->sum('dr_amount'), 0.001);
        $this->assertBooksBalance();

        $this->getJson('/api/v1/hp-seizures')->assertOk()
            ->assertJsonCount(0, 'data.orders')
            ->assertJsonCount(1, 'data.seized')
            ->assertJsonPath('data.seized.0.stock_status', 'in_stock');
    }

    public function test_seized_batch_item_goes_into_a_new_batch_at_the_resale_price(): void
    {
        $agreement = $this->createAgreement([
            'items' => [['item_code' => 'FRIDGE-1', 'qty' => 1, 'batch_no' => 'B1', 'serial_numbers' => ['SN-001']]],
        ]);
        $order = $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $agreement->json('data.id'), 'order_date' => '2026-05-01'])->assertCreated();
        $seizureNo = $order->json('data.seizure_no');

        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $this->collectPayload($order->json('data.details.0.id')))
            ->assertOk()
            ->assertJsonPath('data.details.0.new_batch_no', "SZ-{$seizureNo}-1")
            ->assertJsonPath('data.stock_status', 'in_stock');

        $batch = ItemBatch::query()->where('batch_no', "SZ-{$seizureNo}-1")->firstOrFail();
        $this->assertSame(1, $batch->qty_in_hand);
        $this->assertSame('55000.00', $batch->sales_price);
        $this->assertSame('40000.00', $batch->purchase_price);
        $this->assertDatabaseHas('t_item_serial_movements', ['trans_code' => 'HP-SEIZE', 'item_serial_no' => 'SN-001', 'qun_in' => 1]);
        $this->assertBooksBalance();

        // Sale screens see which batch and serial are seized goods (for the "Seized" badge).
        $fridge = collect($this->getJson('/api/v1/hp/options')->assertOk()->json('data.items'))->firstWhere('item_code', 'FRIDGE-1');
        $this->assertSame($seizureNo, collect($fridge['batches'])->firstWhere('batch_no', "SZ-{$seizureNo}-1")['seizure_no']);
        $this->assertNull(collect($fridge['batches'])->firstWhere('batch_no', 'B1')['seizure_no']);
        $this->assertSame($seizureNo, collect($fridge['available_serials'])->firstWhere('serial_no', 'SN-001')['seizure_no']);
    }

    public function test_collected_goods_show_agreement_figures_and_resell_at_the_seized_price(): void
    {
        $agreement = $this->createAgreement();
        $this->payFirstInstallment($agreement);
        $order = $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $agreement->json('data.id'), 'order_date' => '2026-05-01'])->assertCreated();
        $seizureNo = $order->json('data.seizure_no');
        $detailId = $order->json('data.details.0.id');

        // Before collection the order already shows where the agreement stands.
        $this->getJson("/api/v1/hp-seizures/{$seizureNo}")->assertOk()
            ->assertJsonPath('data.financials.instalments_paid', 1)
            ->assertJsonPath('data.financials.instalments_remaining', 3);

        // 1 of 4 installments (22,400) paid; interest 8,000 of 89,600 -> 2,000 paid, 6,000 unpaid.
        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $this->collectPayload($detailId))
            ->assertOk()
            ->assertJsonPath('data.stock_status', 'in_stock')
            ->assertJsonPath('data.details.0.qty_in_stock', 1)
            ->assertJsonPath('data.financials.instalments_total', 4)
            ->assertJsonPath('data.financials.instalments_paid', 1)
            ->assertJsonPath('data.financials.instalments_remaining', 3)
            ->assertJsonPath('data.financials.instalment_paid_amount', 22400)
            ->assertJsonPath('data.financials.instalment_remaining_amount', 67200)
            ->assertJsonPath('data.financials.interest_total', 8000)
            ->assertJsonPath('data.financials.interest_paid', 2000)
            ->assertJsonPath('data.financials.interest_unpaid', 6000);

        // The resale price can be changed while the goods are in stock.
        $this->patchJson("/api/v1/hp-seizures/{$seizureNo}/details/{$detailId}/price", ['resale_price' => 52000])
            ->assertOk()
            ->assertJsonPath('data.details.0.resale_price', '52000.00')
            ->assertJsonPath('data.resale_value_total', '52000.00');

        // Sale screens list the seized unit with its own price and history.
        $tv = collect($this->getJson('/api/v1/hp/options')->assertOk()->json('data.items'))->firstWhere('item_code', 'TV-1');
        $this->assertCount(1, $tv['seized_units']);
        $this->assertSame($detailId, $tv['seized_units'][0]['seizure_detail_id']);
        $this->assertEquals(52000, $tv['seized_units'][0]['resale_price']);
        $this->assertEquals(6000, $tv['seized_units'][0]['info']['financials']['interest_unpaid']);

        // Sold on a sales invoice at the seized price (below the item's normal 100,000).
        $invoice = $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-05-12',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 52000,
            'items' => [['item_code' => 'TV-1', 'qty' => 1, 'seizure_detail_id' => $detailId]],
        ])->assertCreated();
        $this->assertDatabaseHas('t_invoice_deils', ['Invoice_no' => $invoice->json('data.Invoice_no'), 'seizure_detail_id' => $detailId, 'Unit_price' => 52000]);

        $this->getJson("/api/v1/hp-seizures/{$seizureNo}")->assertOk()
            ->assertJsonPath('data.stock_status', 'sold')
            ->assertJsonPath('data.details.0.qty_in_stock', 0)
            ->assertJsonPath('data.details.0.sold_on.0.doc', $invoice->json('data.Invoice_no'));
        $this->getJson('/api/v1/hp-seizures')->assertOk()->assertJsonPath('data.summary.seized_in_stock', 0);

        // The seized unit cannot be sold twice.
        $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-05-12',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 52000,
            'items' => [['item_code' => 'TV-1', 'qty' => 1, 'seizure_detail_id' => $detailId]],
        ])->assertUnprocessable();

        // A return puts it back in stock as seized goods.
        $reason = SalesReturnReason::create(['reason' => 'Faulty', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->postJson('/api/v1/sales-returns', [
            'return_date' => '2026-05-13',
            'invoice_no' => $invoice->json('data.Invoice_no'),
            'reason_id' => $reason->id,
            'refund_method' => 'cash',
            'items' => [['invoice_detail_id' => $invoice->json('data.details.0.id'), 'qty' => 1]],
        ])->assertCreated();
        $this->getJson("/api/v1/hp-seizures/{$seizureNo}")->assertOk()
            ->assertJsonPath('data.stock_status', 'in_stock');
    }

    public function test_seized_batch_sells_at_its_own_price_and_is_marked_sold(): void
    {
        // Average pricing would otherwise blend the seized batch with normal stock.
        $this->serialItem->update(['default_batch_price_mode' => 'average']);
        app(StockService::class)->receiveStock('OPEN-3', 'OPENING', 'FRIDGE-1', 'B2', $this->store->id, 1, 70000, 100000, 'HQ', 'admin', ['SN-002']);

        $agreement = $this->createAgreement([
            'items' => [['item_code' => 'FRIDGE-1', 'qty' => 1, 'batch_no' => 'B1', 'serial_numbers' => ['SN-001']]],
        ]);
        $order = $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $agreement->json('data.id'), 'order_date' => '2026-05-01'])->assertCreated();
        $seizureNo = $order->json('data.seizure_no');
        $detailId = $order->json('data.details.0.id');
        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $this->collectPayload($detailId))->assertOk();

        // Current prices are listed batch by batch, with the seized batch flagged.
        $prices = $this->getJson("/api/v1/hp-seizures/{$seizureNo}")->assertOk()
            ->assertJsonPath('data.details.0.current_prices.is_batch', true)
            ->assertJsonPath('data.details.0.current_prices.standard_sales_price', 100000)
            ->json('data.details.0.current_prices.batches');
        $this->assertEquals(100000, collect($prices)->firstWhere('batch_no', 'B2')['sales_price']);
        $this->assertNull(collect($prices)->firstWhere('batch_no', 'B2')['seizure_no']);
        $this->assertSame($seizureNo, collect($prices)->firstWhere('batch_no', "SZ-{$seizureNo}-1")['seizure_no']);

        $this->patchJson("/api/v1/hp-seizures/{$seizureNo}/details/{$detailId}/price", ['resale_price' => 50000])->assertOk();
        $this->assertSame('50000.00', ItemBatch::query()->where('batch_no', "SZ-{$seizureNo}-1")->value('sales_price'));

        $invoice = $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => '2026-05-12',
            'customer_code' => $this->customer->Code,
            'store_id' => $this->store->id,
            'cash_payment' => 50000,
            'items' => [['item_code' => 'FRIDGE-1', 'qty' => 1, 'batch_no' => "SZ-{$seizureNo}-1", 'serial_numbers' => ['SN-001']]],
        ])->assertCreated();
        $this->assertDatabaseHas('t_invoice_deils', ['Invoice_no' => $invoice->json('data.Invoice_no'), 'seizure_detail_id' => $detailId, 'Unit_price' => 50000]);

        $this->getJson("/api/v1/hp-seizures/{$seizureNo}")->assertOk()
            ->assertJsonPath('data.stock_status', 'sold');
        // Sold, so its price can no longer be changed.
        $this->patchJson("/api/v1/hp-seizures/{$seizureNo}/details/{$detailId}/price", ['resale_price' => 45000])->assertUnprocessable();
    }

    public function test_serialized_goods_without_serials_on_record_take_the_serials_entered_at_collection(): void
    {
        // Plain serialized item, sold on an agreement line that carries no serial number.
        Item::create([
            'item_code' => 'PHONE-1', 'item_description' => 'Phone', 'is_batch' => false, 'is_serialized' => true,
            'reorder_level' => 0, 'standard_purchase_price' => 70000, 'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-4', 'OPENING', 'PHONE-1', null, $this->store->id, 1, 70000, 100000, 'HQ', 'admin', ['PH-001']);
        $agreement = $this->createAgreement(['items' => [['item_code' => 'PHONE-1', 'qty' => 1, 'serial_numbers' => ['PH-001']]]]);
        \App\Models\THirePurchaseDetail::query()->where('invoice_no', $agreement->json('data.invoice_no'))->update(['serial_numbers' => json_encode([])]);

        $order = $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $agreement->json('data.id'), 'order_date' => '2026-05-01'])->assertCreated();
        $seizureNo = $order->json('data.seizure_no');
        $detailId = $order->json('data.details.0.id');
        $this->assertSame([], $order->json('data.details.0.serial_numbers'));

        // Without the serial the goods cannot go back into stock.
        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $this->collectPayload($detailId))
            ->assertUnprocessable()
            ->assertJsonValidationErrors('items');

        $payload = $this->collectPayload($detailId);
        $payload['items'][0]['serial_numbers'] = ['PH-SEIZED-1'];
        $this->postJson("/api/v1/hp-seizures/{$seizureNo}/collect", $payload)
            ->assertOk()
            ->assertJsonPath('data.details.0.serial_numbers', ['PH-SEIZED-1'])
            ->assertJsonPath('data.stock_status', 'in_stock');
        $this->assertDatabaseHas('t_item_serial_movements', ['trans_code' => 'HP-SEIZE', 'item_serial_no' => 'PH-SEIZED-1', 'qun_in' => 1]);

        $phone = collect($this->getJson('/api/v1/hp/options')->assertOk()->json('data.items'))->firstWhere('item_code', 'PHONE-1');
        $this->assertSame($seizureNo, collect($phone['available_serials'])->firstWhere('serial_no', 'PH-SEIZED-1')['seizure_no']);
    }

    public function test_reschedule_moves_remaining_balance_to_a_new_agreement_with_smaller_installments(): void
    {
        $agreement = $this->createAgreement();
        $id = $agreement->json('data.id');
        $this->payFirstInstallment($agreement);
        $movementsBefore = DB::table('t_item_movements')->count();

        // Balance 67,200 under HP-4: +10% interest (6,720) +2% document charge (1,344) = 75,264 / 4 = 18,816.
        $this->postJson("/api/v1/hp/{$id}/reschedule/preview", ['schema_type' => 'HP-4'])->assertOk()
            ->assertJsonPath('data.balance', 67200)
            ->assertJsonPath('data.calculation.installment_monthly', 18816);

        $new = $this->postJson("/api/v1/hp/{$id}/reschedule", $this->reschedulePayload(['schema_type' => 'HP-4']))
            ->assertCreated()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.net_amount', '67200.00')
            ->assertJsonPath('data.contract_amount', '75264.00')
            ->assertJsonPath('data.outstanding_amount', '75264.00')
            ->assertJsonPath('data.instalment', '18816.00')
            ->assertJsonPath('data.rescheduled_from_invoice_no', $agreement->json('data.invoice_no'))
            ->assertJsonCount(4, 'data.instalments')
            ->assertJsonPath('data.details.0.net_value', '67200.00');

        $this->getJson("/api/v1/hp/{$id}")->assertOk()
            ->assertJsonPath('data.status', 'rescheduled')
            ->assertJsonPath('data.outstanding_amount', '0.00')
            ->assertJsonPath('data.rescheduled_to_invoice_no', $new->json('data.invoice_no'))
            ->assertJsonPath('data.rescheduled_to.agreement_no', $new->json('data.agreement_no'))
            ->assertJsonPath('data.instalments.1.status', 'cancelled');

        $this->assertSame($movementsBefore, DB::table('t_item_movements')->count(), 'A reschedule must not move stock.');
        $this->assertBooksBalance();

        // The old agreement cannot be rescheduled twice.
        $this->postJson("/api/v1/hp/{$id}/reschedule", $this->reschedulePayload())->assertUnprocessable();
    }

    public function test_reschedule_without_interest_spreads_the_balance(): void
    {
        $agreement = $this->createAgreement();
        $this->payFirstInstallment($agreement);

        $this->postJson('/api/v1/hp/'.$agreement->json('data.id').'/reschedule', $this->reschedulePayload())
            ->assertCreated()
            ->assertJsonPath('data.contract_amount', '67200.00')
            ->assertJsonPath('data.instalment', '6720.00')
            ->assertJsonCount(10, 'data.instalments');
        $this->assertBooksBalance();
    }

    public function test_new_modules_need_role_permission(): void
    {
        $agreement = $this->createAgreement();
        $role = Role::create(['name' => 'Clerk', 'description' => 'Clerk']);
        RolePermission::create([
            'role_id' => $role->id, 'module' => 'hire-purchase', 'can_create' => true, 'can_read' => true,
            'can_update' => true, 'can_delete' => false, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $clerk = User::create(['username' => 'clerk', 'email' => 'clerk@example.com', 'password' => 'password', 'role_id' => $role->id, 'BC' => 'HQ']);
        Sanctum::actingAs($clerk);

        $this->getJson('/api/v1/hp-seizures')->assertForbidden();
        $this->postJson('/api/v1/hp-seizures', ['agreement_id' => $agreement->json('data.id'), 'order_date' => '2026-05-01'])->assertForbidden();
        $this->postJson('/api/v1/hp/'.$agreement->json('data.id').'/reschedule', $this->reschedulePayload())->assertForbidden();
    }

    private function createAgreement(array $overrides = []): \Illuminate\Testing\TestResponse
    {
        // Net 100,000 - 20,000 down = 80,000 + 8,000 interest + 1,600 document charge = 89,600 (4 x 22,400).
        return $this->postJson('/api/v1/hp', array_merge([
            'invoice_date' => '2026-01-01',
            'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code,
            'schema_type' => 'HP-4',
            'store_id' => $this->store->id,
            'down_payment' => 20000,
            'down_payment_method' => 'cash',
            'instalment_due_date' => 1,
            'items' => [['item_code' => 'TV-1', 'qty' => 1]],
        ], $overrides))->assertCreated()
            ->assertJsonPath('data.due_amount', '89600.00');
    }

    private function payFirstInstallment(\Illuminate\Testing\TestResponse $agreement): void
    {
        $this->postJson('/api/v1/installments/'.$agreement->json('data.instalments.0.id').'/pay', [
            'payment_date' => '2026-02-01',
            'amount' => 22400,
            'payment_method' => 'cash',
        ])->assertOk();
    }

    private function collectPayload(int $detailId): array
    {
        return [
            'collected_date' => '2026-05-10',
            'store_id' => $this->store->id,
            'collection_note' => 'Collected from customer home.',
            'items' => [['id' => $detailId, 'purchase_value' => 40000, 'resale_price' => 55000, 'condition_note' => 'Scratched door']],
        ];
    }

    private function reschedulePayload(array $overrides = []): array
    {
        return array_merge([
            'invoice_date' => '2026-05-01',
            'schema_type' => 'RS-10',
            'instalment_due_date' => 5,
            'reason' => 'Customer cannot pay the current installment.',
        ], $overrides);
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
