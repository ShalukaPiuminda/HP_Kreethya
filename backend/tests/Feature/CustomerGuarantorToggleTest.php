<?php

namespace Tests\Feature;

use App\Models\MGuarantor;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use App\Support\Features;
use Tests\TestCase;

class CustomerGuarantorToggleTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->enableFeatures(Features::CUSTOMERS_AS_GUARANTORS);
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test admin']);
        Sanctum::actingAs(User::create([
            'username' => 'guarantor-admin', 'email' => 'guarantor@example.com',
            'password' => 'password', 'role_id' => $role->id, 'BC' => 'HQ',
        ]));
    }

    public function test_toggle_adds_updates_and_removes_the_guarantor(): void
    {
        $response = $this->postJson('/api/v1/customers', [
            'name' => 'Nimal Perera', 'NIC' => '901234567V', 'phone' => '0771234567',
            'address' => 'Kandy', 'is_guarantor' => true,
        ])->assertCreated()->assertJsonPath('data.is_guarantor', true);
        $id = $response->json('data.id');
        $code = $response->json('data.Code');

        $guarantor = MGuarantor::where('customer_code', $code)->firstOrFail();
        $this->assertSame('Nimal Perera', $guarantor->name);
        $this->assertSame('901234567V', $guarantor->NIC);
        $this->assertSame('HQ', $guarantor->BC);

        // Editing the customer keeps the guarantor's details in step.
        $this->putJson("/api/v1/customers/{$id}", ['name' => 'Nimal K. Perera'])->assertOk();
        $this->assertSame('Nimal K. Perera', $guarantor->fresh()->name);

        // Toggle off: removed from guarantors.
        $this->putJson("/api/v1/customers/{$id}", ['is_guarantor' => false])
            ->assertOk()->assertJsonPath('data.is_guarantor', false);
        $this->assertDatabaseMissing('m_guarantors', ['customer_code' => $code]);

        // Toggle back on later.
        $this->putJson("/api/v1/customers/{$id}", ['is_guarantor' => true])->assertOk();
        $this->assertDatabaseHas('m_guarantors', ['customer_code' => $code, 'NIC' => '901234567V']);
    }

    public function test_guarantor_needs_a_nic(): void
    {
        $this->postJson('/api/v1/customers', ['name' => 'Cash only', 'is_guarantor' => true])
            ->assertUnprocessable()->assertJsonValidationErrors('is_guarantor');
        $this->assertDatabaseMissing('customers', ['name' => 'Cash only']);
    }

    public function test_existing_guarantor_with_same_nic_is_linked_not_duplicated(): void
    {
        MGuarantor::create(['Code' => 'GUA0001', 'name' => 'Old', 'NIC' => '199012304567', 'BC' => 'HQ', 'UID' => 'x']);

        $code = $this->postJson('/api/v1/customers', [
            'name' => 'Sunil', 'NIC' => '199012304567', 'is_guarantor' => true,
        ])->assertCreated()->json('data.Code');

        $this->assertSame(1, MGuarantor::count());
        $this->assertSame($code, MGuarantor::first()->customer_code);
    }

    public function test_guarantor_on_an_agreement_cannot_be_removed(): void
    {
        $response = $this->postJson('/api/v1/customers', [
            'name' => 'Kamal', 'NIC' => '851234567V', 'is_guarantor' => true,
        ])->assertCreated();
        $guarantor = MGuarantor::where('customer_code', $response->json('data.Code'))->firstOrFail();

        $amounts = array_fill_keys([
            'document_charge_rate', 'document_charge', 'down_payment_rate', 'down_payment',
            'instalment_rate', 'instalment_amount', 'no_of_instalment', 'instalment_due_date',
            'instalment', 'due_amount', 'gross_amount', 'net_amount',
        ], 0);
        DB::table('m_schemas')->insert([
            'SchemaType' => 'X', 'DownpaymentPrecentage' => 0, 'InstallmentRate' => 0, 'NoOfInstallment' => 1,
            'DocumentCharagePrecentage' => 0, 'PanaltyCharage' => 0, 'BC' => 'HQ', 'UID' => 'x',
        ]);
        DB::table('t_hire_purchase_sums')->insert($amounts + [
            'invoice_no' => 'HP0001', 'agreement_no' => 'AG0001', 'invoice_date' => now()->toDateString(),
            'customer_code' => 'OTHER', 'customer_nic' => '700000000V', 'schema_type' => 'X',
            'guarantor_1_code' => $guarantor->Code, 'BC' => 'HQ', 'UID' => 'x',
        ]);

        $this->putJson('/api/v1/customers/'.$response->json('data.id'), ['is_guarantor' => false])
            ->assertUnprocessable()->assertJsonValidationErrors('is_guarantor');
        $this->assertDatabaseHas('m_guarantors', ['id' => $guarantor->id]);
    }
}
