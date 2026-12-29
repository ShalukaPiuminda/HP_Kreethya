<?php

namespace Tests\Feature;

use App\Models\BranchDel;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\TInvoiceSum;
use App\Models\User;
use App\Models\UserBranch;
use App\Services\CustomReportService;
use App\Support\BranchScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Managers with the "All-branch view" permission read reports, statements, dashboards and lists
 * over all their branches or chosen ones. Writes stay in the active branch.
 */
class MultiBranchViewTest extends TestCase
{
    use RefreshDatabase;

    private Role $manager;

    protected function setUp(): void
    {
        parent::setUp();

        BranchDel::create(['bccode' => 'HQ', 'name' => 'Head Office']);
        BranchDel::create(['bccode' => 'BR2', 'name' => 'Kandy']);
        BranchDel::create(['bccode' => 'BR3', 'name' => 'Galle']);
        $this->manager = Role::create(['name' => 'Manager', 'description' => 'Branch manager']);
        foreach (['reports', 'sales', 'hire-purchase', 'customer-payments', 'accounts'] as $module) {
            $this->grant($module, ['can_read' => true]);
        }

        foreach ([['INV-HQ-1', 'HQ', 1000], ['INV-HQ-2', 'HQ', 500], ['INV-BR2-1', 'BR2', 2000], ['INV-BR3-1', 'BR3', 4000]] as [$no, $bc, $amount]) {
            TInvoiceSum::create([
                'Invoice_no' => $no, 'Invoice_date' => '2026-12-10', 'customer_code' => 'C1', 'Customer_Name' => 'Nimal',
                'Gross_Amount' => $amount, 'Discount' => 0, 'Net_Amount' => $amount, 'paid_amount' => 0,
                'Credite' => $amount, 'returned_amount' => 0, 'status' => 'posted', 'BC' => $bc, 'UID' => 'seed',
            ]);
        }
        app(\App\Services\AccountingService::class)->ensureSystemAccounts(new User(['BC' => 'HQ', 'username' => 'seed']));
        foreach ([['HQ', 300], ['BR2', 700]] as [$bc, $amount]) {
            foreach ([['1001', $amount, 0], ['3001', 0, $amount]] as [$code, $dr, $cr]) {
                DB::table('t_account_trans')->insert(['BC' => $bc, 'UID' => 'seed', 'AccCode' => $code, 'Ddate' => '2026-12-10',
                    'trance_type' => 'TEST', 'trance_no' => "T-{$bc}", 'no' => "T-{$bc}", 'dr_amount' => $dr, 'cr_amount' => $cr]);
            }
        }
    }

    private function grant(string $module, array $actions): void
    {
        RolePermission::updateOrCreate(
            ['role_id' => $this->manager->id, 'module' => $module],
            ['can_create' => false, 'can_read' => false, 'can_update' => false, 'can_delete' => false, 'BC' => 'HQ', 'UID' => 'seed', ...$actions]
        );
        RolePermission::forgetCachedForRole($this->manager->id);
    }

    /** A manager working in HQ with access to HQ and BR2 (not BR3). */
    private function managerUser(bool $viewAll = true): User
    {
        if ($viewAll) {
            $this->grant(BranchScope::PERMISSION, ['can_read' => true]);
        }
        $user = User::create([
            'username' => 'manager', 'email' => 'manager@erp.com', 'password' => 'password',
            'role_id' => $this->manager->id, 'BC' => 'HQ',
        ]);
        UserBranch::create(['user_id' => $user->id, 'BC' => 'HQ']);
        UserBranch::create(['user_id' => $user->id, 'BC' => 'BR2']);
        Sanctum::actingAs($user);

        return $user;
    }

    public function test_without_the_permission_only_the_active_branch_is_shown(): void
    {
        $this->managerUser(viewAll: false);

        $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31')
            ->assertOk()->assertJsonPath('data.summary.net_total', 1500);
        $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31&branches=HQ')
            ->assertOk()->assertJsonPath('data.summary.net_total', 1500);
        $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31&branches=all')->assertForbidden();
        $this->getJson('/api/v1/reports/sales?branches[]=BR2')->assertForbidden();
        $this->getJson('/api/v1/user')->assertJsonPath('data.can_view_all_branches', false);
    }

    public function test_reports_cover_all_or_chosen_branches(): void
    {
        $this->managerUser();
        $this->getJson('/api/v1/user')->assertJsonPath('data.can_view_all_branches', true);

        $all = $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31&branches=all')->assertOk();
        // BR3 is not one of the manager's branches, so "all" means HQ + BR2.
        $all->assertJsonPath('data.summary.net_total', 3500)->assertJsonPath('data.summary.rows', 3);
        $this->assertEqualsCanonicalizing(['HQ', 'HQ', 'BR2'], collect($all->json('data.rows'))->pluck('BC')->all());

        $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31&branches[]=BR2')
            ->assertOk()->assertJsonPath('data.summary.net_total', 2000);
        $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31&branches=HQ,BR2')
            ->assertOk()->assertJsonPath('data.summary.net_total', 3500);
        $this->getJson('/api/v1/reports/sales?from=2026-12-01&to=2026-12-31&branches=BR3')->assertForbidden();

        $this->getJson('/api/v1/reports/overview?from=2026-12-01&to=2026-12-31&branches=all')
            ->assertOk()->assertJsonPath('data.sales', 3500)->assertJsonPath('data.customer_receivables', 3500);
        // The overview cache is per branch set: the single-branch figure is not served from it.
        $this->getJson('/api/v1/reports/overview?from=2026-12-01&to=2026-12-31')
            ->assertOk()->assertJsonPath('data.sales', 1500);
    }

