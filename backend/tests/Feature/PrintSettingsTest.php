<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrintSettingsTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;
    private User $developer;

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
    }

    private function doc(array $rows, string $key): array
    {
        return collect($rows)->firstWhere('key', $key);
    }

    public function test_defaults_match_the_original_paper_sizes(): void
    {
        Sanctum::actingAs($this->admin);

        $rows = $this->getJson('/api/v1/print-settings')->assertOk()->json('data');

        $invoice = $this->doc($rows, 'sales_invoice');
        $this->assertEquals([140, 245, false], [$invoice['width_mm'], $invoice['height_mm'], $invoice['customised']]);
        $this->assertEquals(0, $this->doc($rows, 'installment_receipt')['height_mm']);
        $this->assertEquals(297, $this->doc($rows, 'hp_document')['height_mm']);
    }

    public function test_developer_can_set_and_reset_a_paper_size(): void
    {
        Sanctum::actingAs($this->developer);

        // Stylo: 24.5 x 14 cm landscape continuous form
        $this->putJson('/api/v1/developer/print-settings', [
            'documents' => ['sales_invoice' => ['width_mm' => 245, 'height_mm' => 140, 'margin_y_mm' => 4, 'margin_x_mm' => 8]],
        ])->assertOk();

        Sanctum::actingAs($this->admin);
        $invoice = $this->doc($this->getJson('/api/v1/print-settings')->json('data'), 'sales_invoice');
        $this->assertEquals([245, 140, 4, 8, true], [
            $invoice['width_mm'], $invoice['height_mm'], $invoice['margin_y_mm'], $invoice['margin_x_mm'], $invoice['customised'],
        ]);

        Sanctum::actingAs($this->developer);
        $this->putJson('/api/v1/developer/print-settings', [
            'documents' => ['sales_invoice' => ['width_mm' => null, 'height_mm' => null, 'margin_y_mm' => null, 'margin_x_mm' => null]],
        ])->assertOk();

        $invoice = $this->doc($this->getJson('/api/v1/print-settings')->json('data'), 'sales_invoice');
        $this->assertEquals([140, 245, false], [$invoice['width_mm'], $invoice['height_mm'], $invoice['customised']]);
    }

    public function test_only_developer_can_change_print_settings(): void
    {
        Sanctum::actingAs($this->admin);

        $this->putJson('/api/v1/developer/print-settings', [
            'documents' => ['sales_invoice' => ['width_mm' => 245]],
        ])->assertForbidden();
    }

    public function test_invalid_sizes_are_rejected(): void
    {
        Sanctum::actingAs($this->developer);

        $this->putJson('/api/v1/developer/print-settings', [
            'documents' => ['sales_invoice' => ['width_mm' => 10]],
        ])->assertUnprocessable();

        $this->putJson('/api/v1/developer/print-settings', [
            'documents' => ['sales_invoice' => ['height_mm' => 12]],
        ])->assertUnprocessable();

        $this->putJson('/api/v1/developer/print-settings', [
            'documents' => ['unknown_doc' => ['width_mm' => 100]],
        ])->assertUnprocessable();
    }
}
