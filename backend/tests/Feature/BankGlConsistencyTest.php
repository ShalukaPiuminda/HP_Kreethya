<?php

namespace Tests\Feature;

use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\MSchema;
use App\Models\Role;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Services\BankBalanceService;
use App\Services\StockService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * GL 1002 Bank must equal the total of the bank books, and GL 2001 must follow the
 * supplier ledger for payments. Covers supplier payments (post, edit, cancel) and
 * HP down payments by bank transfer / card.
 */
class BankGlConsistencyTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Supplier $supplier;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private MGuarantor $guarantor;
    private BankDetail $bank;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::OPTIONAL_GUARANTORS, Features::HP_AGREEMENT_EDIT, Features::SPLIT_DOWN_PAYMENT);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->user = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->supplier = Supplier::create(['Code' => 'SUP-G-1', 'name' => 'GL Supplier', 'type' => 'normal', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->customer = Customer::create([
            'Code' => 'CUS-G-1', 'name' => 'GL Customer', 'NIC' => '901111113V', 'phone' => '0771111113',
            'address' => 'Colombo', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->guarantor = MGuarantor::create([
            'Code' => 'GUA-G-1', 'name' => 'Guarantor', 'NIC' => '882222223V', 'phone' => '0772222223',
            'address' => 'Colombo', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        MSchema::create([
            'SchemaType' => 'HP-4', 'DownpaymentPrecentage' => 20, 'InstallmentRate' => 10, 'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2, 'PanaltyCharage' => 2.5, 'GracePeriodDays' => 5,
            'CollectFirstInstallment' => false, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'GL-ITEM', 'item_description' => 'GL Test Item', 'is_batch' => false,
            'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 70000,
            'standard_sales_price' => 100000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        app(StockService::class)->receiveStock('OPEN-GL', 'OPENING', $this->item->item_code, null, $this->store->id, 5, 70000, 100000, 'HQ', 'admin');
        $this->bank = BankDetail::create(['bank_name' => 'Current Account Bank', 'account_no' => '100-1', 'BC' => 'HQ', 'UID' => 'admin']);

        Sanctum::actingAs($this->user);
    }

    public function test_bank_transfer_supplier_payment_moves_gl_bank_and_payables(): void
    {
        $grn = $this->createGrn(1000);
        $this->paySupplier(['payment_amount' => 1000, 'bank_transfer' => 1000, 'bank_detail_id' => $this->bank->id], $grn);

        $this->assertEqualsWithDelta(-1000, $this->glNet('1002'), 0.001);
        $this->assertEqualsWithDelta(1000, $this->glNet('2001'), 0.001);
        $this->assertPaymentsMatchSupplierLedger();
        $this->assertBanksAgree();
    }

    public function test_cash_supplier_payment_credits_cash_not_bank(): void
    {
        $grn = $this->createGrn(800);
        $this->paySupplier(['payment_amount' => 800, 'cash_payment' => 800], $grn);

        $this->assertEqualsWithDelta(-800, $this->glNet('1001'), 0.001);
        $this->assertEqualsWithDelta(0, $this->glNet('1002'), 0.001);
        $this->assertPaymentsMatchSupplierLedger();
        $this->assertBanksAgree();
    }

    public function test_edit_and_cancel_keep_bank_and_payables_balanced(): void
    {
        $grn = $this->createGrn(1000);
        $id = $this->paySupplier(['payment_amount' => 1000, 'bank_transfer' => 1000, 'bank_detail_id' => $this->bank->id], $grn);

        $this->putJson("/api/v1/supplier-payments/{$id}", [
            'payment_date' => '2026-06-16',
            'supplier_code' => $this->supplier->Code,
            'reason' => 'Part cash',
            'payment_amount' => 700,
            'cash_payment' => 200,
            'card_payment' => 500,
            'bank_detail_id' => $this->bank->id,
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 700]],
        ])->assertOk();

        $this->assertEqualsWithDelta(-500, $this->glNet('1002'), 0.001);
        $this->assertEqualsWithDelta(-200, $this->glNet('1001'), 0.001);
        $this->assertEqualsWithDelta(700, $this->glNet('2001'), 0.001);
        $this->assertPaymentsMatchSupplierLedger();
        $this->assertBanksAgree();

        $this->postJson("/api/v1/supplier-payments/{$id}/cancel", ['reason' => 'Duplicate'])->assertOk();

        $this->assertEqualsWithDelta(0, $this->glNet('1002'), 0.001);
        $this->assertEqualsWithDelta(0, $this->glNet('1001'), 0.001);
        $this->assertEqualsWithDelta(0, $this->glNet('2001'), 0.001);
        $this->assertPaymentsMatchSupplierLedger();
        $this->assertBanksAgree();
    }

    public function test_bank_transfer_hp_down_payment_shows_in_the_bank_book(): void
    {
        $agreement = $this->postJson('/api/v1/hp', $this->hpPayload([
            'down_payment_method' => 'bank_transfer',
            'bank_detail_id' => $this->bank->id,
        ]))->assertCreated();
        $invoiceNo = $agreement->json('data.invoice_no');

        $this->assertDatabaseHas('t_hp_down_payments', [
            'receipt_no' => $invoiceNo.'-DP', 'bank_detail_id' => $this->bank->id, 'status' => 'posted',
        ]);
        $agreement->assertJsonPath('data.down_payments.0.bank_detail_id', $this->bank->id);

        $book = $this->getJson("/api/v1/banking/book?bank_detail_id={$this->bank->id}&from=2026-06-01&to=2026-06-30")->assertOk();
        $book->assertJsonPath('data.rows.0.source', 'hp_down_payment');
        $this->assertGreaterThan(0, $this->glNet('1002'));
        $this->assertBanksAgree();

        // A later balance collection by card is also a bank receipt.
        $partial = $this->postJson('/api/v1/hp', $this->hpPayload([
            'down_payment_received' => 5000,
            'down_payment_method' => 'card',
            'bank_detail_id' => $this->bank->id,
        ]))->assertCreated();
        $outstanding = (float) $partial->json('data.down_payment_outstanding');
        $this->assertGreaterThan(0, $outstanding);
        $this->postJson('/api/v1/hp/'.$partial->json('data.id').'/down-payment', [
            'payment_date' => '2026-06-20',
            'amount' => $outstanding,
            'payment_method' => 'card',
            'bank_detail_id' => $this->bank->id,
        ])->assertOk();
        $this->assertDatabaseHas('t_hp_down_payments', [
            'receipt_no' => $partial->json('data.invoice_no').'-DP2', 'payment_method' => 'card', 'bank_detail_id' => $this->bank->id,
        ]);
        $this->assertBanksAgree();
    }

    public function test_editing_an_agreement_cancels_the_old_down_payment_receipt(): void
    {
        $created = $this->postJson('/api/v1/hp', $this->hpPayload([
            'down_payment_method' => 'bank_transfer',
            'bank_detail_id' => $this->bank->id,
        ]))->assertCreated();
        $id = $created->json('data.id');
        $invoiceNo = $created->json('data.invoice_no');

        $this->putJson("/api/v1/hp/{$id}", $this->hpPayload([
            'down_payment' => 25000,
            'down_payment_method' => 'bank_transfer',
            'bank_detail_id' => $this->bank->id,
            'reason' => 'Bigger down payment',
        ]))->assertOk();

        $this->assertDatabaseHas('t_hp_down_payments', ['receipt_no' => $invoiceNo.'-DP', 'status' => 'cancelled']);
        $this->assertDatabaseHas('t_hp_down_payments', ['receipt_no' => $invoiceNo.'-E1-DP', 'status' => 'posted']);
        $this->assertBanksAgree();
    }

    public function test_backfill_posts_missing_gl_once_and_lists_unassigned_down_payments(): void
    {
        $grn = $this->createGrn(1000);
        $this->paySupplier(['payment_amount' => 1000, 'bank_transfer' => 600, 'cash_payment' => 400, 'bank_detail_id' => $this->bank->id], $grn);
        $hp = $this->postJson('/api/v1/hp', $this->hpPayload([
            'down_payment_method' => 'bank_transfer',
            'bank_detail_id' => $this->bank->id,
        ]))->assertCreated();

        // Simulate the old data: no supplier payment GL, no down payment record.
        DB::table('t_account_trans')->where('trance_type', 'SUPPLIER_PAYMENT')->delete();
        DB::table('t_hp_down_payments')->delete();

        $migration = require database_path('migrations/2026_12_10_000004_backfill_supplier_payment_gl_and_hp_down_payments.php');
        $migration->up();
        $migration->up();

        $this->assertSame(3, DB::table('t_account_trans')->where('trance_type', 'SUPPLIER_PAYMENT')->count());
        $this->assertEqualsWithDelta(1000, $this->glNet('2001'), 0.001);
        $this->assertEqualsWithDelta(-400, $this->glNet('1001'), 0.001);
        $this->assertSame(1, DB::table('t_hp_down_payments')->count());
        $this->assertDatabaseHas('t_hp_down_payments', [
            'receipt_no' => $hp->json('data.invoice_no').'-DP', 'invoice_no' => $hp->json('data.invoice_no'), 'bank_detail_id' => null,
        ]);

        // Until the bank is assigned, the overview lists the receipt.
        $summary = $this->getJson('/api/v1/banking/summary?from=2026-06-01&to=2026-06-30')->assertOk();
        $this->assertContains($hp->json('data.invoice_no').'-DP', collect($summary->json('data.unassigned'))->pluck('ref')->all());

        DB::table('t_hp_down_payments')->update(['bank_detail_id' => $this->bank->id]);
        $this->assertBanksAgree();
    }

    private function assertBanksAgree(): void
    {
        $balances = app(BankBalanceService::class)->balances('HQ', '2026-12-31');
        $this->assertEqualsWithDelta(0, $balances['unallocated'], 0.001, 'GL 1002 must equal the total of the bank books.');
        $this->assertEqualsWithDelta(
            0,
            (float) DB::table('t_account_trans')->sum(DB::raw('dr_amount - cr_amount')),
            0.001,
            'The trial balance must balance.'
        );
    }

    /** GL 2001 movement from payments equals the net supplier-ledger payments (GRNs post no GL yet). */
    private function assertPaymentsMatchSupplierLedger(): void
    {
        $ledger = DB::table('t_sup_purchase_trances')->whereIn('trance_type', ['SUPPLIER_PAYMENT', 'SUP_PAYMENT_REV']);
        $net = (float) (clone $ledger)->sum('dr_amount') - (float) (clone $ledger)->sum('cr_amount');
        $this->assertEqualsWithDelta($net, $this->glNet('2001'), 0.001);
    }

    private function glNet(string $code): float
    {
        return (float) DB::table('t_account_trans')->where('BC', 'HQ')->where('AccCode', $code)->sum(DB::raw('dr_amount - cr_amount'));
    }

    private function createGrn(float $amount): string
    {
        return $this->postJson('/api/v1/purchase-receipts', [
            'invoice_date' => '2026-06-14',
            'supplier_code' => $this->supplier->Code,
            'store_id' => $this->store->id,
            'items' => [[
                'item_code' => $this->item->item_code,
                'qty' => 1,
                'unit_price' => $amount,
                'sales_price' => $amount * 2,
            ]],
        ])->assertCreated()->json('data.Invoice_no');
    }

    private function paySupplier(array $methods, string $grn): int
    {
        return (int) $this->postJson('/api/v1/supplier-payments', array_merge([
            'payment_date' => '2026-06-15',
            'supplier_code' => $this->supplier->Code,
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => $methods['payment_amount']]],
        ], $methods))->assertCreated()->json('data.id');
    }

    private function hpPayload(array $overrides = []): array
    {
        return array_merge([
            'invoice_date' => '2026-06-14', 'customer_code' => $this->customer->Code,
            'guarantor_1_code' => $this->guarantor->Code, 'schema_type' => 'HP-4', 'store_id' => $this->store->id,
            'down_payment' => 20000, 'down_payment_method' => 'cash', 'instalment_due_date' => 15,
            'items' => [['item_code' => $this->item->item_code, 'qty' => 1]],
        ], $overrides);
    }
}
