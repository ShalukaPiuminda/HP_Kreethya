<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\MArea;
use App\Models\MRoute;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class CustomerAreaRouteTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test admin']);
        Sanctum::actingAs(User::create([
            'username' => 'area-admin', 'email' => 'area@example.com',
            'password' => 'password', 'role_id' => $role->id, 'BC' => 'HQ',
        ]));
    }

    private function area(string $name, string $branch = 'HQ'): MArea
    {
        return MArea::create(['name' => $name, 'BC' => $branch, 'UID' => 'area-admin']);
    }

    private function areaRoute(string $name, MArea $area): MRoute
    {
        return MRoute::create(['name' => $name, 'area_id' => $area->id, 'BC' => $area->BC, 'UID' => 'area-admin']);
    }

    public function test_area_options_list_areas_of_every_branch_with_their_routes(): void
    {
        $this->areaRoute('Route 01', $this->area('Colombo'));
        $this->areaRoute('Route 99', $this->area('Remote', 'BR02'));

        // Areas and routes are shared by all branches.
        $this->getJson('/api/v1/customers/area-options')
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.name', 'Colombo')
            ->assertJsonPath('data.0.routes.0.name', 'Route 01')
            ->assertJsonPath('data.1.name', 'Remote')
            ->assertJsonPath('data.1.routes.0.name', 'Route 99');
    }

    public function test_customer_saves_updates_and_clears_area_and_route(): void
    {
        $area = $this->area('Colombo');
        $route = $this->areaRoute('Route 01', $area);

        $id = $this->postJson('/api/v1/customers', [
            'name' => 'Routed', 'area_id' => $area->id, 'route_id' => $route->id,
        ])->assertCreated()
            ->assertJsonPath('data.area.name', 'Colombo')
            ->assertJsonPath('data.route.name', 'Route 01')
            ->json('data.id');

        // Editing something else leaves them alone.
        $this->putJson("/api/v1/customers/{$id}", ['name' => 'Renamed'])
            ->assertOk()
            ->assertJsonPath('data.route_id', $route->id);

        $this->putJson("/api/v1/customers/{$id}", ['area_id' => null, 'route_id' => null])->assertOk();
        $this->assertNull(Customer::findOrFail($id)->area_id);
        $this->assertNull(Customer::findOrFail($id)->route_id);

        // A route sent on its own brings its area.
        $this->putJson("/api/v1/customers/{$id}", ['route_id' => $route->id])
            ->assertOk()
            ->assertJsonPath('data.area_id', $area->id);
    }

    public function test_mismatched_area_and_route_are_rejected_but_other_branch_areas_are_shared(): void
    {
        $colombo = $this->area('Colombo');
        $kandy = $this->area('Kandy');
        $route = $this->areaRoute('Route 01', $colombo);
        $remote = $this->area('Remote', 'BR02');

        $this->postJson('/api/v1/customers', ['name' => 'A', 'area_id' => $kandy->id, 'route_id' => $route->id])
            ->assertUnprocessable()->assertJsonValidationErrors('route_id');
        $this->postJson('/api/v1/customers', ['name' => 'B', 'area_id' => null, 'route_id' => $route->id])
            ->assertUnprocessable()->assertJsonValidationErrors('route_id');
        $this->postJson('/api/v1/customers', ['name' => 'C', 'area_id' => $remote->id])
            ->assertCreated();

        $id = $this->postJson('/api/v1/customers', ['name' => 'D', 'area_id' => $colombo->id, 'route_id' => $route->id])
            ->assertCreated()->json('data.id');
        $this->putJson("/api/v1/customers/{$id}", ['area_id' => $kandy->id])
            ->assertUnprocessable()->assertJsonValidationErrors('route_id');
    }

    public function test_route_move_carries_customers_and_used_records_cannot_be_deleted(): void
    {
        $colombo = $this->area('Colombo');
        $kandy = $this->area('Kandy');
        $route = $this->areaRoute('Route 01', $colombo);
        $id = $this->postJson('/api/v1/customers', ['name' => 'E', 'area_id' => $colombo->id, 'route_id' => $route->id])
            ->assertCreated()->json('data.id');

        $this->putJson("/api/v1/routes/{$route->id}", ['area_id' => $kandy->id])->assertOk();
        $this->assertSame($kandy->id, Customer::findOrFail($id)->area_id);

        $this->deleteJson("/api/v1/routes/{$route->id}")->assertUnprocessable();
        $this->putJson("/api/v1/customers/{$id}", ['route_id' => null])->assertOk();
        $this->deleteJson("/api/v1/routes/{$route->id}")->assertOk();
        $this->deleteJson("/api/v1/areas/{$kandy->id}")->assertUnprocessable();
        $this->deleteJson("/api/v1/areas/{$colombo->id}")->assertOk();
    }
}