    public function test_financial_statements_add_up_the_branches(): void
    {
        $this->managerUser();

        $cash = fn ($response) => collect($response->json('data.accounts'))->firstWhere('code', '1001');
        $this->assertEquals(300, $cash($this->getJson('/api/v1/reports/trial-balance?to=2026-12-31'))['debit']);
        $this->assertEquals(1000, $cash($this->getJson('/api/v1/reports/trial-balance?to=2026-12-31&branches=all'))['debit']);

        $this->getJson('/api/v1/reports/balance-sheet?as_of=2026-12-31&branches=all')
            ->assertOk()->assertJsonPath('data.branches', ['BR2', 'HQ']);

        $ledger = $this->getJson('/api/v1/accounts/1001/ledger?from=2026-12-01&to=2026-12-31&branches=all')->assertOk();
        $this->assertEqualsCanonicalizing(['HQ', 'BR2'], collect($ledger->json('data.rows'))->pluck('BC')->all());
    }

    public function test_custom_reports_expand_the_branch_placeholder(): void
    {
        $user = $this->managerUser();
        $definition = [
            'sql_query' => 'SELECT h.BC AS branch, SUM(h.Net_Amount) AS total FROM t_invoice_sums h WHERE h.BC = :bc AND h.Net_Amount > :min GROUP BY h.BC ORDER BY h.BC',
            'parameters' => [['name' => 'min', 'label' => 'Min', 'type' => 'number', 'required' => false, 'default' => 0]],
            'columns' => [],
        ];
        $prepare = new \ReflectionMethod(CustomReportService::class, 'prepare');
        $run = function (CustomReportService $service) use ($prepare, $definition, $user) {
            [$sql, $bindings] = $prepare->invoke($service, $definition, $user, ['min' => 0]);

            return [$sql, collect(DB::select($sql, $bindings))->pluck('total', 'branch')->map(fn ($total) => (float) $total)->all()];
        };

        [$sql, $single] = $run(app(CustomReportService::class));
        $this->assertStringContainsString('h.BC = ?', $sql);
        $this->assertSame(['HQ' => 1500.0], $single);

        [$sql, $both] = $run(app(CustomReportService::class)->forBranches(['BR2', 'HQ']));
        $this->assertStringContainsString('h.BC IN (?, ?)', $sql);
        $this->assertSame(['BR2' => 2000.0, 'HQ' => 1500.0], $both);

        // A :bc that is not compared with = cannot cover several branches.
        $this->expectException(\Illuminate\Validation\ValidationException::class);
        $prepare->invoke(app(CustomReportService::class)->forBranches(['BR2', 'HQ']), ['sql_query' => 'SELECT :bc AS branch', 'parameters' => [], 'columns' => []], $user, []);
    }

    public function test_lists_show_several_branches_and_other_branch_records_open_read_only(): void
    {
        $this->managerUser();
        $this->getJson('/api/v1/customer-payments/credit-customers?branches=all')
            ->assertOk()->assertJsonPath('data.0.outstanding', 3500);

        $this->getJson('/api/v1/sales-invoices')->assertOk()->assertJsonPath('summary.invoices', 2);
        $list = $this->getJson('/api/v1/sales-invoices?branches=all')->assertOk();
        $this->assertEqualsCanonicalizing(['INV-HQ-1', 'INV-HQ-2', 'INV-BR2-1'], collect($list->json('data'))->pluck('Invoice_no')->all());

        $kandy = TInvoiceSum::query()->where('Invoice_no', 'INV-BR2-1')->firstOrFail();
        $this->getJson("/api/v1/sales-invoices/{$kandy->id}")
            ->assertOk()->assertJsonPath('data.read_only_other_branch', true);
        $galle = TInvoiceSum::query()->where('Invoice_no', 'INV-BR3-1')->firstOrFail();
        $this->getJson("/api/v1/sales-invoices/{$galle->id}")->assertNotFound();

        // Changing another branch's invoice is still impossible without switching branch.
        $this->expectException(\Illuminate\Database\Eloquent\ModelNotFoundException::class);
        app(\App\Services\SalesService::class)->invoiceEditCheck($kandy->id, auth()->user());
    }

    public function test_dashboard_combines_branches(): void
    {
        $this->managerUser();

        $daily = fn ($response) => collect($response->json('data.daily_sales'))->sum('total');
        $this->assertEquals(1500, $daily($this->getJson('/api/v1/hp-api/dashboard-charts?from=2026-12-01&to=2026-12-31')));
        $this->assertEquals(3500, $daily($this->getJson('/api/v1/hp-api/dashboard-charts?from=2026-12-01&to=2026-12-31&branches=all')));
    }
}
