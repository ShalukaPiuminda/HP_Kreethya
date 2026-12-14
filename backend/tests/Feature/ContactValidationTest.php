<?php

namespace Tests\Feature;

use App\Models\MCollector;
use App\Models\MSalesman;
use App\Models\Role;
use App\Models\User;
use App\Support\Phone;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Sri Lankan mobile / phone / NIC validation shared by every master form. */
class ContactValidationTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        Sanctum::actingAs(User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]));
    }

    public function test_phone_helper_normalises_every_spelling_to_local_form(): void
    {
        foreach (['0771234567', '771234567', '94771234567', '+94 77 123 4567', '0094-77-1234567'] as $input) {
            $this->assertSame('0771234567', Phone::toLocal($input), $input);
            $this->assertTrue(Phone::isMobile($input), $input);
        }

        $this->assertTrue(Phone::isValid('011 234 5678'));
        $this->assertFalse(Phone::isMobile('0112345678'));
        foreach (['077123456', '07712345678', '1234567890', 'abc', '0012345678'] as $input) {
            $this->assertFalse(Phone::isValid($input), $input);
        }
    }

    public function test_person_phone_fields_must_be_mobile_numbers(): void
    {
        foreach (['/api/v1/salesmen', '/api/v1/collectors'] as $endpoint) {
            $this->postJson($endpoint, ['name' => 'Landline', 'phone' => '0112345678'])
                ->assertUnprocessable()->assertJsonValidationErrors('phone');
            $this->postJson($endpoint, ['name' => 'Short', 'phone' => '077123'])
                ->assertUnprocessable()->assertJsonValidationErrors('phone');
        }

        $this->postJson('/api/v1/guarantors', ['name' => 'G', 'NIC' => '901234567V', 'phone' => '0112345678'])
            ->assertUnprocessable()->assertJsonValidationErrors('phone');
        $this->postJson('/api/v1/customers', ['name' => 'C', 'phone' => '0112345678'])
            ->assertUnprocessable()->assertJsonValidationErrors('phone');
    }

    public function test_mobile_numbers_are_stored_in_local_form(): void
    {
        $this->postJson('/api/v1/salesmen', ['name' => 'Sam', 'phone' => '+94 77 123 4567'])->assertCreated();
        $this->assertSame('0771234567', MSalesman::query()->value('phone'));

        $this->postJson('/api/v1/customers', ['name' => 'Cust', 'phone' => '94712345678', 'phone2' => '011-2345678'])
            ->assertCreated()
            ->assertJsonPath('data.phone', '0712345678')
            ->assertJsonPath('data.phone2', '0112345678');
    }

    public function test_business_phone_fields_accept_landlines_but_not_junk(): void
    {
        $this->postJson('/api/v1/suppliers', ['name' => 'Supplier', 'type' => 'normal', 'phone' => '0112345678'])
            ->assertCreated();
        $this->postJson('/api/v1/suppliers', ['name' => 'Bad', 'type' => 'normal', 'phone' => '12345'])
            ->assertUnprocessable()->assertJsonValidationErrors('phone');
    }

    public function test_collector_nic_is_validated_and_normalised(): void
    {
        $this->postJson('/api/v1/collectors', ['name' => 'Bad NIC', 'nic' => 'ABC123'])
            ->assertUnprocessable()->assertJsonValidationErrors('nic');

        $this->postJson('/api/v1/collectors', ['name' => 'Good NIC', 'nic' => ' 90 1234567v '])->assertCreated();
        $this->assertSame('901234567V', MCollector::query()->value('nic'));

        $this->postJson('/api/v1/collectors', ['name' => 'No NIC'])->assertCreated();
    }

    public function test_unchanged_legacy_values_do_not_block_editing(): void
    {
        $collector = MCollector::create(['name' => 'Old', 'phone' => '12-34', 'nic' => 'OLD-NIC', 'BC' => 'HQ', 'UID' => 'admin']);

        $this->putJson("/api/v1/collectors/{$collector->id}", ['name' => 'Renamed', 'phone' => '12-34', 'nic' => 'OLD-NIC'])
            ->assertOk();
        $this->assertSame('Renamed', $collector->fresh()->name);
        $this->assertSame('12-34', $collector->fresh()->phone);

        $this->putJson("/api/v1/collectors/{$collector->id}", ['name' => 'Renamed', 'phone' => '99-99'])
            ->assertUnprocessable()->assertJsonValidationErrors('phone');
    }
}
