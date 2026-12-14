<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\RolePermission;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AuthAuthorizationTest extends TestCase
{
    use RefreshDatabase;

    public function test_login_returns_bearer_token_role_and_permissions(): void
    {
        $role = Role::create([
            'name' => 'Manager',
            'description' => 'Branch manager',
        ]);

        RolePermission::create([
            'role_id' => $role->id,
            'module' => 'items',
            'can_create' => false,
            'can_read' => true,
            'can_update' => false,
            'can_delete' => false,
            'BC' => 'HQ',
            'UID' => 'system',
        ]);

        User::create([
            'username' => 'manager',
            'email' => 'manager@erp.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);

        $this->postJson('/api/v1/login', [
            'email' => 'MANAGER@ERP.COM',
            'password' => 'password',
            'device_name' => 'test-browser',
        ])->assertOk()
            ->assertJsonPath('data.token_type', 'Bearer')
            ->assertJsonPath('data.user.role.name', 'Manager')
            ->assertJsonPath('data.user.role.permissions.0.module', 'items')
            ->assertJsonPath('data.user.role.permissions.0.can_read', true);

        $this->assertDatabaseCount('personal_access_tokens', 1);
    }

    public function test_api_tokens_expire(): void
    {
        $role = Role::create(['name' => 'Manager', 'description' => 'Branch manager']);
        $user = User::create([
            'username' => 'manager',
            'email' => 'manager@erp.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $token = $user->createToken('test-browser')->plainTextToken;

        $this->withToken($token)->getJson('/api/v1/user')->assertOk();

        $this->travel((int) config('sanctum.expiration') + 1)->minutes();
        $this->app['auth']->forgetGuards();

        $this->withToken($token)->getJson('/api/v1/user')->assertUnauthorized();
    }

    public function test_invalid_credentials_return_validation_error(): void
    {
        $this->postJson('/api/v1/login', [
            'email' => 'missing@erp.com',
            'password' => 'wrong-password',
        ])->assertUnprocessable()
            ->assertJsonValidationErrors('login');
    }

    public function test_role_permissions_are_not_tied_to_the_permission_audit_branch(): void
    {
        $role = Role::create([
            'name' => 'Manager',
            'description' => 'Branch manager',
        ]);

        RolePermission::create([
            'role_id' => $role->id,
            'module' => 'items',
            'can_create' => false,
            'can_read' => true,
            'can_update' => false,
            'can_delete' => false,
            'BC' => 'HQ',
            'UID' => 'system',
        ]);

        $user = User::create([
            'username' => 'branch-manager',
            'email' => 'branch@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'BR02',
        ]);

        Sanctum::actingAs($user);

        $this->getJson('/api/v1/items')->assertOk();
        $this->postJson('/api/v1/items', [])->assertForbidden();
    }

    public function test_permission_changes_take_effect_immediately_despite_cache(): void
    {
        $role = Role::create(['name' => 'Clerk', 'description' => 'Clerk']);
        $clerk = User::create([
            'username' => 'clerk',
            'email' => 'clerk@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $adminRole = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        $admin = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $adminRole->id,
            'BC' => 'HQ',
        ]);

        // Prime the cache with "no permission".
        Sanctum::actingAs($clerk);
        $this->getJson('/api/v1/items')->assertForbidden();

        $grant = fn (bool $canRead) => [
            'permissions' => [[
                'module' => 'items',
                'can_read' => $canRead,
                'can_create' => false,
                'can_update' => false,
                'can_delete' => false,
            ]],
        ];

        Sanctum::actingAs($admin);
        $this->putJson("/api/v1/permissions/{$role->id}", $grant(true))->assertOk();

        Sanctum::actingAs($clerk);
        $this->getJson('/api/v1/items')->assertOk();

        Sanctum::actingAs($admin);
        $this->putJson("/api/v1/permissions/{$role->id}", $grant(false))->assertOk();

        Sanctum::actingAs($clerk);
        $this->getJson('/api/v1/items')->assertForbidden();
    }

    public function test_user_and_role_administration_requires_super_admin_role_name(): void
    {
        $managerRole = Role::create([
            'name' => 'Manager',
            'description' => 'Branch manager',
        ]);

        $manager = User::create([
            'username' => 'manager',
            'email' => 'manager@example.com',
            'password' => 'password',
            'role_id' => $managerRole->id,
            'BC' => 'HQ',
        ]);

        Sanctum::actingAs($manager);
        $this->getJson('/api/v1/users')->assertForbidden();
        $this->getJson('/api/v1/roles')->assertForbidden();

        $adminRole = Role::create([
            'name' => Role::SUPER_ADMIN,
            'description' => 'Administrator',
        ]);

        $admin = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $adminRole->id,
            'BC' => 'HQ',
        ]);

        Sanctum::actingAs($admin);
        $this->getJson('/api/v1/users')->assertOk();
        $this->getJson('/api/v1/roles')->assertOk();
    }
}
