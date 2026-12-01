<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DocumentPrintTest extends TestCase
{
    use RefreshDatabase;

    private function actingAsBranch(string $branchCode, string $username): User
    {
        $role = Role::firstOrCreate(['name' => Role::SUPER_ADMIN], ['description' => 'Test administrator']);
        $user = User::create([
            'username' => $username,
            'email' => "{$username}@example.com",
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => $branchCode,
        ]);
        Sanctum::actingAs($user);

        return $user;
    }

    public function test_first_print_is_original_and_later_prints_are_counted(): void
    {
        $this->actingAsBranch('HQ', 'admin');

        $this->getJson('/api/v1/document-prints/sales-invoice/15')
            ->assertOk()
            ->assertJsonPath('data.print_count', 0);

        $this->postJson('/api/v1/document-prints/sales-invoice/15')
            ->assertOk()
            ->assertJsonPath('data.print_count', 1)
            ->assertJsonPath('data.last_printed_by', 'admin');

        $this->postJson('/api/v1/document-prints/sales-invoice/15')
            ->assertJsonPath('data.print_count', 2);

        // Other documents and document types keep their own count.
        $this->getJson('/api/v1/document-prints/sales-invoice/16')->assertJsonPath('data.print_count', 0);
        $this->getJson('/api/v1/document-prints/hp-invoice/15')->assertJsonPath('data.print_count', 0);
    }

    public function test_purchase_grn_and_return_prints_are_counted_separately(): void
    {
        $this->actingAsBranch('HQ', 'admin');

        $this->postJson('/api/v1/document-prints/purchase-grn/7')->assertOk()->assertJsonPath('data.print_count', 1);
        $this->getJson('/api/v1/document-prints/purchase-grn/7')->assertJsonPath('data.print_count', 1);
        $this->getJson('/api/v1/document-prints/purchase-return/7')->assertOk()->assertJsonPath('data.print_count', 0);
    }

    public function test_counts_are_scoped_to_the_branch(): void
    {
        $this->actingAsBranch('HQ', 'admin');
        $this->postJson('/api/v1/document-prints/service-intake/3')->assertOk();

        $this->actingAsBranch('BR1', 'branch');
        $this->getJson('/api/v1/document-prints/service-intake/3')->assertJsonPath('data.print_count', 0);
    }

    public function test_unknown_document_type_is_rejected(): void
    {
        $this->actingAsBranch('HQ', 'admin');

        $this->postJson('/api/v1/document-prints/anything/1')->assertNotFound();
    }
}
