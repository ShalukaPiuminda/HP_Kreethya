<?php

namespace Tests\Feature;

use App\Models\MMainAccountType;
use App\Models\MMainCategory;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BalanceSheetTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        Sanctum::actingAs($admin);
        $this->getJson('/api/v1/finance/options')->assertOk();

        $assets = MMainCategory::where('name', 'Assets')->firstOrFail();
        $liabilities = MMainCategory::where('name', 'Liabilities')->firstOrFail();
        $vehicles = MMainAccountType::create(['category_id' => $assets->id, 'name' => 'Motor Vehicles']);
        $loans = MMainAccountType::create(['category_id' => $liabilities->id, 'name' => 'Long-term Loans']);
        $expense = MMainAccountType::where('name', 'Operating Expenses')->firstOrFail();

        $this->postJson('/api/v1/accounts', ['code' => '1501', 'description' => 'Delivery Van', 'type_id' => $vehicles->id])->assertCreated();
        $this->postJson('/api/v1/accounts', ['code' => '2501', 'description' => 'Bank Loan', 'type_id' => $loans->id])->assertCreated();
        $this->postJson('/api/v1/accounts', ['code' => '5100', 'description' => 'Office Rent', 'type_id' => $expense->id])->assertCreated();

        // FY 2025/26 (April start): capital 10,000 and sales 3,000.
        $this->journal('2025-06-01', '1001', '3001', 10000);
        $this->journal('2025-07-01', '1001', '4002', 3000);
        // FY 2026/27: rent 1,000 and a van bought on a long-term loan.
        $this->journal('2026-05-01', '5100', '1001', 1000);
        $this->journal('2026-06-01', '1501', '2501', 1500);
    }

    private function journal(string $date, string $debit, string $credit, float $amount): void
    {
        $id = $this->postJson('/api/v1/journals', [
            'date' => $date,
            'narration' => 'Balance sheet test',
            'lines' => [
                ['account_code' => $debit, 'debit' => $amount],
                ['account_code' => $credit, 'credit' => $amount],
            ],
        ])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/journals/{$id}/post")->assertOk();
    }

    private function group(array $data, string $section, string $key): array
    {
        return collect($data['sections'][$section]['groups'])->firstWhere('key', $key);
    }

    public function test_balance_sheet_balances_and_classifies_accounts(): void
    {
        $data = $this->getJson('/api/v1/reports/balance-sheet?as_of=2026-12-10&compare_to=2026-03-31')
            ->assertOk()
            ->json('data');

        $this->assertSame('2026-04-01', $data['financial_year_start']);
        $totals = $data['totals'];
        $this->assertEqualsWithDelta(13500, $totals['assets'], 0.001);
        $this->assertEqualsWithDelta(1500, $totals['non_current_assets'], 0.001);
        $this->assertEqualsWithDelta(12000, $totals['current_assets'], 0.001);
        $this->assertEqualsWithDelta(1500, $totals['liabilities'], 0.001);
        $this->assertEqualsWithDelta(1500, $totals['non_current_liabilities'], 0.001);
        $this->assertEqualsWithDelta(12000, $totals['equity'], 0.001);
        $this->assertEqualsWithDelta(0, $totals['difference'], 0.001);
        $this->assertEqualsWithDelta(12000, $totals['net_assets'], 0.001);

        $earnings = $this->group($data, 'equity', 'earnings')['types'][0]['accounts'];
        $this->assertEqualsWithDelta(3000, $earnings[0]['amount'], 0.001);   // prior-year sales
        $this->assertEqualsWithDelta(-1000, $earnings[1]['amount'], 0.001);  // current-year rent

        $van = collect($this->group($data, 'assets', 'non_current')['types'])->firstWhere('name', 'Motor Vehicles');
        $this->assertSame('1501', $van['accounts'][0]['code']);

        // Comparison at the previous year end: capital + that year's profit, nothing else yet.
        $compare = $data['compare_totals'];
        $this->assertEqualsWithDelta(13000, $compare['assets'], 0.001);
        $this->assertEqualsWithDelta(0, $compare['liabilities'], 0.001);
        $this->assertEqualsWithDelta(13000, $compare['equity'], 0.001);
        $this->assertEqualsWithDelta(0, $compare['difference'], 0.001);
        $compareEarnings = $this->group($data, 'equity', 'earnings')['types'][0]['accounts'];
        $this->assertEqualsWithDelta(0, $compareEarnings[0]['compare_amount'], 0.001);
        $this->assertEqualsWithDelta(3000, $compareEarnings[1]['compare_amount'], 0.001);
    }

    public function test_year_start_month_moves_profit_between_retained_and_current(): void
    {
        $data = $this->getJson('/api/v1/reports/balance-sheet?as_of=2026-12-10&year_start_month=8')
            ->assertOk()
            ->json('data');

        $this->assertSame('2026-08-01', $data['financial_year_start']);
        $this->assertNull($data['compare_totals']);
        $earnings = $this->group($data, 'equity', 'earnings')['types'][0]['accounts'];
        // Year starts 1 Aug 2026: the sales and the May rent are both prior-year profit.
        $this->assertEqualsWithDelta(2000, $earnings[0]['amount'], 0.001);
        $this->assertEqualsWithDelta(0, $earnings[1]['amount'], 0.001);
        $this->assertEqualsWithDelta(0, $data['totals']['difference'], 0.001);

        $this->getJson('/api/v1/reports/balance-sheet?year_start_month=13')->assertUnprocessable();
    }
}
