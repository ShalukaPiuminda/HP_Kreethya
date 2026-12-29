<?php

namespace Tests\Feature;

use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\DayEndBalance;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Role;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BankingTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Supplier $supplier;
    private Customer $customer;
    private Store $store;
    private Item $item;
    private BankDetail $bank;
    private BankDetail $savings;
    private BankBranch $branch;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $this->supplier = Supplier::create(['Code' => 'SUP-B-1', 'name' => 'Bank Supplier', 'type' => 'normal', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->customer = Customer::create([
            'Code' => 'CUS-B-1', 'name' => 'Bank Customer', 'NIC' => '901111112V', 'phone' => '0771111112',
            'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->item = Item::create([
            'item_code' => 'BANK-ITEM', 'item_description' => 'Bank Test Item', 'is_batch' => true, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 0, 'standard_sales_price' => 0, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        ItemBatch::create([
            'batch_no' => 'BANK-BATCH', 'item_code' => $this->item->item_code, 'store_id' => $this->store->id,
            'purchase_price' => 300, 'sales_price' => 500, 'qty_in_hand' => 10, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->bank = BankDetail::create(['bank_name' => 'Current Account Bank', 'account_no' => '100-1', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->savings = BankDetail::create(['bank_name' => 'Savings Bank', 'account_no' => '200-2', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->branch = BankBranch::create([
            'bank_id' => $this->bank->id, 'branch_name' => 'Head Office', 'branch_code' => '001', 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        Sanctum::actingAs($this->user);
    }

    public function test_supplier_cheque_is_a_withdrawal_on_the_cheque_date(): void
    {
        $chequeId = $this->paySupplierByCheque(300, '2026-06-18');

        $this->assertDatabaseHas('t_bank_entries', [
            'invoice_no' => "SUP-CHQ-{$chequeId}-WDL",
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'withdrawal',
            'source_type' => 'supplier_cheque',
            'amount' => 300,
        ]);
        $this->assertEqualsWithDelta(-300, $this->glBank(), 0.001);

        // Before the cheque date the money is still in the bank.
        $before = $this->getJson("/api/v1/banking/book?bank_detail_id={$this->bank->id}&from=2026-06-01&to=2026-06-17")->assertOk();
        $this->assertEqualsWithDelta(0, $before->json('data.closing_balance'), 0.001);

        $book = $this->getJson("/api/v1/banking/book?bank_detail_id={$this->bank->id}&from=2026-06-01&to=2026-06-30")->assertOk();
        $this->assertEqualsWithDelta(300, $book->json('data.total_out'), 0.001);
        $this->assertEqualsWithDelta(-300, $book->json('data.closing_balance'), 0.001);
        $this->assertSame('Cheque issued', $book->json('data.rows.0.source_label'));

        // Clearing the cheque does not move the bank again.
        $this->postJson("/api/v1/cheques/supplier/{$chequeId}/pass", ['action_date' => '2026-06-20'])
            ->assertOk()
            ->assertJsonPath('data.status', 'passed')
            ->assertJsonPath('data.bank_account.id', $this->bank->id);
        $this->assertEqualsWithDelta(-300, $this->glBank(), 0.001);
        $this->assertSame(1, DB::table('t_bank_entries')->count());

        $this->getJson('/api/v1/bank-entries')
            ->assertOk()
            ->assertJsonPath('data.0.direction', 'out')
            ->assertJsonPath('data.0.can_change', false);
    }

    public function test_returned_supplier_cheque_restores_the_bank(): void
    {
        $chequeId = $this->paySupplierByCheque(300, '2026-06-18');

        $this->postJson("/api/v1/cheques/supplier/{$chequeId}/return", [
            'action_date' => '2026-06-19',
            'reason' => 'Lost cheque',
        ])->assertOk();

        $this->assertDatabaseHas('t_bank_entries', ['invoice_no' => "SUP-CHQ-{$chequeId}-WDL", 'status' => 'void']);
        $this->assertEqualsWithDelta(0, $this->glBank(), 0.001);
        $this->getJson("/api/v1/banking/book?bank_detail_id={$this->bank->id}&from=2026-06-01&to=2026-06-30")
            ->assertOk()
            ->assertJsonPath('data.closing_balance', 0)
            ->assertJsonCount(0, 'data.rows');
    }

    public function test_customer_cheque_pass_is_a_deposit(): void
    {
        $this->postJson('/api/v1/customer-advances', [
            'payment_date' => '2026-06-14',
            'customer_code' => $this->customer->Code,
            'amount' => 500,
            'cheque_payment' => 500,
            'cheque' => [
                'bank_id' => $this->bank->id,
                'bank_branch_id' => $this->branch->id,
                'cheque_no' => 'CUS-001',
                'account_no' => '900-100',
                'due_date' => '2026-06-16',
            ],
        ])->assertCreated();
        $chequeId = $this->getJson('/api/v1/cheques/customer?status=pending')->json('data.0.id');

        $this->postJson("/api/v1/cheques/customer/{$chequeId}/pass", [
            'action_date' => '2026-06-16',
            'bank_detail_id' => $this->savings->id,
        ])->assertOk();

        $this->assertDatabaseHas('t_bank_entries', [
            'invoice_no' => "CUS-CHQ-{$chequeId}-PASS",
            'entry_type' => 'deposit',
            'source_type' => 'customer_cheque',
        ]);
        $this->getJson("/api/v1/banking/book?bank_detail_id={$this->savings->id}&from=2026-06-01&to=2026-06-30")
            ->assertOk()
            ->assertJsonPath('data.total_in', 500);
    }

    public function test_manual_entry_can_be_edited_and_voided_with_history(): void
    {
        $id = $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-10',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'deposit',
            'offset_account_code' => '1001',
            'amount' => 1000,
            'bank_charges' => 10,
            'description' => 'Cash banked',
        ])->assertCreated()
            ->assertJsonPath('data.direction', 'in')
            ->assertJsonPath('data.can_change', true)
            ->json('data.id');
        $this->assertEqualsWithDelta(990, $this->glBank(), 0.001);

        $this->putJson("/api/v1/bank-entries/{$id}", [
            'date' => '2026-06-11',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'withdrawal',
            'offset_account_code' => '1001',
            'amount' => 400,
            'bank_charges' => 0,
            'description' => 'Was actually a withdrawal',
        ])->assertUnprocessable()->assertJsonValidationErrors('reason');

        $this->putJson("/api/v1/bank-entries/{$id}", [
            'date' => '2026-06-11',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'withdrawal',
            'offset_account_code' => '1001',
            'amount' => 400,
            'bank_charges' => 0,
            'description' => 'Was actually a withdrawal',
            'reason' => 'Wrong type entered',
        ])->assertOk()
            ->assertJsonPath('data.direction', 'out')
            ->assertJsonPath('data.edit_count', 1);

        $this->assertEqualsWithDelta(-400, $this->glBank(), 0.001);
        $this->assertEqualsWithDelta(0, $this->trialBalanceDifference(), 0.001);
        $this->assertEqualsWithDelta(-400, $this->bookClosing($this->bank->id), 0.001);

        $this->postJson("/api/v1/bank-entries/{$id}/void", ['reason' => 'Duplicate'])
            ->assertOk()
            ->assertJsonPath('data.status', 'void')
            ->assertJsonPath('data.can_change', false);
        $this->assertEqualsWithDelta(0, $this->glBank(), 0.001);
        $this->assertEqualsWithDelta(0, $this->trialBalanceDifference(), 0.001);
        $this->assertEqualsWithDelta(0, $this->bookClosing($this->bank->id), 0.001);

        $this->getJson("/api/v1/bank-entries/{$id}/history")
            ->assertOk()
            ->assertJsonCount(2, 'data.revisions')
            ->assertJsonPath('data.revisions.0.action', 'edited')
            ->assertJsonPath('data.revisions.0.reason', 'Wrong type entered')
            ->assertJsonPath('data.revisions.1.action', 'voided');

        $this->postJson("/api/v1/bank-entries/{$id}/void", ['reason' => 'Again'])->assertUnprocessable();
    }

    public function test_cheque_entries_and_closed_days_cannot_be_changed(): void
    {
        $chequeId = $this->paySupplierByCheque(300, '2026-06-18');
        $chequeEntry = DB::table('t_bank_entries')->where('invoice_no', "SUP-CHQ-{$chequeId}-WDL")->value('id');
        $this->postJson("/api/v1/bank-entries/{$chequeEntry}/void", ['reason' => 'Not allowed'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('entry');

        $id = $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-05',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'deposit',
            'offset_account_code' => '1001',
            'amount' => 100,
        ])->assertCreated()->json('data.id');

        DayEndBalance::create([
            'BC' => 'HQ', 'close_date' => '2026-06-06', 'opening_balance' => 0, 'closing_balance' => 0,
            'counted_cash' => 0, 'variance' => 0, 'total_dr' => 0, 'total_cr' => 0, 'closed_by' => $this->user->id,
        ]);

        // A closed day blocks the change unless a Super Admin explicitly overrides.
        $this->postJson("/api/v1/bank-entries/{$id}/void", ['reason' => 'Closed day'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('day_closed');
        $this->assertDatabaseHas('t_bank_entries', ['id' => $id, 'status' => 'posted']);

        $this->postJson("/api/v1/bank-entries/{$id}/void", ['reason' => 'Closed day', 'override_day_end' => true])
            ->assertOk()
            ->assertJsonPath('data.status', 'void');
    }

    public function test_transfer_between_accounts(): void
    {
        $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-10',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'deposit',
            'offset_account_code' => '1001',
            'amount' => 5000,
        ])->assertCreated();

        $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-12',
            'bank_detail_id' => $this->bank->id,
            'to_bank_detail_id' => $this->bank->id,
            'entry_type' => 'transfer',
            'amount' => 2000,
        ])->assertUnprocessable()->assertJsonValidationErrors('to_bank_detail_id');

        $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-12',
            'bank_detail_id' => $this->bank->id,
            'to_bank_detail_id' => $this->savings->id,
            'entry_type' => 'transfer',
            'amount' => 2000,
            'bank_charges' => 25,
        ])->assertCreated()->assertJsonPath('data.direction', 'transfer');

        $this->assertEqualsWithDelta(2975, $this->bookClosing($this->bank->id), 0.001);
        $this->assertEqualsWithDelta(2000, $this->bookClosing($this->savings->id), 0.001);
        // GL bank only loses the charges.
        $this->assertEqualsWithDelta(4975, $this->glBank(), 0.001);
        $this->assertEqualsWithDelta(0, $this->trialBalanceDifference(), 0.001);

        $summary = $this->getJson('/api/v1/banking/summary?from=2026-06-01&to=2026-06-30')->assertOk();
        $this->assertEqualsWithDelta(4975, $summary->json('data.total_balance'), 0.001);
        $this->assertEqualsWithDelta(0, $summary->json('data.unallocated'), 0.001);
    }

    public function test_summary_and_book_aggregates_match_movement_rows(): void
    {
        $entry = fn (array $data) => $this->postJson('/api/v1/bank-entries', $data + ['offset_account_code' => '1001'])->assertCreated();
        $entry(['date' => '2026-05-20', 'bank_detail_id' => $this->bank->id, 'entry_type' => 'deposit', 'amount' => 8000]);
        $entry(['date' => '2026-06-05', 'bank_detail_id' => $this->bank->id, 'entry_type' => 'deposit', 'amount' => 3000, 'bank_charges' => 10]);
        $entry(['date' => '2026-06-06', 'bank_detail_id' => $this->bank->id, 'entry_type' => 'withdrawal', 'amount' => 700, 'bank_charges' => 5]);
        $entry(['date' => '2026-06-07', 'bank_detail_id' => $this->savings->id, 'entry_type' => 'deposit', 'amount' => 400]);
        $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-08', 'bank_detail_id' => $this->bank->id, 'to_bank_detail_id' => $this->savings->id,
            'entry_type' => 'transfer', 'amount' => 1200, 'bank_charges' => 15,
        ])->assertCreated();
        // Pending supplier cheques: one already due, one post-dated far in the future.
        $this->paySupplierByCheque(300, '2026-06-16');
        $this->paySupplierByCheque(450, '2099-01-01');

        $service = app(\App\Services\BankBookService::class);
        $summary = collect($this->getJson('/api/v1/banking/summary?from=2026-06-01&to=2026-06-30')->assertOk()->json('data.accounts'))
            ->keyBy('id');
        $rows = $service->movements('HQ', null, '2026-06-01', '2026-06-30')->groupBy('bank_detail_id');

        foreach ([$this->bank->id, $this->savings->id] as $id) {
            $own = $rows->get($id, collect());
            $this->assertEqualsWithDelta($own->sum('money_in'), $summary[$id]['period_in'], 0.001);
            $this->assertEqualsWithDelta($own->sum('money_out'), $summary[$id]['period_out'], 0.001);
        }
        $this->assertSame(0, $summary[$this->savings->id]['unpresented_cheques_count']);

        $pending = DB::table('t_sup_cheques')->where('BC', 'HQ')->where('status', 'pending')->where('source_bank_detail_id', $this->bank->id);
        $postDated = (clone $pending)->where('release_date', '>', date('Y-m-d'));
        $this->assertSame((clone $pending)->count(), $summary[$this->bank->id]['unpresented_cheques_count']);
        $this->assertEqualsWithDelta((float) (clone $pending)->sum('amount'), $summary[$this->bank->id]['unpresented_cheques_amount'], 0.001);
        $this->assertSame($postDated->count(), $summary[$this->bank->id]['post_dated_cheques_count']);
        $this->assertEqualsWithDelta((float) $postDated->sum('amount'), $summary[$this->bank->id]['post_dated_cheques_amount'], 0.001);
        $this->assertGreaterThan(0, $summary[$this->bank->id]['post_dated_cheques_count']);

        // A book that starts mid-way opens at the balance the full book reached the day before.
        foreach ([$this->bank->id, $this->savings->id] as $id) {
            $full = $this->getJson("/api/v1/banking/book?bank_detail_id={$id}&from=2026-01-01&to=2026-06-07")->assertOk();
            $this->getJson("/api/v1/banking/book?bank_detail_id={$id}&from=2026-06-08&to=2026-12-31")
                ->assertOk()
                ->assertJsonPath('data.opening_balance', $full->json('data.closing_balance'));
        }
    }

    public function test_opening_balance_is_included(): void
    {
        $this->putJson("/api/v1/banks/{$this->savings->id}", ['opening_balance' => 1500])->assertOk();
        $this->assertEqualsWithDelta(1500, $this->bookClosing($this->savings->id), 0.001);
        $this->getJson("/api/v1/banking/book?bank_detail_id={$this->savings->id}&from=2026-06-01&to=2026-06-30")
            ->assertOk()
            ->assertJsonPath('data.opening_balance', 1500);
    }

    public function test_reconciliation_must_balance_and_locks_cleared_entries(): void
    {
        $depositId = $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-10',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'deposit',
            'offset_account_code' => '1001',
            'amount' => 1000,
        ])->assertCreated()->json('data.id');
        $deposit = DB::table('t_bank_entries')->where('id', $depositId)->value('invoice_no');
        $chequeId = $this->paySupplierByCheque(300, '2026-06-18');

        // Statement shows the deposit but the cheque has not been presented yet.
        $reconciliation = $this->postJson('/api/v1/bank-reconciliations', [
            'bank_detail_id' => $this->bank->id,
            'statement_date' => '2026-06-30',
            'statement_balance' => 1000,
        ])->assertCreated();
        $id = $reconciliation->json('data.reconciliation.id');
        $this->assertEqualsWithDelta(700, $reconciliation->json('data.totals.book_balance'), 0.001);
        $this->assertCount(2, $reconciliation->json('data.rows'));

        $this->postJson("/api/v1/bank-reconciliations/{$id}/finalize")->assertUnprocessable();

        $ticked = $this->postJson("/api/v1/bank-reconciliations/{$id}/items", [
            'items' => [['key' => "bank_entry:{$deposit}", 'cleared' => true, 'cleared_date' => '2026-06-11']],
        ])->assertOk();
        $this->assertEqualsWithDelta(300, $ticked->json('data.totals.uncleared_out'), 0.001);
        $this->assertEqualsWithDelta(0, $ticked->json('data.totals.difference'), 0.001);

        $this->postJson("/api/v1/bank-reconciliations/{$id}/finalize")
            ->assertOk()
            ->assertJsonPath('data.reconciliation.status', 'finalized');

        $this->assertDatabaseHas('t_bank_entries', ['id' => $depositId, 'reconciliation_id' => $id]);
        $this->postJson("/api/v1/bank-entries/{$depositId}/void", ['reason' => 'Try'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('entry');

        // Next statement only offers what is still uncleared.
        $next = $this->postJson('/api/v1/bank-reconciliations', [
            'bank_detail_id' => $this->bank->id,
            'statement_date' => '2026-07-31',
            'statement_balance' => 700,
        ])->assertCreated();
        $this->assertCount(1, $next->json('data.rows'));
        $this->assertSame("bank_entry:SUP-CHQ-{$chequeId}-WDL", $next->json('data.rows.0.key'));

        $book = $this->getJson("/api/v1/banking/book?bank_detail_id={$this->bank->id}&from=2026-06-01&to=2026-06-30")->assertOk();
        $this->assertTrue($book->json('data.rows.0.cleared'));
    }

    public function test_bank_expenses_show_as_money_out_and_cash_expenses_do_not(): void
    {
        $this->getJson('/api/v1/finance/options')->assertOk(); // creates the system ledger accounts
        $this->postJson('/api/v1/expenses', [
            'expense_date' => '2026-06-12',
            'expense_account_code' => '5002',
            'amount' => 750,
            'payment_method' => 'bank',
            'bank_detail_id' => $this->bank->id,
            'note' => 'Electricity bill',
        ])->assertCreated();
        $this->postJson('/api/v1/expenses', [
            'expense_date' => '2026-06-12',
            'expense_account_code' => '5002',
            'amount' => 200,
            'payment_method' => 'cash',
            'note' => 'Tea',
        ])->assertCreated();

        $book = $this->getJson("/api/v1/banking/book?bank_detail_id={$this->bank->id}&from=2026-06-01&to=2026-06-30")->assertOk();
        $book->assertJsonCount(1, 'data.rows')
            ->assertJsonPath('data.rows.0.source', 'expense')
            ->assertJsonPath('data.rows.0.description', 'Electricity bill')
            ->assertJsonPath('data.rows.0.money_out', 750)
            ->assertJsonPath('data.closing_balance', -750);
        $this->assertEqualsWithDelta(-750, $this->glBank(), 0.001);

        $summary = $this->getJson('/api/v1/banking/summary?from=2026-06-01&to=2026-06-30')->assertOk();
        $this->assertEqualsWithDelta(750, $summary->json('data.total_out'), 0.001);
        $this->assertEqualsWithDelta(0, $summary->json('data.unallocated'), 0.001);
    }

    public function test_data_fix_command_corrects_old_cheque_rows(): void
    {
        // An old cleared supplier cheque that was saved as a "deposit".
        DB::table('t_bank_entries')->insert([
            'invoice_no' => 'SUP-CHQ-77-PASS', 'bank_detail_id' => $this->bank->id, 'entry_type' => 'deposit',
            'date' => '2026-06-01', 'cramount' => 250, 'crcode' => '1002', 'dramount' => 250, 'drcode' => '2002',
            'amount' => 250, 'bank_charges' => 0, 'status' => 'posted', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        // An old pending cheque with no bank withdrawal yet.
        $cheque = \App\Models\TSupCheque::create([
            'trans_no' => 'SP-OLD', 'trans_type' => 'SUPPLIER_PAYMENT', 'source_bank_detail_id' => $this->bank->id,
            'source_bank_branch_id' => $this->branch->id, 'bank' => 'Current Account Bank', 'branch_code' => '001',
            'cheques_no' => 'OLD-1', 'acc_no' => '100-1', 'release_date' => '2026-06-05', 'amount' => 400,
            'status' => 'pending', 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        $this->artisan('banking:migrate-cheques')->assertSuccessful();
        $this->artisan('banking:migrate-cheques')->assertSuccessful();

        $this->assertDatabaseHas('t_bank_entries', [
            'invoice_no' => 'SUP-CHQ-77-PASS', 'entry_type' => 'withdrawal', 'source_type' => 'supplier_cheque', 'source_ref' => '77',
        ]);
        $this->assertSame(1, DB::table('t_bank_entries')->where('invoice_no', "SUP-CHQ-{$cheque->id}-WDL")->count());
        $this->assertSame(2, DB::table('t_account_trans')->where('trance_no', "SUP-CHQ-{$cheque->id}-WDL")->count());
    }

    private function paySupplierByCheque(float $amount, string $chequeDate): int
    {
        $purchaseNo = $this->postJson('/api/v1/purchase-receipts', [
            'invoice_date' => '2026-06-14',
            'supplier_code' => $this->supplier->Code,
            'store_id' => $this->store->id,
            'items' => [[
                'item_code' => $this->item->item_code,
                'qty' => 1,
                'unit_price' => $amount,
                'sales_price' => $amount + 200,
                'batch_no' => 'GRN-'.uniqid(),
            ]],
        ])->assertCreated()->json('data.Invoice_no');

        $this->postJson('/api/v1/supplier-payments', [
            'payment_date' => '2026-06-15',
            'supplier_code' => $this->supplier->Code,
            'payment_amount' => $amount,
            'cheque_payment' => $amount,
            'allocations' => [['purchase_invoice_no' => $purchaseNo, 'amount' => $amount]],
            'cheque' => [
                'bank_id' => $this->bank->id,
                'bank_branch_id' => $this->branch->id,
                'cheque_no' => 'SUP-'.uniqid(),
                'account_no' => '100-1',
                'release_date' => $chequeDate,
            ],
        ])->assertCreated();

        return (int) DB::table('t_sup_cheques')->orderByDesc('id')->value('id');
    }

    private function glBank(): float
    {
        return (float) DB::table('t_account_trans')->where('BC', 'HQ')->where('AccCode', '1002')->sum(DB::raw('dr_amount - cr_amount'));
    }

    private function trialBalanceDifference(): float
    {
        return (float) DB::table('t_account_trans')->where('BC', 'HQ')->sum(DB::raw('dr_amount - cr_amount'));
    }

    private function bookClosing(int $bankId): float
    {
        return (float) $this->getJson("/api/v1/banking/book?bank_detail_id={$bankId}&from=2026-01-01&to=2026-12-31")
            ->assertOk()
            ->json('data.closing_balance');
    }
}
