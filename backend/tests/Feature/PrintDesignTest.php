<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\RolePermission;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrintDesignTest extends TestCase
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

    private function template(): array
    {
        return [
            'version' => 1,
            'paper' => ['width_mm' => 245, 'height_mm' => 140],
            'font' => ['family' => 'Arial, sans-serif', 'size' => 9],
            'elements' => [
                ['id' => 'no', 'type' => 'text', 'x' => 10.5, 'y' => 8, 'w' => 60, 'h' => 6, 'text' => 'No: {{invoice_no}}', 'bold' => true],
                ['id' => 'items', 'type' => 'table', 'x' => 10, 'y' => 40, 'w' => 220, 'h' => 50, 'table' => [
                    'source' => 'items', 'showHeader' => true,
                    'columns' => [['key' => 'description', 'label' => 'Item', 'width' => 100, 'align' => 'left']],
                ]],
                ['id' => 'total', 'type' => 'text', 'x' => 160, 'y' => 92, 'w' => 70, 'h' => 6, 'follows' => 'items', 'text' => '{{net_amount}}'],
            ],
        ];
    }

    private function save(array $template, bool $active = true, string $document = 'sales_invoice')
    {
        return $this->putJson("/api/v1/developer/print-designs/{$document}", ['active' => $active, 'template' => $template]);
    }

    public function test_standard_layout_applies_until_a_design_is_activated(): void
    {
        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/print-designs/sales_invoice')->assertOk()->assertJsonPath('data.template', null);

        Sanctum::actingAs($this->developer);
        $this->save($this->template(), false)->assertOk();

        // A draft is kept for the developer but not used for printing.
        $this->getJson('/api/v1/developer/print-designs/sales_invoice')->assertOk()
            ->assertJsonPath('data.active', false)
            ->assertJsonPath('data.template.elements.0.text', 'No: {{invoice_no}}');
        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/print-designs/sales_invoice')->assertOk()->assertJsonPath('data.template', null);

        Sanctum::actingAs($this->developer);
        $this->save($this->template())->assertOk();

        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/print-designs/sales_invoice')->assertOk()
            ->assertJsonPath('data.template.paper.width_mm', 245)
            ->assertJsonPath('data.template.elements.0.x', 10.5)
            ->assertJsonPath('data.template.elements.1.table.columns.0.key', 'description')
            ->assertJsonPath('data.template.elements.2.follows', 'items');
    }

    public function test_deleting_a_design_restores_the_standard_layout(): void
    {
        Sanctum::actingAs($this->developer);
        $this->save($this->template(), true, 'hp_invoice')->assertOk();
        $this->deleteJson('/api/v1/developer/print-designs/hp_invoice')->assertOk();
        $this->getJson('/api/v1/print-designs/hp_invoice')->assertOk()->assertJsonPath('data.template', null);
    }

    public function test_only_developer_can_manage_designs(): void
    {
        Sanctum::actingAs($this->admin);

        $this->getJson('/api/v1/developer/print-designs/sales_invoice')->assertForbidden();
        $this->save($this->template())->assertForbidden();
        $this->deleteJson('/api/v1/developer/print-designs/sales_invoice')->assertForbidden();
    }

    public function test_client_designer_requires_the_feature_and_role_permissions(): void
    {
        $role = Role::create(['name' => 'Layout editor']);
        $this->admin->update(['role_id' => $role->id]);
        $url = '/api/v1/print-designer/sales_invoice';
        $payload = ['active' => true, 'template' => $this->template()];

        Sanctum::actingAs($this->developer);
        $this->putJson('/api/v1/developer/features/print_designer', ['enabled' => true])->assertOk();
        Sanctum::actingAs($this->admin->fresh());
        $this->getJson('/api/v1/print-designer')->assertForbidden();
        $this->putJson($url, $payload)->assertForbidden();

        $permission = RolePermission::create([
            'role_id' => $role->id, 'module' => 'print-designer', 'can_update' => true,
            'BC' => 'HQ', 'UID' => 'dev',
        ]);
        $this->getJson('/api/v1/print-designer')->assertOk();
        $this->getJson($url)->assertOk();
        $this->putJson($url, $payload)->assertOk();
        $this->deleteJson($url)->assertForbidden();
        $permission->update(['can_delete' => true]);
        $this->deleteJson($url)->assertOk();

        Sanctum::actingAs($this->developer);
        $this->putJson('/api/v1/developer/features/print_designer', ['enabled' => false])->assertOk();
        Sanctum::actingAs($this->admin->fresh());
        $this->getJson($url)->assertForbidden();
        $this->putJson($url, $payload)->assertForbidden();
        $this->deleteJson($url)->assertForbidden();
    }

    public function test_invalid_designs_are_rejected_and_unknown_keys_dropped(): void
    {
        Sanctum::actingAs($this->developer);

        $this->save($this->template(), true, 'unknown')->assertNotFound();

        $bad = $this->template();
        $bad['elements'][0]['type'] = 'script';
        $this->save($bad)->assertUnprocessable();

        $badFont = $this->template();
        $badFont['font']['family'] = 'Arial; } body { display:none';
        $this->save($badFont)->assertUnprocessable();

        $noColumns = $this->template();
        unset($noColumns['elements'][1]['table']);
        $this->save($noColumns)->assertUnprocessable();

        $extra = $this->template();
        $extra['elements'][0]['onclick'] = 'alert(1)';
        $this->save($extra)->assertOk();
        $this->assertArrayNotHasKey('onclick', $this->getJson('/api/v1/print-designs/sales_invoice')->json('data.template.elements.0'));
    }

    public function test_paper_margins_are_saved_and_retrieved(): void
    {
        $this->actingAs($this->developer);

        $template = $this->template();
        $template['paper']['margin_x_mm'] = 12;
        $template['paper']['margin_y_mm'] = 15;
        $template['paper']['margin_top_mm'] = 15;
        $template['paper']['margin_bottom_mm'] = 10;
        $template['paper']['margin_left_mm'] = 12;
        $template['paper']['margin_right_mm'] = 12;

        $this->save($template, true)->assertOk();

        $response = $this->getJson('/api/v1/developer/print-designs/sales_invoice')->assertOk();
        $this->assertEquals(12, $response->json('data.template.paper.margin_x_mm'));
        $this->assertEquals(15, $response->json('data.template.paper.margin_y_mm'));
        $this->assertEquals(10, $response->json('data.template.paper.margin_bottom_mm'));
    }
}
