<?php

namespace Tests\Feature;

use App\Models\MSchema;
use App\Models\Role;
use App\Models\RolePermission;
use App\Models\SalesTarget;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TargetSetupTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
    }

    public function test_super_admin_can_save_and_read_targets(): void
    {
        Sanctum::actingAs($this->admin);

        $this->putJson('/api/v1/targets', $this->payload(2026, 1200, 100))
            ->assertOk()
            ->assertJsonPath('data.yearly.sales', 1200)
            ->assertJsonPath('data.months.0.sales', 100)
            ->assertJsonPath('data.months.11.collection', 50);

        // Saving again updates the same 13 rows instead of adding new ones.
        $this->putJson('/api/v1/targets', $this->payload(2026, 2400, 200))->assertOk();
        $this->assertSame(13, SalesTarget::query()->where('BC', 'HQ')->where('target_year', 2026)->count());

        $this->getJson('/api/v1/targets?year=2026&bc=HQ')
            ->assertOk()
            ->assertJsonPath('data.yearly.sales', 2400)
            ->assertJsonPath('data.months.5.sales', 200)
            ->assertJsonPath('data.months.5.month', 6);

        $this->getJson('/api/v1/targets?year=2027&bc=HQ')
            ->assertOk()
            ->assertJsonPath('data.yearly.sales', 0)
            ->assertJsonCount(12, 'data.months');
    }

    public function test_non_super_admin_cannot_manage_targets(): void
    {
        $manager = $this->reportsUser();
        Sanctum::actingAs($manager);

        $this->getJson('/api/v1/targets?year=2026')->assertForbidden();
        $this->putJson('/api/v1/targets', $this->payload(2026, 1200, 100))->assertForbidden();
        $this->assertSame(0, SalesTarget::query()->count());
    }

    public function test_validation_rejects_negative_amounts_and_wrong_month_count(): void
    {
        Sanctum::actingAs($this->admin);

        $negative = $this->payload(2026, 1200, 100);
        $negative['months'][3]['hp'] = -5;
        $this->putJson('/api/v1/targets', $negative)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['months.3.hp']);

        $short = $this->payload(2026, 1200, 100);
        array_pop($short['months']);
        $this->putJson('/api/v1/targets', $short)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['months']);
    }

    public function test_report_returns_monthly_target_and_achievement_for_user_branch(): void
    {
        Sanctum::actingAs($this->admin);
        $this->putJson('/api/v1/targets', $this->payload(2026, 1000, 100))->assertOk();

        $this->invoice('INV-1', '2026-01-10', 60, 'HQ');
        $this->invoice('INV-2', '2026-01-25', 40, 'HQ');
        $this->invoice('INV-3', '2026-03-05', 300, 'HQ');
        $this->invoice('INV-OTHER', '2026-01-10', 999, 'BR2');   // other branch
        $this->invoice('INV-OLD', '2025-12-31', 999, 'HQ');      // other year
        $this->customerPayment('PAY-1', '2026-02-14', 75);
        $this->hpAgreement('HP-1', '2026-02-20', 500);

        $response = $this->getJson('/api/v1/reports/targets?year=2026')->assertOk();

        $response
            ->assertJsonPath('data.year', 2026)
            ->assertJsonCount(12, 'data.months')
            ->assertJsonPath('data.months.0.label', 'Jan')
            ->assertJsonPath('data.months.0.sales.target', 100)
            ->assertJsonPath('data.months.0.sales.achieved', 100)
            ->assertJsonPath('data.months.2.sales.achieved', 300)
            ->assertJsonPath('data.months.1.collection.achieved', 75)
            ->assertJsonPath('data.months.1.hp.achieved', 500)
            ->assertJsonPath('data.yearly.sales.target', 1000)
            ->assertJsonPath('data.yearly.sales.achieved', 400)
            ->assertJsonPath('data.yearly.sales.percent', 40);
    }

    public function test_report_is_available_to_users_with_reports_permission(): void
    {
        Sanctum::actingAs($this->reportsUser());

        $this->getJson('/api/v1/reports/targets?year=2026')
            ->assertOk()
            ->assertJsonPath('data.yearly.sales.percent', null);
    }

    private function payload(int $year, float $yearlySales, float $monthlySales): array
    {
        return [
            'bc' => 'HQ',
            'year' => $year,
            'yearly' => ['sales' => $yearlySales, 'hp' => 600, 'collection' => 600],
            'months' => array_map(fn (int $month) => [
                'month' => $month,
                'sales' => $monthlySales,
                'hp' => 50,
                'collection' => 50,
            ], range(1, 12)),
        ];
    }

    private function reportsUser(): User
    {
        $role = Role::create(['name' => 'Manager', 'description' => 'Manager']);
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

        return User::create([
            'username' => 'manager',
            'email' => 'manager@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
    }

    private function invoice(string $no, string $date, float $amount, string $branch): void
    {
        DB::table('t_invoice_sums')->insert([
            'Invoice_no' => $no,
            'Invoice_date' => $date,
            'Customer_NIC' => '901234567V',
            'Gross_Amount' => $amount,
            'Net_Amount' => $amount,
            'BC' => $branch,
            'UID' => 'admin',
        ]);
    }

    private function customerPayment(string $no, string $date, float $amount): void
    {
        DB::table('t_customer_payments')->insert([
            'Payment_no' => $no,
            'Payment_date' => $date,
            'Customer_NIC' => '901234567V',
            'Payment_Amount' => $amount,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }

    public function test_target_setup_returns_hp_instalments_due_for_collection_prefill(): void
    {
        Sanctum::actingAs($this->admin);

        $this->hpAgreement('HP-1', '2026-01-05', 900);
        $this->instalment('HP-1', '2026-02-05', 300);
        $this->instalment('HP-1', '2026-03-05', 300);
        $this->instalment('HP-1', '2026-03-20', 150.5);
        $this->instalment('HP-1', '2027-01-05', 300);          // other year
        $this->hpAgreement('HP-RET', '2026-01-05', 500, 'returned');
        $this->instalment('HP-RET', '2026-02-05', 999);        // returned agreement

        $this->getJson('/api/v1/targets?year=2026&bc=HQ')
            ->assertOk()
            ->assertJsonCount(12, 'data.collection_due.months')
            ->assertJsonPath('data.collection_due.months.0.amount', 0)
            ->assertJsonPath('data.collection_due.months.1.amount', 300)
            ->assertJsonPath('data.collection_due.months.2.amount', 450.5)
            ->assertJsonPath('data.collection_due.yearly', 750.5)
            ->assertJsonPath('data.yearly.collection', 0);
    }

    public function test_target_setup_returns_total_money_to_collect_from_customers(): void
    {
        Sanctum::actingAs($this->admin);

        // Credit sales: 1000 - 200 paid - 100 returned = 700 outstanding; a fully paid one adds 0.
        $this->invoice('INV-1', '2026-01-10', 1000, 'HQ');
        DB::table('t_invoice_sums')->where('Invoice_no', 'INV-1')
            ->update(['status' => 'partially_returned', 'paid_amount' => 200, 'returned_amount' => 100]);
        $this->invoice('INV-PAID', '2026-01-10', 500, 'HQ');
        DB::table('t_invoice_sums')->where('Invoice_no', 'INV-PAID')
            ->update(['status' => 'posted', 'paid_amount' => 500]);
        $this->invoice('INV-OTHER', '2026-01-10', 999, 'BR2');
        DB::table('t_invoice_sums')->where('Invoice_no', 'INV-OTHER')->update(['status' => 'posted']);

        // HP: 1500 outstanding + 250 down payment outstanding; returned agreements are ignored.
        $this->hpAgreement('HP-1', '2026-01-05', 2000);
        DB::table('t_hire_purchase_sums')->where('invoice_no', 'HP-1')
            ->update(['outstanding_amount' => 1500, 'down_payment_outstanding' => 250]);
        $this->hpAgreement('HP-RET', '2026-01-05', 900, 'returned');
        DB::table('t_hire_purchase_sums')->where('invoice_no', 'HP-RET')
            ->update(['outstanding_amount' => 900]);

        $this->getJson('/api/v1/targets?year=2026&bc=HQ')
            ->assertOk()
            ->assertJsonPath('data.collection_receivable.sales', 700)
            ->assertJsonPath('data.collection_receivable.hp', 1750)
            ->assertJsonPath('data.collection_receivable.total', 2450);
    }

    private function instalment(string $invoiceNo, string $date, float $amount): void
    {
        DB::table('t_instalments')->insert([
            'invoice_no' => $invoiceNo,
            'agreement_no' => "AG-{$invoiceNo}",
            'invoice_date' => '2026-01-01',
            'customer_code' => 'CUST001',
            'instalment_date' => $date,
            'instalment_amount' => $amount,
            'base_amount' => $amount,
            'instalment' => $amount,
            'amount_pay' => 0,
            'balance_amount' => $amount,
            'status' => 'pending',
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }

    private function hpAgreement(string $no, string $date, float $amount, string $status = 'active'): void
    {
        MSchema::firstOrCreate(['SchemaType' => 'TEST'], [
            'DownpaymentPrecentage' => 20,
            'InstallmentRate' => 10,
            'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2,
            'PanaltyCharage' => 2.5,
            'GracePeriodDays' => 5,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
        DB::table('t_hire_purchase_sums')->insert([
            'invoice_no' => $no,
            'agreement_no' => "AG-{$no}",
            'invoice_date' => $date,
            'customer_code' => 'CUST001',
            'customer_nic' => '901234567V',
            'schema_type' => 'TEST',
            'document_charge_rate' => 0,
            'document_charge' => 0,
            'down_payment_rate' => 0,
            'down_payment' => 0,
            'instalment_rate' => 0,
            'instalment_amount' => 0,
            'no_of_instalment' => 1,
            'instalment_due_date' => 1,
            'instalment' => 0,
            'due_amount' => 0,
            'gross_amount' => $amount,
            'net_amount' => $amount,
            'status' => $status,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }
}
