<?php

namespace Tests\Feature;

use App\Models\CashierSession;
use App\Models\DayEndBalance;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\TAccountTran;
use App\Models\User;
use App\Services\AccountingService;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class CashierSessionTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private User $cashierA;
    private User $cashierB;
    private User $manager;
    private string $today;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-12-28 09:00:00');
        $this->today = '2026-12-28';

        $adminRole = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $cashierRole = Role::create(['name' => 'Cashier', 'description' => 'Cashier']);
        $managerRole = Role::create(['name' => 'Manager', 'description' => 'Manager']);

        foreach (['cashier-sessions', 'business-day-close'] as $module) {
            $this->grant($cashierRole, $module, create: true, update: false);
        }
        $this->grant($managerRole, 'cashier-sessions', create: false, update: true);
        $this->grant($managerRole, 'business-day-close', create: true, update: false);

        $this->admin = $this->makeUser('admin', $adminRole);
        $this->cashierA = $this->makeUser('anne', $cashierRole);
        $this->cashierB = $this->makeUser('bella', $cashierRole);
        $this->manager = $this->makeUser('mike', $managerRole);

        // Creates the system ledger accounts.
        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/finance/options')->assertOk();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_full_shift_handover_and_business_day_close(): void
    {
        DayEndBalance::create([
            'BC' => 'HQ', 'close_date' => '2026-12-27', 'opening_balance' => 0, 'closing_balance' => 1000,
            'counted_cash' => 1000, 'variance' => 0, 'total_dr' => 0, 'total_cr' => 0, 'closed_by' => $this->admin->id,
        ]);

        // Cashier A logs in: the float comes from yesterday's day close.
        Sanctum::actingAs($this->cashierA);
        $this->getJson('/api/v1/cashier-sessions/current')
            ->assertOk()
            ->assertJsonPath('data.required', true)
            ->assertJsonPath('data.session', null)
            ->assertJsonPath('data.opening_float.amount', 1000)
            ->assertJsonPath('data.opening_float.source', 'day_close');

        $sessionA = $this->postJson('/api/v1/cashier-sessions/open', ['opening_float_counted' => 1000])
            ->assertCreated()
            ->json('data.id');

        $this->cash('REC-1', 2500, $this->cashierA);
        $this->cashOut('EXP-1', 300, $this->cashierA);

        $this->assertSame($sessionA, TAccountTran::query()->where('trance_no', 'REC-1')->where('AccCode', AccountingService::CASH)->value('cashier_session_id'));
        $this->assertNull(TAccountTran::query()->where('trance_no', 'REC-1')->where('AccCode', '!=', AccountingService::CASH)->value('cashier_session_id'));

        $this->getJson('/api/v1/cashier-sessions/current')
            ->assertJsonPath('data.session.live_expected_cash', 3200)
            ->assertJsonPath('data.session.cash_in', 2500)
            ->assertJsonPath('data.session.cash_out', 300);

        // A variance needs a note.
        $this->postJson("/api/v1/cashier-sessions/{$sessionA}/close", ['counted_cash' => 3150])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('notes');

        $this->postJson("/api/v1/cashier-sessions/{$sessionA}/close", ['counted_cash' => 3150, 'notes' => 'Short 50'])
            ->assertOk()
            ->assertJsonPath('data.expected_cash', '3200.00')
            ->assertJsonPath('data.variance', '-50.00')
            ->assertJsonPath('data.handover_status', 'pending');

        // Cashier B logs in and accepts the handed-over float.
        Sanctum::actingAs($this->cashierB);
        $this->getJson('/api/v1/cashier-sessions/current')
            ->assertJsonPath('data.opening_float.amount', 3150)
            ->assertJsonPath('data.opening_float.source', 'handover');

        $sessionB = $this->postJson('/api/v1/cashier-sessions/open', ['opening_float_counted' => 3150])
            ->assertCreated()
            ->assertJsonPath('data.handover_from_session_id', $sessionA)
            ->json('data.id');
        $this->assertSame('accepted', CashierSession::find($sessionA)->handover_status);

        $this->cash('REC-2', 400, $this->cashierB);

        // The day cannot close while B is still open.
        $this->postJson('/api/v1/reports/day-end-close', ['close_date' => $this->today, 'counted_cash' => 3550])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('cashier_session');

        $this->getJson("/api/v1/reports/day-end-summary?date={$this->today}")
            ->assertOk()
            ->assertJsonCount(2, 'data.cashier_sessions')
            ->assertJsonCount(1, 'data.open_sessions');

        $this->postJson("/api/v1/cashier-sessions/{$sessionB}/close", ['counted_cash' => 3550])->assertOk();

        // B is the last cashier and closes the business day.
        $this->getJson("/api/v1/reports/day-end-summary?date={$this->today}")
            ->assertJsonCount(0, 'data.open_sessions')
            ->assertJsonPath('data.drawer_cash', 3550);

        $this->postJson('/api/v1/reports/day-end-close', ['close_date' => $this->today, 'counted_cash' => 3550, 'notes' => 'Shortage of 50 in shift 1'])
            ->assertCreated();
        $this->assertSame('day_closed', CashierSession::find($sessionB)->handover_status);

        // No new session after the day is closed.
        $this->postJson('/api/v1/cashier-sessions/open', ['opening_float_counted' => 3550])
            ->assertUnprocessable();
    }

    public function test_cashier_cannot_take_cash_without_an_open_session(): void
    {
        $this->expectException(ValidationException::class);
        $this->cash('REC-X', 100, $this->cashierA);
    }

    public function test_cash_failure_writes_no_ledger_lines(): void
    {
        try {
            $this->cash('REC-Y', 100, $this->cashierA);
        } catch (ValidationException) {
        }
        $this->assertSame(0, TAccountTran::query()->where('trance_no', 'REC-Y')->count());
    }

    public function test_admin_is_not_forced_into_a_session(): void
    {
        $this->cash('REC-ADMIN', 100, $this->admin);
        $this->assertNull(TAccountTran::query()->where('trance_no', 'REC-ADMIN')->where('AccCode', AccountingService::CASH)->value('cashier_session_id'));
    }

    public function test_manager_can_force_close_and_cashier_cannot_close_anothers_session(): void
    {
        Sanctum::actingAs($this->cashierA);
        $id = $this->postJson('/api/v1/cashier-sessions/open', ['opening_float_counted' => 0])->assertCreated()->json('data.id');

        Sanctum::actingAs($this->cashierB);
        $this->postJson("/api/v1/cashier-sessions/{$id}/close", ['counted_cash' => 0])->assertNotFound();
        $this->getJson('/api/v1/cashier-sessions')->assertOk()->assertJsonCount(0, 'data');

        Sanctum::actingAs($this->manager);
        $this->getJson('/api/v1/cashier-sessions')->assertOk()->assertJsonCount(1, 'data');
        $this->postJson("/api/v1/cashier-sessions/{$id}/close", ['counted_cash' => 0])
            ->assertOk()
            ->assertJsonPath('data.closed_by', $this->manager->id);
    }

    public function test_cannot_open_two_sessions(): void
    {
        Sanctum::actingAs($this->cashierA);
        $this->postJson('/api/v1/cashier-sessions/open', ['opening_float_counted' => 0])->assertCreated();
        $this->postJson('/api/v1/cashier-sessions/open', ['opening_float_counted' => 0])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('cashier_session');
    }

    private function cash(string $number, float $amount, User $user): void
    {
        app(AccountingService::class)->postBalanced('TEST_RECEIPT', $number, $this->today, AccountingService::CASH, AccountingService::SALES_INCOME, $amount, $user);
    }

    private function cashOut(string $number, float $amount, User $user): void
    {
        app(AccountingService::class)->postBalanced('EXPENSE', $number, $this->today, AccountingService::GENERAL_EXPENSE, AccountingService::CASH, $amount, $user);
    }

    private function grant(Role $role, string $module, bool $create, bool $update): void
    {
        RolePermission::create([
            'role_id' => $role->id, 'module' => $module,
            'can_create' => $create, 'can_read' => true, 'can_update' => $update, 'can_delete' => false,
            'BC' => 'HQ', 'UID' => 'system',
        ]);
    }

    private function makeUser(string $name, Role $role): User
    {
        return User::create([
            'username' => $name,
            'email' => "{$name}@example.com",
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
    }
}
