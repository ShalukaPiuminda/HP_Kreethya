<?php

namespace Tests\Feature;

use App\Models\BankDetail;
use App\Models\MonthlySnapshot;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class MonthlySnapshotTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private BankDetail $bank;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-11-15 10:00:00');

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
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
        Sanctum::actingAs($this->admin);
        // Creates the system chart of accounts for the branch.
        $this->getJson('/api/v1/finance/options')->assertOk();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_snapshot_freezes_opening_position_and_tracks_month_movements(): void
    {
        // October activity (before the November snapshot).
        $this->bankEntry('2026-10-10', 'deposit', 5000);
        $this->expense('2026-10-12', 300, 'cash');
        $this->expense('2026-10-20', 200, 'bank');
        $this->supplierCheque('CHQ-OCT', '2026-10-25', 1000);
        $this->supplierCheque('CHQ-NOV', '2026-11-28', 400);

        $this->artisan('snapshot:monthly', ['--period' => '2026-11'])->assertSuccessful();

        $snapshot = MonthlySnapshot::query()->where('BC', 'HQ')->firstOrFail();
        $this->assertSame(-5300.0, $snapshot->cash_in_hand);
        $this->assertSame(4800.0, $snapshot->bank_total);
        $this->assertSame(500.0, $snapshot->last_month_expenses);
        $this->assertSame(1000.0, $snapshot->last_month_supplier_cheques);
        $this->assertNull($snapshot->generated_by);

        // November activity after the snapshot moves the live figures only.
        $this->expense('2026-11-05', 100, 'cash');

        $response = $this->getJson('/api/v1/monthly-snapshot?period=2026-11')
            ->assertOk()
            ->assertJsonPath('data.is_current', true)
            ->assertJsonPath('data.opening.cash_in_hand', -5300)
            ->assertJsonPath('data.current.cash_in_hand', -5400)
            ->assertJsonPath('data.banks.accounts.0.opening', 4800)
            ->assertJsonPath('data.banks.unallocated_opening', 0)
            ->assertJsonPath('data.expenses.this_month_total', 100)
            ->assertJsonPath('data.expenses.last_month.expenses_total', 500)
            ->assertJsonPath('data.expenses.supplier_cheques_due.total', 400)
            ->assertJsonPath('data.expenses.carried_cheques.expected', 1000)
            ->assertJsonPath('data.expenses.carried_cheques.pending', 1000)
            ->assertJsonPath('data.movements.net', -100);

        $this->assertSame(1, MonthlySnapshot::query()->count(), 'Viewing must not create a second snapshot.');
        $this->assertCount(1, $response->json('data.expenses.supplier_cheques_due.rows'));
    }

    public function test_missing_snapshot_is_generated_on_first_view(): void
    {
        $this->getJson('/api/v1/monthly-snapshot')->assertOk()->assertJsonPath('data.period', '2026-11');

        $this->assertSame(1, MonthlySnapshot::query()->count());
        $this->getJson('/api/v1/monthly-snapshot/periods')
            ->assertOk()
            ->assertJsonPath('data.0.period', '2026-11');
    }

    public function test_only_current_month_can_be_regenerated_and_future_months_rejected(): void
    {
        $this->postJson('/api/v1/monthly-snapshot/regenerate', ['period' => '2026-11'])->assertOk();
        $this->postJson('/api/v1/monthly-snapshot/regenerate', ['period' => '2026-10'])->assertStatus(422);
        $this->getJson('/api/v1/monthly-snapshot?period=2026-12')->assertStatus(422);
    }

    public function test_manager_can_view_but_not_regenerate_and_cashier_is_blocked(): void
    {
        $managerRole = Role::create(['name' => 'Manager', 'description' => 'Manager']);
        RolePermission::create([
            'role_id' => $managerRole->id,
            'module' => 'monthly-snapshot',
            'can_read' => true,
            'can_create' => false,
            'can_update' => false,
            'can_delete' => false,
            'BC' => 'HQ',
            'UID' => 'system',
        ]);
        $manager = User::create([
            'username' => 'manager',
            'email' => 'manager@example.com',
            'password' => 'password',
            'role_id' => $managerRole->id,
            'BC' => 'HQ',
        ]);

        $cashierRole = Role::create(['name' => 'Cashier', 'description' => 'Cashier']);
        $cashier = User::create([
            'username' => 'cashier',
            'email' => 'cashier@example.com',
            'password' => 'password',
            'role_id' => $cashierRole->id,
            'BC' => 'HQ',
        ]);

        Sanctum::actingAs($manager);
        $this->getJson('/api/v1/monthly-snapshot')->assertOk();
        $this->postJson('/api/v1/monthly-snapshot/regenerate')->assertForbidden();

        Sanctum::actingAs($cashier);
        $this->getJson('/api/v1/monthly-snapshot')->assertForbidden();
        $this->getJson('/api/v1/monthly-snapshot/periods')->assertForbidden();
    }

    private function bankEntry(string $date, string $type, float $amount): void
    {
        // Document numbers are numbered per posting day, so post "on" the entry date.
        Carbon::setTestNow("{$date} 09:00:00");
        $this->postJson('/api/v1/bank-entries', [
            'date' => $date,
            'bank_detail_id' => $this->bank->id,
            'entry_type' => $type,
            'offset_account_code' => '1001',
            'amount' => $amount,
            'bank_charges' => 0,
            'description' => 'Cash deposit',
        ])->assertCreated();
        Carbon::setTestNow('2026-11-15 10:00:00');
    }

    private function expense(string $date, float $amount, string $method): void
    {
        Carbon::setTestNow("{$date} 09:00:00");
        $this->postJson('/api/v1/expenses', array_filter([
            'expense_date' => $date,
            'expense_account_code' => '5002',
            'amount' => $amount,
            'payment_method' => $method,
            'bank_detail_id' => $method === 'bank' ? $this->bank->id : null,
            'note' => 'Test expense',
        ]))->assertCreated();
        Carbon::setTestNow('2026-11-15 10:00:00');
    }

    private function supplierCheque(string $no, string $releaseDate, float $amount): void
    {
        DB::table('t_sup_cheques')->insert([
            'trans_no' => "PAY-{$no}",
            'trans_type' => 'SUP_PAY',
            'bank' => 'Operating Bank',
            'branch_code' => '001',
            'cheques_no' => $no,
            'acc_no' => '001-001',
            'release_date' => $releaseDate,
            'amount' => $amount,
            'status' => 'pending',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }
}
