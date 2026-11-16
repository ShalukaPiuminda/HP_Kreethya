<?php

namespace Tests\Feature;

use App\Models\MSchema;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DashboardOverviewTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        Sanctum::actingAs(User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]));
        MSchema::create([
            'SchemaType' => 'TEST',
            'DownpaymentPrecentage' => 20,
            'InstallmentRate' => 10,
            'NoOfInstallment' => 4,
            'DocumentCharagePrecentage' => 2,
            'PanaltyCharage' => 2.5,
            'GracePeriodDays' => 5,
            'BC' => 'HQ',
            'UID' => 'admin',
        ]);
    }

    public function test_overview_includes_hp_sales_and_total_outstanding(): void
    {
        $this->invoice('INV-1', '2026-03-10', 1000, 250, 'HQ');
        $this->invoice('INV-OLD', '2026-01-10', 500, 100, 'HQ');    // outside range, still owed
        $this->invoice('INV-BR2', '2026-03-10', 999, 999, 'BR2');   // other branch

        $this->hpAgreement('HP-1', '2026-03-05', 600, 400, 'active', 'HQ');
        $this->hpAgreement('HP-OLD', '2025-12-01', 300, 150, 'active', 'HQ'); // outside range
        $this->hpAgreement('HP-DONE', '2026-03-06', 200, 0, 'completed', 'HQ');
        $this->hpAgreement('HP-BR2', '2026-03-05', 999, 999, 'active', 'BR2');

        $this->getJson('/api/v1/reports/overview?from=2026-03-01&to=2026-03-31')
            ->assertOk()
            ->assertJsonPath('data.sales', 1000)
            ->assertJsonPath('data.hp_sales', 800)
            ->assertJsonPath('data.customer_receivables', 350)
            ->assertJsonPath('data.active_hp_outstanding', 550)
            ->assertJsonPath('data.total_outstanding', 900);
    }

    private function invoice(string $no, string $date, float $amount, float $credit, string $branch): void
    {
        DB::table('t_invoice_sums')->insert([
            'Invoice_no' => $no,
            'Invoice_date' => $date,
            'Customer_NIC' => '901234567V',
            'Gross_Amount' => $amount,
            'Net_Amount' => $amount,
            'Credite' => $credit,
            'BC' => $branch,
            'UID' => 'admin',
        ]);
    }

    private function hpAgreement(
        string $no,
        string $date,
        float $amount,
        float $outstanding,
        string $status,
        string $branch
    ): void {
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
            'outstanding_amount' => $outstanding,
            'status' => $status,
            'BC' => $branch,
            'UID' => 'admin',
        ]);
    }
}
