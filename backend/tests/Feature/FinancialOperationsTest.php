<?php

namespace Tests\Feature;

use App\Models\BankDetail;
use App\Models\MMainAccountType;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class FinancialOperationsTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private BankDetail $bank;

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
        $this->bank = BankDetail::create([
            'bank_name' => 'Operating Bank',
            'account_no' => '001-001',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        Sanctum::actingAs($this->user);
        $this->getJson('/api/v1/finance/options')->assertOk();
    }

    public function test_chart_voucher_expense_and_bank_entries_post_balanced_ledgers(): void
    {
        $expenseType = MMainAccountType::query()->where('name', 'Operating Expenses')->firstOrFail();
        $account = $this->postJson('/api/v1/accounts', [
            'code' => '5100',
            'description' => 'Office Rent',
            'type_id' => $expenseType->id,
            'opening_balance' => 0,
        ])->assertCreated()
            ->assertJsonPath('data.code', '5100');

        $voucher = $this->postJson('/api/v1/vouchers', [
            'date' => '2026-06-14',
            'debit_account_code' => '5100',
            'amount' => 1000,
            'payment_method' => 'cash',
            'description' => 'Monthly office rent',
        ])->assertCreated()
            ->assertJsonPath('data.status', 'draft');

        $this->postJson('/api/v1/vouchers/'.$voucher->json('data.id').'/post')
            ->assertOk()
            ->assertJsonPath('data.status', 'posted');

        $this->postJson('/api/v1/expenses', [
            'expense_date' => '2026-06-14',
            'expense_account_code' => '5100',
            'amount' => 250,
            'payment_method' => 'bank',
            'bank_detail_id' => $this->bank->id,
            'note' => 'Utility charge',
        ])->assertCreated()
            ->assertJsonPath('data.status', 'posted');

        $this->postJson('/api/v1/bank-entries', [
            'date' => '2026-06-14',
            'bank_detail_id' => $this->bank->id,
            'entry_type' => 'deposit',
            'offset_account_code' => '1001',
            'amount' => 5000,
            'bank_charges' => 50,
            'description' => 'Cash deposit',
        ])->assertCreated()
            ->assertJsonPath('data.entry_type', 'deposit');

        $summary = $this->getJson('/api/v1/finance/summary')->assertOk();
        $this->assertSame(0.0, (float) $summary->json('data.trial_balance_difference'));
        $this->assertSame(
            (float) \DB::table('t_account_trans')->sum('dr_amount'),
            (float) \DB::table('t_account_trans')->sum('cr_amount')
        );

        $this->deleteJson('/api/v1/accounts/'.$account->json('data.id'))
            ->assertUnprocessable();
    }

    public function test_draft_voucher_can_be_cancelled_without_ledger_posting(): void
    {
        $expenseType = MMainAccountType::query()->where('name', 'Operating Expenses')->firstOrFail();
        $this->postJson('/api/v1/accounts', [
            'code' => '5200',
            'description' => 'Cleaning',
            'type_id' => $expenseType->id,
        ])->assertCreated();

        $voucher = $this->postJson('/api/v1/vouchers', [
            'date' => '2026-06-14',
            'debit_account_code' => '5200',
            'amount' => 100,
            'payment_method' => 'cash',
        ])->assertCreated();

        $this->postJson('/api/v1/vouchers/'.$voucher->json('data.id').'/cancel', [
            'reason' => 'Created in error.',
        ])->assertOk()
            ->assertJsonPath('data.status', 'cancelled');

        $this->assertDatabaseCount('t_account_trans', 0);
    }

    private function makeExpenseAccount(string $code): void
    {
        $expenseType = MMainAccountType::query()->where('name', 'Operating Expenses')->firstOrFail();
        $this->postJson('/api/v1/accounts', [
            'code' => $code,
            'description' => "Account {$code}",
            'type_id' => $expenseType->id,
        ])->assertCreated();
    }

    private function draftVoucher(string $code, float $amount): int
    {
        return (int) $this->postJson('/api/v1/vouchers', [
            'date' => '2026-06-14',
            'debit_account_code' => $code,
            'amount' => $amount,
            'payment_method' => 'cash',
        ])->assertCreated()->json('data.id');
    }

    private function glBalance(string $code): float
    {
        return round((float) \DB::table('t_account_trans')->where('AccCode', $code)->sum('dr_amount')
            - (float) \DB::table('t_account_trans')->where('AccCode', $code)->sum('cr_amount'), 2);
    }

    public function test_draft_voucher_can_be_edited_and_deleted_without_ledger_posting(): void
    {
        $this->makeExpenseAccount('5300');
        $this->makeExpenseAccount('5301');
        $id = $this->draftVoucher('5300', 100);

        $this->putJson("/api/v1/vouchers/{$id}", [
            'date' => '2026-06-15',
            'debit_account_code' => '5301',
            'amount' => 175,
            'payment_method' => 'bank',
            'bank_detail_id' => $this->bank->id,
            'description' => 'Corrected',
        ])->assertOk()
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.drcode', '5301')
            ->assertJsonPath('data.crcode', '1002')
            ->assertJsonPath('data.amount', '175.00');
        $this->assertDatabaseCount('t_account_trans', 0);

        $this->postJson("/api/v1/vouchers/{$id}/delete")->assertOk()->assertJsonPath('data.result', 'deleted');
        $this->assertDatabaseMissing('t_payment_vouchers', ['id' => $id]);

        // A new voucher after a deletion still gets a fresh, unique number.
        $this->draftVoucher('5300', 50);
        $this->draftVoucher('5300', 60);
    }

    public function test_posted_voucher_edit_reverses_and_reposts_the_ledger(): void
    {
        $this->makeExpenseAccount('5400');
        $this->makeExpenseAccount('5401');
        $id = $this->draftVoucher('5400', 1000);
        $this->postJson("/api/v1/vouchers/{$id}/post")->assertOk();

        $this->putJson("/api/v1/vouchers/{$id}", [
            'date' => '2026-06-14',
            'debit_account_code' => '5401',
            'amount' => 800,
            'payment_method' => 'cash',
        ])->assertUnprocessable()->assertJsonValidationErrors('reason');

        $this->putJson("/api/v1/vouchers/{$id}", [
            'date' => '2026-06-14',
            'debit_account_code' => '5401',
            'amount' => 800,
            'payment_method' => 'cash',
            'reason' => 'Wrong account and amount',
        ])->assertOk()
            ->assertJsonPath('data.status', 'posted')
            ->assertJsonPath('data.edit_count', 1);

        $this->assertSame(0.0, $this->glBalance('5400'));
        $this->assertSame(800.0, $this->glBalance('5401'));
        $this->assertSame(-800.0, $this->glBalance('1001'));

        // A second edit reverses the "-E1" posting, not the original again.
        $this->putJson("/api/v1/vouchers/{$id}", [
            'date' => '2026-06-14',
            'debit_account_code' => '5401',
            'amount' => 900,
            'payment_method' => 'cash',
            'reason' => 'Amount adjusted again',
        ])->assertOk()->assertJsonPath('data.edit_count', 2);
        $this->assertSame(900.0, $this->glBalance('5401'));
        $this->assertSame(-900.0, $this->glBalance('1001'));
    }

    public function test_posted_voucher_delete_reverses_ledger_and_keeps_void_row(): void
    {
        $this->makeExpenseAccount('5500');
        $id = $this->draftVoucher('5500', 400);
        $this->postJson("/api/v1/vouchers/{$id}/post")->assertOk();

        $this->postJson("/api/v1/vouchers/{$id}/delete")->assertUnprocessable()->assertJsonValidationErrors('reason');

        $this->postJson("/api/v1/vouchers/{$id}/delete", ['reason' => 'Entered twice'])
            ->assertOk()
            ->assertJsonPath('data.result', 'voided');

        $this->assertDatabaseHas('t_payment_vouchers', ['id' => $id, 'status' => 'void', 'void_reason' => 'Entered twice']);
        $this->assertSame(0.0, $this->glBalance('5500'));
        $this->assertSame(0.0, $this->glBalance('1001'));

        $this->getJson('/api/v1/vouchers')->assertOk()
            ->assertJsonPath('data.0.can_edit', false)
            ->assertJsonPath('data.0.can_delete', false);
        $this->putJson("/api/v1/vouchers/{$id}", [
            'date' => '2026-06-14',
            'debit_account_code' => '5500',
            'amount' => 10,
            'payment_method' => 'cash',
            'reason' => 'Try again',
        ])->assertUnprocessable();
    }

    private function postExpense(string $code, float $amount): int
    {
        return (int) $this->postJson('/api/v1/expenses', [
            'expense_date' => '2026-06-14',
            'expense_account_code' => $code,
            'amount' => $amount,
            'payment_method' => 'cash',
        ])->assertCreated()->json('data.id');
    }

    public function test_expense_edit_reverses_and_reposts_the_ledger(): void
    {
        $this->makeExpenseAccount('5600');
        $this->makeExpenseAccount('5601');
        $id = $this->postExpense('5600', 300);

        $body = [
            'expense_date' => '2026-06-15',
            'expense_account_code' => '5601',
            'amount' => 250,
            'payment_method' => 'bank',
            'bank_detail_id' => $this->bank->id,
            'note' => 'Corrected',
        ];
        $this->putJson("/api/v1/expenses/{$id}", $body)->assertUnprocessable()->assertJsonValidationErrors('reason');

        $this->putJson("/api/v1/expenses/{$id}", $body + ['reason' => 'Wrong account'])
            ->assertOk()
            ->assertJsonPath('data.status', 'posted')
            ->assertJsonPath('data.edit_count', 1)
            ->assertJsonPath('data.expense_account_code', '5601')
            ->assertJsonPath('data.ExpenseType', 'Account 5601')
            ->assertJsonPath('data.can_edit', true);

        $this->assertSame(0.0, $this->glBalance('5600'));
        $this->assertSame(0.0, $this->glBalance('1001'));
        $this->assertSame(250.0, $this->glBalance('5601'));
        $this->assertSame(-250.0, $this->glBalance('1002'));

        // A second edit reverses the "-E1" posting, not the original again.
        $this->putJson("/api/v1/expenses/{$id}", ['amount' => 200, 'reason' => 'Amount again'] + $body)
            ->assertOk()->assertJsonPath('data.edit_count', 2);
        $this->assertSame(200.0, $this->glBalance('5601'));
        $this->assertSame(-200.0, $this->glBalance('1002'));
        $this->assertSame(0.0, $this->glBalance('5600'));
    }

    public function test_expense_delete_reverses_ledger_and_keeps_void_row(): void
    {
        $this->makeExpenseAccount('5700');
        $id = $this->postExpense('5700', 400);

        $this->postJson("/api/v1/expenses/{$id}/delete")->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->postJson("/api/v1/expenses/{$id}/delete", ['reason' => 'Entered twice'])->assertOk();

        $this->assertDatabaseHas('t_expenses', ['id' => $id, 'status' => 'void', 'void_reason' => 'Entered twice', 'voided_by' => 'admin']);
        $this->assertSame(0.0, $this->glBalance('5700'));
        $this->assertSame(0.0, $this->glBalance('1001'));

        $this->getJson('/api/v1/expenses?status=posted')->assertOk()->assertJsonCount(0, 'data');
        $this->getJson('/api/v1/expenses?status=void')->assertOk()
            ->assertJsonPath('data.0.can_edit', false)
            ->assertJsonPath('data.0.can_delete', false);
        $this->postJson("/api/v1/expenses/{$id}/delete", ['reason' => 'Again'])->assertUnprocessable();
        $this->putJson("/api/v1/expenses/{$id}", [
            'expense_date' => '2026-06-14',
            'expense_account_code' => '5700',
            'amount' => 10,
            'payment_method' => 'cash',
            'reason' => 'Try again',
        ])->assertUnprocessable();
    }

    public function test_new_branch_shares_the_chart_with_its_own_opening_balances(): void
    {
        $expenseType = MMainAccountType::query()->where('name', 'Current Assets')->first()
            ?? MMainAccountType::query()->firstOrFail();
        $this->postJson('/api/v1/accounts', [
            'code' => '1150',
            'description' => 'Petty Float',
            'type_id' => $expenseType->id,
            'opening_balance' => 500,
        ])->assertCreated();

        $this->user->forceFill(['BC' => 'BR2'])->save();
        Sanctum::actingAs($this->user->fresh());

        $accounts = collect($this->getJson('/api/v1/accounts')->assertOk()->json('data'));
        $float = $accounts->firstWhere('code', '1150');
        $this->assertNotNull($float, 'A new branch sees accounts created in another branch.');
        $this->assertEquals(0, (float) $float['opening_balance']);
        $this->assertNotNull($accounts->firstWhere('code', '1001'), 'System accounts are visible too.');

        $this->putJson('/api/v1/accounts/'.$float['id'], [
            'description' => 'Petty Float',
            'type_id' => $expenseType->id,
            'is_active' => true,
            'opening_balance' => 200,
        ])->assertOk();

        $float = collect($this->getJson('/api/v1/accounts')->json('data'))->firstWhere('code', '1150');
        $this->assertEquals(200, (float) $float['opening_balance']);
        $this->assertEquals(200, (float) \App\Models\TAccountTran::query()->where('BC', 'BR2')->where('AccCode', '1150')->sum(\DB::raw('dr_amount - cr_amount')));
        $this->assertEquals(500, (float) \App\Models\TAccountTran::query()->where('BC', 'HQ')->where('AccCode', '1150')->sum(\DB::raw('dr_amount - cr_amount')));
    }
}
