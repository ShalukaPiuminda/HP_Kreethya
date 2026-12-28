<?php

namespace Tests\Feature;

use App\Models\MSchema;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class HPDashboardTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2026-06-15 10:00:00');

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        Sanctum::actingAs(User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]));
        MSchema::create([
            'SchemaType' => 'HP-6',
            'DownpaymentPrecentage' => 20,
            'InstallmentRate' => 10,
            'NoOfInstallment' => 6,
            'DocumentCharagePrecentage' => 2,
            'PanaltyCharage' => 2.5,
            'GracePeriodDays' => 5,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_dashboard_reports_portfolio_arrears_ageing_and_activity(): void
    {
        // A: active, two overdue instalments (oldest 45 days), one due today, one next week.
        $this->agreement('HP-A', '2026-04-01', 1200, 900, 'active', 'HQ', 200);
        $this->instalment('HP-A', '2026-05-01', 100, 100, 'pending');      // 45 days overdue
        $this->instalment('HP-A', '2026-06-01', 100, 40, 'partial');       // 14 days overdue
        $this->instalment('HP-A', '2026-06-15', 100, 100, 'pending');      // due today
        $this->instalment('HP-A', '2026-06-20', 100, 100, 'pending');      // next 7 days
        // B: active, one overdue instalment 100 days old.
        $this->agreement('HP-B', '2026-02-01', 800, 600, 'active', 'HQ', 0);
        $paidId = $this->instalment('HP-B', '2026-03-07', 150, 150, 'pending'); // 100 days overdue
        $this->instalment('HP-B', '2026-06-05', 150, 0, 'paid');
        // C: completed, overdue-looking rows are ignored because the agreement is closed.
        $this->agreement('HP-C', '2026-06-02', 500, 0, 'completed', 'HQ', 100);
        $this->instalment('HP-C', '2026-05-01', 100, 100, 'pending');
        // Other branch is excluded.
        $this->agreement('HP-X', '2026-06-03', 999, 999, 'active', 'BR2', 0);
        $this->instalment('HP-X', '2026-05-01', 999, 999, 'pending', 'BR2');

        $this->payment($paidId, 'HP-B', '2026-06-05', 150, 10);

        $response = $this->getJson('/api/v1/hp/dashboard?from=2026-06-01&to=2026-06-30')->assertOk();

        $response
            ->assertJsonPath('data.portfolio.active_agreements', 2)
            ->assertJsonPath('data.portfolio.active_outstanding', 1500)
            ->assertJsonPath('data.arrears.agreements', 2)
            ->assertJsonPath('data.arrears.instalments', 3)
            ->assertJsonPath('data.arrears.amount', 290)
            ->assertJsonPath('data.arrears.portfolio_at_risk_percent', 100)
            ->assertJsonPath('data.arrears.ageing.1.agreements', 1)       // 31-60: HP-A (45 days)
            ->assertJsonPath('data.arrears.ageing.1.amount', 140)
            ->assertJsonPath('data.arrears.ageing.3.agreements', 1)       // 90+: HP-B
            ->assertJsonPath('data.arrears.top.0.invoice_no', 'HP-B')
            ->assertJsonPath('data.arrears.top.0.days_overdue', 100)
            ->assertJsonPath('data.due.today.instalments', 1)
            ->assertJsonPath('data.due.today.amount', 100)
            ->assertJsonPath('data.due.next_7_days.amount', 100)
            ->assertJsonPath('data.activity.new_agreements', 1)            // HP-C (HQ, in June)
            ->assertJsonPath('data.activity.new_agreement_value', 500)
            ->assertJsonPath('data.activity.collections', 160)
            ->assertJsonPath('data.activity.penalty_collected', 10)
            ->assertJsonPath('data.activity.due_in_period', 450)          // 100+100+100+150 (HQ, June)
            ->assertJsonPath('data.activity.collection_rate_percent', 35.6)
            ->assertJsonPath('data.schemes.0.schema_type', 'HP-6');
    }

    public function test_mobile_cards_reconcile_with_receipts_sales_and_ledger(): void
    {
        $url = '/api/v1/hp-api/dashboard-overview?from=2026-06-01&to=2026-06-30';
        $base = ['BC' => 'HQ', 'UID' => 'admin'];
        DB::table('t_invoice_sums')->insert($base + ['Invoice_no' => 'S1', 'Invoice_date' => '2026-06-01', 'Customer_NIC' => '1',
            'Gross_Amount' => 1000, 'Net_Amount' => 1000, 'Cash_Pay' => 400, 'paid_amount' => 700, 'Credite' => 300]);
        DB::table('t_customer_payments')->insert($base + ['Payment_no' => 'R1', 'Payment_date' => '2026-06-02', 'Customer_NIC' => '1', 'Payment_Amount' => 300]);
        DB::table('t_advanc_cus_payments')->insert($base + ['payment_no' => 'ADV1', 'payment_date' => '2026-06-02',
            'customer_nic' => '1', 'customer_code' => 'C1', 'customer_name' => 'Customer', 'amount' => 75, 'cash_payment' => 75, 'remaining_amount' => 0]);
        foreach ([['E1', 'HQ', 'posted'], ['E2', 'HQ', 'void'], ['E3', 'BR2', 'posted']] as [$no, $branch, $status]) {
            DB::table('t_expenses')->insert(['BC' => $branch, 'UID' => 'admin', 'status' => $status,
                'Expense_no' => $no, 'Expense_date' => '2026-06-01', 'ExpenseType' => 'Rent', 'Expense_Amount' => 80]);
        }
        app(\App\Services\AccountingService::class)->ensureSystemAccounts(auth()->user());
        foreach ([['1001', 0, 50], ['1002', 50, 0], ['1001', 75, 0]] as [$code, $debit, $credit]) {
            DB::table('t_account_trans')->insert($base + ['AccCode' => $code, 'Ddate' => '2026-06-02', 'trance_type' => 'TEST',
                'trance_no' => 'T1', 'no' => 'T1', 'dr_amount' => $debit, 'cr_amount' => $credit]);
        }
        $this->agreement('HP-A', '2026-04-01', 1200, 900, 'active', 'HQ', 200);
        foreach ([1, 2] as $day) {
            $id = $this->instalment('HP-A', "2026-06-0$day", 100, 0, 'paid');
            $this->payment($id, 'HP-A', "2026-06-0$day", 100, 0);
        }
        $this->getJson($url)->assertOk()->assertJsonPath('data.cash_sales', 400)->assertJsonPath('data.credit_sales', 600)
            ->assertJsonPath('data.collections', 375)->assertJsonPath('data.daily_collections.0.total', 375)
            ->assertJsonPath('data.expenses', 80)->assertJsonPath('data.net_cash_flow', 75)->assertJsonPath('data.hp_collections', 200)->assertJsonPath('data.payment_count', 2);
        $this->getJson($url.'&metric=hp_collections')->assertOk()->assertJsonPath('data.data.0.customer_total', 200)
            ->assertJsonPath('data.data.0.agreement_no', 'AG-HP-A');
        foreach (\App\Services\MobileDashboardService::METRICS as $metric) {
            $this->getJson($url.'&metric='.$metric)->assertOk();
        }
        $this->getJson($url.'&metric=unknown')->assertUnprocessable();
    }

    public function test_chart_overdue_series_is_a_running_balance_of_unpaid_instalments(): void
    {
        $this->agreement('HP-A', '2026-04-01', 1200, 900, 'active', 'HQ', 0);
        $this->instalment('HP-A', '2026-05-01', 100, 100, 'pending');   // overdue before the range
        $this->instalment('HP-A', '2026-06-02', 100, 40, 'partial');    // overdue from 06-03
        $this->instalment('HP-A', '2026-06-03', 100, 0, 'paid');        // paid: never counted
        $this->instalment('HP-A', '2026-06-04', 100, 100, 'pending');   // due on the last day: not yet overdue
        $this->agreement('HP-X', '2026-04-01', 999, 999, 'active', 'BR2', 0);
        $this->instalment('HP-X', '2026-05-01', 999, 999, 'pending', 'BR2'); // other branch

        $this->getJson('/api/v1/hp-api/dashboard-charts?from=2026-06-01&to=2026-06-04')
            ->assertOk()
            ->assertJsonCount(4, 'data.daily_overdue')
            ->assertJsonPath('data.daily_overdue.0', ['date' => '2026-06-01', 'total' => 100, 'count' => 1])
            ->assertJsonPath('data.daily_overdue.1', ['date' => '2026-06-02', 'total' => 100, 'count' => 1])
            ->assertJsonPath('data.daily_overdue.2', ['date' => '2026-06-03', 'total' => 140, 'count' => 2])
            ->assertJsonPath('data.daily_overdue.3', ['date' => '2026-06-04', 'total' => 140, 'count' => 2]);
    }

    public function test_recent_hp_collections_include_payment_and_instalment_details(): void
    {
        $this->agreement('HP-A', '2026-04-01', 1200, 900, 'active', 'HQ', 0);
        foreach ([1, 2] as $day) {
            $id = $this->instalment('HP-A', "2026-06-0$day", 100, 0, 'paid');
            $this->payment($id, 'HP-A', "2026-06-0$day", 100, $day);
        }

        $this->getJson('/api/v1/hp-api/recent-transactions?type=hp_collection&limit=5')
            ->assertOk()
            ->assertJsonCount(2, 'data.rows')
            ->assertJsonPath('data.rows.0.invoice', 'HP-A')
            ->assertJsonPath('data.rows.0.agreement', 'AG-HP-A')
            ->assertJsonPath('data.rows.0.penalty', 2)
            ->assertJsonPath('data.rows.1.penalty', 1)
            ->assertJsonPath('data.rows.1.principal', 100);
    }

    public function test_dashboard_requires_hire_purchase_permission(): void
    {
        $role = Role::create(['name' => 'Clerk', 'description' => 'Clerk']);
        RolePermission::create([
            'role_id' => $role->id,
            'module' => 'reports',
            'can_read' => true,
            'can_create' => false,
            'can_update' => false,
            'can_delete' => false,
            'BC' => 'HQ',
            'UID' => 'test',
        ]);
        Sanctum::actingAs(User::create([
            'username' => 'clerk',
            'email' => 'clerk@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]));

        $overview = '/api/v1/hp-api/dashboard-overview?from=2026-06-01&to=2026-06-30';
        $this->getJson($overview)->assertOk();
        $this->getJson('/api/v1/hp/dashboard')->assertForbidden();
        RolePermission::where('role_id', $role->id)->firstOrFail()->delete();
        $this->getJson($overview)->assertForbidden();
    }

    private function agreement(
        string $no,
        string $date,
        float $amount,
        float $outstanding,
        string $status,
        string $branch,
        float $downPayment
    ): void {
        DB::table('t_hire_purchase_sums')->insert([
            'invoice_no' => $no,
            'agreement_no' => "AG-{$no}",
            'invoice_date' => $date,
            'customer_code' => "C-{$no}",
            'customer_name' => "Customer {$no}",
            'customer_nic' => '901234567V',
            'schema_type' => 'HP-6',
            'document_charge_rate' => 0,
            'document_charge' => 0,
            'down_payment_rate' => 0,
            'down_payment' => $downPayment,
            'instalment_rate' => 0,
            'instalment_amount' => 0,
            'no_of_instalment' => 6,
            'instalment_due_date' => 1,
            'instalment' => 0,
            'due_amount' => 0,
            'gross_amount' => $amount,
            'net_amount' => $amount,
            'contract_amount' => $amount,
            'outstanding_amount' => $outstanding,
            'status' => $status,
            'BC' => $branch,
            'UID' => 'admin',
        ]);
    }

    private function instalment(
        string $invoiceNo,
        string $date,
        float $amount,
        float $balance,
        string $status,
        string $branch = 'HQ'
    ): int {
        return (int) DB::table('t_instalments')->insertGetId([
            'invoice_no' => $invoiceNo,
            'agreement_no' => "AG-{$invoiceNo}",
            'invoice_date' => '2026-01-01',
            'customer_code' => "C-{$invoiceNo}",
            'instalment_date' => $date,
            'instalment_amount' => $amount,
            'base_amount' => $amount,
            'instalment' => $amount,
            'amount_pay' => $amount - $balance,
            'balance_amount' => $balance,
            'status' => $status,
            'BC' => $branch,
            'UID' => 'admin',
        ]);
    }

    private function payment(int $instalmentId, string $invoiceNo, string $date, float $principal, float $penalty): void
    {
        DB::table('t_hp_installment_payments')->insert([
            'payment_no' => "PAY-{$instalmentId}",
            'instalment_id' => $instalmentId,
            'invoice_no' => $invoiceNo,
            'payment_date' => $date,
            'principal_amount' => $principal,
            'penalty_amount' => $penalty,
            'total_amount' => $principal + $penalty,
            'payment_method' => 'cash',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }
}
