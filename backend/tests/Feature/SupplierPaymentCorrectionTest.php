<?php

namespace Tests\Feature;

use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\Item;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SupplierPaymentCorrectionTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private Supplier $supplier;
    private Store $store;
    private Item $item;
    private BankDetail $bank;
    private BankBranch $branch;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        $this->admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->supplier = Supplier::create([
            'Code' => 'SUP-COR-1', 'name' => 'Correction Supplier', 'type' => 'normal', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'COR-ITEM', 'item_description' => 'Correction Item', 'is_batch' => true,
            'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 0,
            'standard_sales_price' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->bank = BankDetail::create(['bank_name' => 'Main Bank', 'account_no' => '001-100', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->branch = BankBranch::create([
            'bank_id' => $this->bank->id, 'branch_name' => 'Head Office', 'branch_code' => '001', 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        Sanctum::actingAs($this->admin);
    }

    public function test_payment_with_multiple_cheques_creates_one_cheque_each(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');

        $payment = $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 1000,
            'cash_payment' => 200,
            'cheques' => [$this->cheque('CHQ-1', 500), $this->cheque('CHQ-2', 300)],
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 1000]],
        ]))->assertCreated()
            ->assertJsonPath('data.cheque_payment', '800.00')
            ->assertJsonCount(2, 'data.cheques')
            ->assertJsonPath('data.revisions.0.action', 'created');

        $this->assertSame(2, DB::table('t_sup_cheques')->where('trans_no', $payment->json('data.Payment_no'))->count());
        $this->assertDatabaseHas('t_purchases_sums', ['Invoice_no' => $grn, 'paid_amount' => 1000, 'payment_status' => 'paid']);
        $this->assertBooksBalance();
    }

    public function test_supplier_cheque_account_number_comes_from_selected_bank(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');
        $cheque = $this->cheque('CHQ-NOACC', 400);
        unset($cheque['account_no']);

        $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 400,
            'cheques' => [$cheque],
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 400]],
        ]))->assertCreated();

        $this->assertDatabaseHas('t_sup_cheques', ['cheques_no' => 'CHQ-NOACC', 'acc_no' => '001-100']);
    }

    public function test_payments_must_balance_with_cheque_total(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');

        $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 1000,
            'cash_payment' => 100,
            'cheques' => [$this->cheque('CHQ-1', 500)],
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 1000]],
        ]))->assertUnprocessable()->assertJsonValidationErrors('payment_amount');
    }

    public function test_edit_rebalances_invoices_and_replaces_cheques(): void
    {
        $first = $this->createGrn(1000, '2026-06-01');
        $second = $this->createGrn(500, '2026-06-02');

        $paymentId = $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 1000,
            'cheques' => [$this->cheque('CHQ-OLD', 1000)],
            'allocations' => [['purchase_invoice_no' => $first, 'amount' => 1000]],
        ]))->assertCreated()->json('data.id');

        $this->putJson("/api/v1/supplier-payments/{$paymentId}", $this->payload([
            'reason' => 'Wrong invoice split',
            'payment_amount' => 900,
            'cash_payment' => 300,
            'cheques' => [$this->cheque('CHQ-NEW', 600)],
            'allocations' => [
                ['purchase_invoice_no' => $first, 'amount' => 400],
                ['purchase_invoice_no' => $second, 'amount' => 500],
            ],
        ]))->assertOk()
            ->assertJsonPath('data.edit_count', 1)
            ->assertJsonPath('data.Payment_Amount', '900.00')
            ->assertJsonPath('data.last_edit_reason', 'Wrong invoice split');

        $this->assertDatabaseHas('t_purchases_sums', ['Invoice_no' => $first, 'paid_amount' => 400, 'payment_status' => 'partial']);
        $this->assertDatabaseHas('t_purchases_sums', ['Invoice_no' => $second, 'paid_amount' => 500, 'payment_status' => 'paid']);
        $this->assertDatabaseHas('t_sup_cheques', ['cheques_no' => 'CHQ-OLD', 'status' => 'cancelled']);
        $this->assertDatabaseHas('t_sup_cheques', ['cheques_no' => 'CHQ-NEW', 'status' => 'pending']);
        $this->assertSame(2, DB::table('t_supplier_payment_revisions')->count());
        $this->assertEqualsWithDelta(900, $this->supplierLedgerNet(), 0.001);
        // GRNs of 1500 less 900 paid.
        $this->assertEqualsWithDelta(-600, $this->glNet('2001'), 0.001);
        $this->assertEqualsWithDelta($this->fullSupplierLedgerNet(), $this->glNet('2001'), 0.001);
        $this->assertEqualsWithDelta(-300, $this->glNet('1001'), 0.001);
        $this->assertBooksBalance();
    }

    public function test_cancel_reverses_and_keeps_record(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');
        $paymentId = $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 600,
            'cash_payment' => 100,
            'cheques' => [$this->cheque('CHQ-1', 500)],
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 600]],
        ]))->assertCreated()->json('data.id');

        $this->postJson("/api/v1/supplier-payments/{$paymentId}/cancel", ['reason' => 'Duplicate entry'])
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled')
            ->assertJsonPath('data.cancel_reason', 'Duplicate entry');

        $this->assertDatabaseHas('t_purchases_sums', ['Invoice_no' => $grn, 'paid_amount' => 0, 'payment_status' => 'unpaid']);
        $this->assertDatabaseHas('t_sup_cheques', ['cheques_no' => 'CHQ-1', 'status' => 'cancelled']);
        // The cheque's bank withdrawal is reversed and kept as void.
        $this->assertDatabaseHas('t_bank_entries', ['source_type' => 'supplier_cheque', 'entry_type' => 'withdrawal', 'status' => 'void']);
        $this->assertEqualsWithDelta(0, (float) DB::table('t_account_trans')->where('AccCode', '1002')->sum(DB::raw('dr_amount - cr_amount')), 0.001);
        // Only the unpaid GRN remains.
        $this->assertEqualsWithDelta(-1000, $this->glNet('2001'), 0.001);
        $this->assertEqualsWithDelta($this->fullSupplierLedgerNet(), $this->glNet('2001'), 0.001);
        $this->assertEqualsWithDelta(0, $this->glNet('1001'), 0.001);
        $this->assertEqualsWithDelta(0, $this->supplierLedgerNet(), 0.001);
        $this->assertBooksBalance();

        $this->postJson("/api/v1/supplier-payments/{$paymentId}/cancel", ['reason' => 'Again'])
            ->assertUnprocessable()->assertJsonValidationErrors('payment');

        $this->getJson('/api/v1/supplier-payments/outstanding?supplier_code='.$this->supplier->Code)
            ->assertJsonPath('data.total_outstanding', 1000);
    }

    public function test_released_cheque_blocks_changes(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');
        $paymentId = $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 500,
            'cheques' => [$this->cheque('CHQ-1', 500)],
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 500]],
        ]))->assertCreated()->json('data.id');

        $chequeId = DB::table('t_sup_cheques')->where('cheques_no', 'CHQ-1')->value('id');
        $this->postJson("/api/v1/cheques/supplier/{$chequeId}/pass", [
            'action_date' => '2026-06-20',
            'bank_detail_id' => $this->bank->id,
        ])->assertOk();

        $this->getJson("/api/v1/supplier-payments/{$paymentId}/correction-check")
            ->assertOk()
            ->assertJsonPath('data.can_edit', false);
        $this->postJson("/api/v1/supplier-payments/{$paymentId}/cancel", ['reason' => 'Too late'])
            ->assertUnprocessable();
    }

    public function test_permission_is_required(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');
        $paymentId = $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_amount' => 300,
            'cash_payment' => 300,
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 300]],
        ]))->assertCreated()->json('data.id');

        $role = Role::create(['name' => 'Manager', 'description' => 'Manager']);
        $manager = User::create([
            'username' => 'manager', 'email' => 'manager@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->grant($role, 'purchases', ['can_read' => true, 'can_create' => true]);
        Sanctum::actingAs($manager);

        $edit = $this->payload([
            'reason' => 'Fix amount',
            'payment_amount' => 200,
            'cash_payment' => 200,
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 200]],
        ]);
        $this->putJson("/api/v1/supplier-payments/{$paymentId}", $edit)->assertForbidden();
        $this->postJson("/api/v1/supplier-payments/{$paymentId}/cancel", ['reason' => 'x x x'])->assertForbidden();

        $this->grant($role, 'supplier-payment-corrections', ['can_update' => true]);
        $this->putJson("/api/v1/supplier-payments/{$paymentId}", $edit)->assertOk();
        $this->postJson("/api/v1/supplier-payments/{$paymentId}/cancel", ['reason' => 'x x x'])->assertForbidden();
    }

    public function test_statement_lists_payments_with_details(): void
    {
        $grn = $this->createGrn(1000, '2026-06-01');
        $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_date' => '2026-06-10',
            'payment_amount' => 300,
            'cash_payment' => 300,
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 300]],
        ]))->assertCreated();
        $cancelId = $this->postJson('/api/v1/supplier-payments', $this->payload([
            'payment_date' => '2026-06-11',
            'payment_amount' => 200,
            'cheques' => [$this->cheque('CHQ-1', 200)],
            'allocations' => [['purchase_invoice_no' => $grn, 'amount' => 200]],
        ]))->assertCreated()->json('data.id');
        $this->postJson("/api/v1/supplier-payments/{$cancelId}/cancel", ['reason' => 'Wrong supplier'])->assertOk();

        $this->getJson('/api/v1/supplier-payments/statement?supplier_code='.$this->supplier->Code)
            ->assertOk()
            ->assertJsonPath('data.summary.payment_count', 1)
            ->assertJsonPath('data.summary.cancelled_count', 1)
            ->assertJsonPath('data.summary.total_paid', 300)
            ->assertJsonPath('data.summary.current_outstanding', 700)
            ->assertJsonCount(2, 'data.payments')
            ->assertJsonPath('data.payments.0.running_total', 300)
            ->assertJsonPath('data.payments.1.status', 'cancelled')
            ->assertJsonPath('data.payments.1.cheques.0.cheques_no', 'CHQ-1')
            ->assertJsonPath('data.payments.1.revisions.1.action', 'cancelled');

        $this->getJson('/api/v1/supplier-payments/statement?include_cancelled=0&supplier_code='.$this->supplier->Code)
            ->assertJsonCount(1, 'data.payments');
    }

    private function createGrn(float $amount, string $date): string
    {
        return $this->postJson('/api/v1/purchase-receipts', [
            'invoice_date' => $date,
            'supplier_code' => $this->supplier->Code,
            'store_id' => $this->store->id,
            'items' => [[
                'item_code' => $this->item->item_code,
                'qty' => 1,
                'unit_price' => $amount,
                'sales_price' => $amount * 2,
                'batch_no' => 'B-'.uniqid(),
            ]],
        ])->assertCreated()->json('data.Invoice_no');
    }

    private function payload(array $overrides): array
    {
        return array_merge([
            'payment_date' => '2026-06-15',
            'supplier_code' => $this->supplier->Code,
        ], $overrides);
    }

    private function cheque(string $number, float $amount): array
    {
        return [
            'bank_id' => $this->bank->id,
            'bank_branch_id' => $this->branch->id,
            'cheque_no' => $number,
            'account_no' => '001-100',
            'release_date' => '2026-06-20',
            'amount' => $amount,
        ];
    }

    private function grant(Role $role, string $module, array $flags): void
    {
        RolePermission::updateOrCreate(
            ['role_id' => $role->id, 'module' => $module],
            array_merge(['can_read' => false, 'can_create' => false, 'can_update' => false, 'can_delete' => false], $flags, ['BC' => 'HQ', 'UID' => 'admin'])
        );
    }

    /** Net supplier-ledger debit from supplier payments (payments minus reversals). */
    private function supplierLedgerNet(): float
    {
        $rows = DB::table('t_sup_purchase_trances')->whereIn('trance_type', ['SUPPLIER_PAYMENT', 'SUP_PAYMENT_REV']);
        $this->assertLessThanOrEqual(
            20,
            DB::table('t_sup_purchase_trances')->max(DB::raw('LENGTH(trance_type)')),
            'Supplier ledger type codes must fit varchar(20).'
        );

        return (float) (clone $rows)->sum('dr_amount') - (float) (clone $rows)->sum('cr_amount');
    }

    /** Net debit (dr - cr) on one GL account. */
    /** Dr - Cr of the whole supplier ledger; GL Accounts Payable must equal it. */
    private function fullSupplierLedgerNet(): float
    {
        return (float) DB::table('t_sup_purchase_trances')->sum(DB::raw('dr_amount - cr_amount'));
    }

    private function glNet(string $code): float
    {
        return (float) DB::table('t_account_trans')->where('AccCode', $code)->sum(DB::raw('dr_amount - cr_amount'));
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
