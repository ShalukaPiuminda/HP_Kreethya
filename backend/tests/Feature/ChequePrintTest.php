<?php

namespace Tests\Feature;

use App\Models\BankDetail;
use App\Models\Role;
use App\Models\TSupCheque;
use App\Models\TSupplierPayment;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ChequePrintTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private User $developer;
    private BankDetail $bank;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $this->admin = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->developer = User::create([
            'username' => 'dev', 'email' => 'dev@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        $this->developer->forceFill(['is_developer' => true])->save();

        $this->bank = BankDetail::create(['bank_name' => 'Test Bank', 'account_no' => '1002003001', 'BC' => 'HQ', 'UID' => 'admin']);
    }

    private function template(float $x): array
    {
        return [
            'version' => 1,
            'paper' => ['width_mm' => 178, 'height_mm' => 89],
            'font' => ['family' => 'Arial, sans-serif', 'size' => 10],
            'elements' => [
                ['id' => 'payee', 'type' => 'text', 'x' => $x, 'y' => 20, 'w' => 120, 'h' => 6, 'text' => '{{payee}}'],
            ],
        ];
    }

    private function save(string $document, float $x, bool $active = true)
    {
        return $this->putJson("/api/v1/developer/print-designs/{$document}", ['active' => $active, 'template' => $this->template($x)]);
    }

    private function cheque(string $status = 'pending'): TSupCheque
    {
        TSupplierPayment::create([
            'Payment_no' => 'SP-0001', 'Payment_date' => '2026-12-10', 'Supplier_Code' => 'SUP-1',
            'Supplier_Name' => 'ABC Distributors', 'Payment_Amount' => 120000.5, 'cheque_payment' => 120000.5,
            'BC' => 'HQ', 'UID' => 'admin',
        ]);

        return TSupCheque::create([
            'trans_no' => 'SP-0001', 'trans_type' => 'SUPPLIER_PAYMENT', 'source_bank_detail_id' => $this->bank->id,
            'bank' => 'Test Bank', 'branch_code' => '001', 'cheques_no' => '000123', 'acc_no' => '1002003001',
            'release_date' => '2026-12-15', 'amount' => 120000.5, 'status' => $status, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
    }

    public function test_cheque_bank_key_must_reference_an_existing_bank_account(): void
    {
        Sanctum::actingAs($this->developer);
        $this->save('cheque_bank_999', 10)->assertNotFound();
        $this->save('cheque_bank_abc', 10)->assertNotFound();
        $this->save("cheque_bank_{$this->bank->id}", 10)->assertOk();
        $this->save('cheque', 10)->assertOk();
    }

    public function test_bank_layout_falls_back_to_the_default_cheque_layout(): void
    {
        $key = "cheque_bank_{$this->bank->id}";

        Sanctum::actingAs($this->admin);
        $this->getJson("/api/v1/print-designs/{$key}")->assertOk()
            ->assertJsonPath('data.template', null)
            ->assertJsonPath('data.resolved_key', null);

        Sanctum::actingAs($this->developer);
        $this->save('cheque', 11)->assertOk();
        $this->getJson("/api/v1/print-designs/{$key}")->assertOk()
            ->assertJsonPath('data.resolved_key', 'cheque')
            ->assertJsonPath('data.template.elements.0.x', 11);

        // A draft bank layout is not used for printing.
        $this->save($key, 22, false)->assertOk();
        $this->getJson("/api/v1/print-designs/{$key}")->assertOk()->assertJsonPath('data.resolved_key', 'cheque');

        $this->save($key, 22)->assertOk();
        $this->getJson("/api/v1/print-designs/{$key}")->assertOk()
            ->assertJsonPath('data.resolved_key', $key)
            ->assertJsonPath('data.template.elements.0.x', 22);
    }

    public function test_supplier_cheque_print_details_include_the_payee(): void
    {
        $cheque = $this->cheque();
        Sanctum::actingAs($this->admin);

        $this->getJson("/api/v1/cheques/supplier/{$cheque->id}/print")->assertOk()
            ->assertJsonPath('data.payee', 'ABC Distributors')
            ->assertJsonPath('data.cheques_no', '000123')
            ->assertJsonPath('data.release_date', '2026-12-15')
            ->assertJsonPath('data.source_bank_detail_id', $this->bank->id)
            ->assertJsonPath('data.bank', 'Test Bank');

        $this->getJson('/api/v1/cheques/supplier')->assertOk()
            ->assertJsonPath('data.0.payee', 'ABC Distributors');

        $this->postJson("/api/v1/document-prints/supplier-cheque/{$cheque->id}")->assertOk()
            ->assertJsonPath('data.print_count', 1);
    }

    public function test_returned_cheques_cannot_be_printed(): void
    {
        $cheque = $this->cheque('returned');
        Sanctum::actingAs($this->admin);

        $this->getJson("/api/v1/cheques/supplier/{$cheque->id}/print")->assertUnprocessable();
    }
}
