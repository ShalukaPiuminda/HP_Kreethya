<?php

namespace Tests\Feature;

use App\Models\DayEndBalance;
use App\Models\MMainAccountType;
use App\Models\Role;
use App\Models\TAccountTran;
use App\Models\TJournalEntry;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class JournalEntryTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $superAdmin = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $superAdmin->id, 'BC' => 'HQ',
        ]);
        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/finance/options')->assertOk();

        $expense = MMainAccountType::query()->where('name', 'Operating Expenses')->firstOrFail();
        $this->postJson('/api/v1/accounts', ['code' => '5100', 'description' => 'Office Rent', 'type_id' => $expense->id])->assertCreated();
        $this->postJson('/api/v1/accounts', ['code' => '5200', 'description' => 'Electricity', 'type_id' => $expense->id])->assertCreated();
    }

    private function jv(array $overrides = []): array
    {
        return $overrides + [
            'date' => '2026-12-10',
            'narration' => 'Reclassify rent',
            'lines' => [
                ['account_code' => '5100', 'debit' => 1000],
                ['account_code' => '1001', 'credit' => 1000],
            ],
        ];
    }

    private function net(string $code): float
    {
        return round((float) TAccountTran::query()->where('AccCode', $code)->sum('dr_amount')
            - (float) TAccountTran::query()->where('AccCode', $code)->sum('cr_amount'), 2);
    }

    private function trialDifference(): float
    {
        return (float) $this->getJson('/api/v1/reports/trial-balance?to=2027-12-31')->json('data.difference');
    }

    public function test_unbalanced_and_malformed_entries_are_rejected(): void
    {
        $this->postJson('/api/v1/journals', $this->jv(['lines' => [
            ['account_code' => '5100', 'debit' => 1000],
            ['account_code' => '1001', 'credit' => 900],
        ]]))->assertUnprocessable()->assertJsonValidationErrors('lines');

        $this->postJson('/api/v1/journals', $this->jv(['lines' => [
            ['account_code' => '5100', 'debit' => 100, 'credit' => 100],
            ['account_code' => '1001', 'credit' => 0],
        ]]))->assertUnprocessable();

        $this->postJson('/api/v1/journals', $this->jv(['lines' => [
            ['account_code' => '5100', 'debit' => 100],
            ['account_code' => '5100', 'credit' => 100],
        ]]))->assertUnprocessable()->assertJsonValidationErrors('lines');

        $this->postJson('/api/v1/journals', $this->jv(['lines' => [
            ['account_code' => '9999', 'debit' => 100],
            ['account_code' => '1001', 'credit' => 100],
        ]]))->assertUnprocessable();

        $this->assertSame(0, TJournalEntry::count());
    }

    public function test_control_accounts_need_super_admin_permission(): void
    {
        $payload = $this->jv(['lines' => [
            ['account_code' => '1101', 'debit' => 500],
            ['account_code' => '4002', 'credit' => 500],
        ]]);
        $this->postJson('/api/v1/journals', $payload)->assertUnprocessable()->assertJsonValidationErrors('lines.0');

        $this->postJson('/api/v1/journals', $payload + ['allow_control_accounts' => true])->assertCreated();
    }

    public function test_draft_post_edit_and_delete_keep_the_books_balanced(): void
    {
        $id = $this->postJson('/api/v1/journals', $this->jv())
            ->assertCreated()
            ->assertJsonPath('data.status', 'draft')
            ->json('data.id');
        $this->assertSame(0, TAccountTran::query()->where('trance_type', 'JOURNAL')->count());

        $this->postJson("/api/v1/journals/{$id}/post")->assertOk()->assertJsonPath('data.status', 'posted');
        $this->assertSame(1000.0, $this->net('5100'));
        $this->assertSame(0.0, $this->trialDifference());

        // Editing a posted entry needs a reason.
        $edit = $this->jv(['lines' => [
            ['account_code' => '5100', 'debit' => 600],
            ['account_code' => '5200', 'debit' => 400],
            ['account_code' => '1001', 'credit' => 1000],
        ]]);
        $this->putJson("/api/v1/journals/{$id}", $edit)->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->putJson("/api/v1/journals/{$id}", $edit + ['reason' => 'Split electricity'])
            ->assertOk()
            ->assertJsonPath('data.edit_count', 1)
            ->assertJsonPath('data.gl_number', TJournalEntry::find($id)->jv_no.'-E1');

        $this->assertSame(600.0, $this->net('5100'));
        $this->assertSame(400.0, $this->net('5200'));
        $this->assertSame(-1000.0, $this->net('1001'));
        $this->assertSame(1, TAccountTran::query()->where('trance_type', 'JOURNAL_EDIT_REV')->distinct()->count('trance_no'));
        $this->assertSame(0.0, $this->trialDifference());

        // Deleting a posted entry reverses it and keeps it as void.
        $this->postJson("/api/v1/journals/{$id}/delete")->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->postJson("/api/v1/journals/{$id}/delete", ['reason' => 'Posted in error'])
            ->assertOk()->assertJsonPath('data.result', 'voided');

        $this->assertSame('void', TJournalEntry::find($id)->status);
        $this->assertSame(0.0, $this->net('5100'));
        $this->assertSame(0.0, $this->net('5200'));
        $this->assertSame(0.0, $this->net('1001'));
        $this->assertSame(0.0, $this->trialDifference());

        $this->putJson("/api/v1/journals/{$id}", $edit + ['reason' => 'again'])->assertUnprocessable();
    }

    public function test_draft_delete_removes_the_entry(): void
    {
        $id = $this->postJson('/api/v1/journals', $this->jv())->assertCreated()->json('data.id');
        $this->postJson("/api/v1/journals/{$id}/delete")->assertOk()->assertJsonPath('data.result', 'deleted');
        $this->assertNull(TJournalEntry::find($id));
    }

    public function test_closed_day_blocks_changes_unless_super_admin_overrides(): void
    {
        $id = $this->postJson('/api/v1/journals', $this->jv(['post_now' => true]))
            ->assertCreated()->assertJsonPath('data.status', 'posted')->json('data.id');

        DayEndBalance::create([
            'BC' => 'HQ', 'close_date' => '2026-12-10', 'opening_balance' => 0, 'closing_balance' => 0,
            'counted_cash' => 0, 'variance' => 0, 'total_dr' => 0, 'total_cr' => 0, 'closed_by' => $this->admin->id,
        ]);

        $this->postJson("/api/v1/journals/{$id}/delete", ['reason' => 'late fix'])
            ->assertUnprocessable()->assertJsonValidationErrors('day_closed');
        $this->postJson("/api/v1/journals/{$id}/delete", ['reason' => 'late fix', 'override_day_end' => true])
            ->assertOk();
    }

    public function test_register_lists_system_and_manual_journals(): void
    {
        $this->postJson('/api/v1/journals', $this->jv(['post_now' => true]))->assertCreated();

        $response = $this->getJson('/api/v1/journals/register?kind=manual')->assertOk();
        $row = $response->json('data.0');
        $this->assertTrue($row['is_manual']);
        $this->assertTrue($row['balanced']);
        $this->assertCount(2, $row['lines']);

        $this->getJson('/api/v1/journals/register?account=5100')->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_opening_balance_is_posted_against_equity_and_locked_after_activity(): void
    {
        $type = MMainAccountType::query()->where('name', 'Cash & Bank')->firstOrFail();
        $id = $this->postJson('/api/v1/accounts', [
            'code' => '1010', 'description' => 'Petty Cash', 'type_id' => $type->id, 'opening_balance' => 2500,
        ])->assertCreated()->json('data.id');

        $this->assertSame(2500.0, $this->net('1010'));
        $this->assertSame(-2500.0, $this->net('3001'));
        $this->assertSame(0.0, $this->trialDifference());

        $account = collect($this->getJson('/api/v1/accounts')->json('data'))->firstWhere('code', '1010');
        $this->assertEquals(2500, $account['balance']);
        $this->assertNull($account['opening_balance_lock']);

        // Changing it before any activity reverses and re-posts.
        $this->putJson("/api/v1/accounts/{$id}", [
            'description' => 'Petty Cash', 'type_id' => $type->id, 'opening_balance' => 3000,
        ])->assertOk();
        $this->assertSame(3000.0, $this->net('1010'));
        $this->assertSame(0.0, $this->trialDifference());

        // After a journal touches it, the opening balance is locked.
        $this->postJson('/api/v1/journals', $this->jv(['post_now' => true, 'lines' => [
            ['account_code' => '5100', 'debit' => 100],
            ['account_code' => '1010', 'credit' => 100],
        ]]))->assertCreated();
        $this->putJson("/api/v1/accounts/{$id}", [
            'description' => 'Petty Cash', 'type_id' => $type->id, 'opening_balance' => 5000,
        ])->assertUnprocessable()->assertJsonValidationErrors('opening_balance');

        // The account list reports the same locks, in a fixed number of queries (no per-account lookups).
        \Illuminate\Support\Facades\DB::flushQueryLog();
        \Illuminate\Support\Facades\DB::enableQueryLog();
        $accounts = collect($this->getJson('/api/v1/accounts')->assertOk()->json('data'))->keyBy('code');
        $queries = count(\Illuminate\Support\Facades\DB::getQueryLog());
        \Illuminate\Support\Facades\DB::disableQueryLog();
        $this->assertGreaterThan(10, $accounts->count());
        $this->assertLessThan(15, $queries);
        $this->assertStringContainsString('already has transactions', $accounts['1010']['opening_balance_lock']);
        $this->assertStringContainsString('contra account', $accounts['3001']['opening_balance_lock']);
        $this->assertNull($accounts['1003']['opening_balance_lock'] ?? null);

        // Can't deactivate while it carries a balance, nor change category.
        $this->putJson("/api/v1/accounts/{$id}", [
            'description' => 'Petty Cash', 'type_id' => $type->id, 'is_active' => false,
        ])->assertUnprocessable()->assertJsonValidationErrors('is_active');
        $income = MMainAccountType::query()->where('name', 'Sales Income')->firstOrFail();
        $this->putJson("/api/v1/accounts/{$id}", [
            'description' => 'Petty Cash', 'type_id' => $income->id,
        ])->assertUnprocessable()->assertJsonValidationErrors('type_id');
    }

    public function test_system_accounts_including_equity_and_advances_cannot_be_deleted(): void
    {
        foreach (['3001', '2101'] as $code) {
            $id = collect($this->getJson('/api/v1/accounts')->json('data'))->firstWhere('code', $code)['id'];
            $this->deleteJson("/api/v1/accounts/{$id}")->assertUnprocessable();
        }
    }

    public function test_account_ledger_shows_running_balance_on_normal_side(): void
    {
        $this->postJson('/api/v1/journals', $this->jv(['post_now' => true, 'date' => '2026-12-01']))->assertCreated();
        $this->postJson('/api/v1/journals', $this->jv(['post_now' => true, 'date' => '2026-12-05', 'lines' => [
            ['account_code' => '1001', 'debit' => 300],
            ['account_code' => '5100', 'credit' => 300],
        ]]))->assertCreated();

        $this->getJson('/api/v1/accounts/5100/ledger?from=2026-12-02&to=2026-12-31')
            ->assertOk()
            ->assertJsonPath('data.account.nature', 'debit')
            ->assertJsonPath('data.summary.opening_balance', 1000)
            ->assertJsonPath('data.summary.closing_balance', 700)
            ->assertJsonPath('data.rows.0.counterparts.0', '1001 Cash in Hand');

        $this->getJson('/api/v1/accounts/3001/ledger')->assertOk()->assertJsonPath('data.account.nature', 'credit');
    }
}
