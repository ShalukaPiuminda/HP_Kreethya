<?php

namespace Tests\Feature;

use App\Models\BranchDel;
use App\Models\CashierSession;
use App\Models\Role;
use App\Models\Store;
use App\Models\User;
use App\Models\UserBranch;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BranchAccessTest extends TestCase
{
    use RefreshDatabase;

    private Role $admin;

    private Role $staff;

    protected function setUp(): void
    {
        parent::setUp();

        $this->admin = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'All access']);
        $this->staff = Role::create(['name' => 'Cashier', 'description' => 'Branch staff']);
        BranchDel::create(['bccode' => 'HQ', 'name' => 'Head Office']);
        BranchDel::create(['bccode' => 'BR2', 'name' => 'Kandy']);
        BranchDel::create(['bccode' => 'OLD', 'name' => 'Closed branch', 'is_active' => false]);
    }

    private function user(string $bc = 'HQ', array $branches = ['HQ'], string $name = 'admin', ?Role $role = null): User
    {
        $user = User::create([
            'username' => $name,
            'email' => "{$name}@erp.com",
            'password' => 'password',
            'role_id' => ($role ?? $this->admin)->id,
            'BC' => $bc,
        ]);
        foreach ($branches as $branch) {
            UserBranch::create(['user_id' => $user->id, 'BC' => $branch]);
        }

        return $user;
    }

    public function test_login_returns_the_branches_the_user_may_switch_to(): void
    {
        $this->user('HQ', ['HQ', 'BR2', 'OLD']);

        $this->postJson('/api/v1/login', ['login' => 'admin', 'password' => 'password', 'device_name' => 't'])
            ->assertOk()
            ->assertJsonPath('data.user.BC', 'HQ')
            ->assertJsonCount(2, 'data.user.branches')
            ->assertJsonPath('data.user.branches.0.bccode', 'BR2')
            ->assertJsonPath('data.user.branches.1.bccode', 'HQ');
    }

    public function test_login_moves_a_user_out_of_an_inactive_branch(): void
    {
        $user = $this->user('OLD', ['OLD', 'BR2']);

        $this->postJson('/api/v1/login', ['login' => 'admin', 'password' => 'password', 'device_name' => 't'])
            ->assertOk()
            ->assertJsonPath('data.user.BC', 'BR2');

        $this->assertSame('BR2', $user->fresh()->BC);
    }

    public function test_login_is_refused_without_an_active_branch(): void
    {
        $this->user('OLD', ['OLD'], 'admin', $this->staff);

        $this->postJson('/api/v1/login', ['login' => 'admin', 'password' => 'password', 'device_name' => 't'])
            ->assertForbidden();
    }

    public function test_user_can_switch_to_an_assigned_branch_only(): void
    {
        $user = $this->user('HQ', ['HQ', 'BR2', 'OLD']);
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/switch-branch', ['bc' => 'BR2'])
            ->assertOk()
            ->assertJsonPath('data.BC', 'BR2');
        $this->assertSame('BR2', $user->fresh()->BC);

        $this->postJson('/api/v1/switch-branch', ['bc' => 'OLD'])->assertUnprocessable();
        $this->postJson('/api/v1/switch-branch', ['bc' => 'NOPE'])->assertUnprocessable();
        $this->assertSame('BR2', $user->fresh()->BC);
    }

    public function test_switch_is_refused_while_a_cashier_session_is_open(): void
    {
        $user = $this->user('HQ', ['HQ', 'BR2']);
        CashierSession::create([
            'session_no' => 'CS-1', 'BC' => 'HQ', 'user_id' => $user->id, 'business_date' => now()->toDateString(),
            'opened_at' => now(), 'opening_float_expected' => 0, 'opening_float_counted' => 0, 'opening_variance' => 0,
            'status' => CashierSession::OPEN,
        ]);
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/switch-branch', ['bc' => 'BR2'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('bc');
        $this->assertSame('HQ', $user->fresh()->BC);
    }

    public function test_admin_assigns_branches_and_users_list_by_access(): void
    {
        $admin = $this->user('HQ', ['HQ', 'BR2']);
        Sanctum::actingAs($admin);

        $created = $this->postJson('/api/v1/users', [
            'username' => 'kandy',
            'email' => 'kandy@erp.com',
            'password' => 'password123',
            'role_id' => $this->staff->id,
            'branches' => ['BR2'],
        ])->assertCreated()
            ->assertJsonPath('data.BC', 'BR2')
            ->assertJsonPath('data.branches', ['BR2']);

        // Listed in BR2 (where they have access), not in HQ.
        $this->getJson('/api/v1/users')->assertOk()->assertJsonMissing(['username' => 'kandy']);
        $admin->forceFill(['BC' => 'BR2'])->save();
        $this->getJson('/api/v1/users')->assertOk()->assertJsonFragment(['username' => 'kandy']);

        $id = $created->json('data.id');
        $this->putJson("/api/v1/users/{$id}", ['branches' => ['HQ', 'BR2']])
            ->assertOk()
            ->assertJsonPath('data.branches', ['BR2', 'HQ']);

        // Dropping the active branch moves the user to one they keep.
        $this->putJson("/api/v1/users/{$id}", ['branches' => ['HQ']])
            ->assertOk()
            ->assertJsonPath('data.BC', 'HQ');

        $this->postJson('/api/v1/users', [
            'username' => 'ghost', 'email' => 'ghost@erp.com', 'password' => 'password123',
            'role_id' => $this->admin->id, 'branches' => ['NOPE'],
        ])->assertUnprocessable();
    }

    public function test_new_branch_gets_a_store_and_its_creator_gets_access(): void
    {
        $admin = $this->user('HQ', ['HQ']);
        Sanctum::actingAs($admin);

        $this->postJson('/api/v1/branches', ['bccode' => 'BR3', 'name' => 'Galle'])->assertCreated();

        $this->assertTrue($admin->fresh()->canAccessBranch('BR3'));
        $this->assertTrue(Store::where('BC', 'BR3')->where('name', 'Main Store')->exists());
        $this->postJson('/api/v1/switch-branch', ['bc' => 'BR3'])->assertOk();
    }

    public function test_store_is_created_in_the_chosen_branch_and_listed_by_branch(): void
    {
        $user = $this->user('HQ', ['HQ', 'BR2']);
        Sanctum::actingAs($user);

        $this->postJson('/api/v1/stores', ['name' => 'Kandy Yard', 'BC' => 'BR2'])
            ->assertCreated()
            ->assertJsonPath('data.BC', 'BR2')
            ->assertJsonPath('data.branch_name', 'Kandy');
        $this->postJson('/api/v1/stores', ['name' => 'Front'])
            ->assertCreated()
            ->assertJsonPath('data.BC', 'HQ');
        // The same name may be used in another branch, but not twice in one.
        $this->postJson('/api/v1/stores', ['name' => 'Front', 'BC' => 'BR2'])->assertCreated();
        $this->postJson('/api/v1/stores', ['name' => 'Kandy Yard', 'BC' => 'BR2'])->assertUnprocessable();
        // A branch that is inactive cannot get new stores.
        $this->postJson('/api/v1/stores', ['name' => 'Old', 'BC' => 'OLD'])->assertUnprocessable();

        // Pickers elsewhere still see only the current branch.
        $this->getJson('/api/v1/stores')->assertOk()->assertJsonCount(1, 'data');
        $this->getJson('/api/v1/stores?branch=BR2')->assertOk()->assertJsonCount(2, 'data');
        $this->getJson('/api/v1/stores?branch=all')->assertOk()->assertJsonCount(3, 'data');

        $kandy = Store::query()->where('name', 'Kandy Yard')->firstOrFail();
        $this->putJson("/api/v1/stores/{$kandy->id}", ['name' => 'Kandy Main'])->assertOk();
        $this->putJson("/api/v1/stores/{$kandy->id}", ['name' => 'Kandy Main', 'BC' => 'HQ'])->assertUnprocessable();
        $this->assertSame('BR2', $kandy->fresh()->BC);
    }

    public function test_store_cannot_be_created_in_a_branch_the_user_does_not_have(): void
    {
        $this->admin->update(['name' => 'Manager']);
        $user = $this->user('HQ', ['HQ']);
        \App\Models\RolePermission::create(['role_id' => $this->admin->id, 'module' => 'stores', 'can_create' => true, 'can_read' => true, 'can_update' => true, 'can_delete' => true, 'BC' => 'HQ', 'UID' => 'admin']);
        Sanctum::actingAs($user->fresh());

        $this->postJson('/api/v1/stores', ['name' => 'Sneaky', 'BC' => 'BR2'])->assertUnprocessable();
        $this->getJson('/api/v1/stores?branch=BR2')->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_super_admin_can_switch_to_any_active_branch(): void
    {
        // Branches made before branch access existed have no assignments; a super admin still reaches them.
        $user = $this->user('HQ', ['HQ']);
        Sanctum::actingAs($user);

        $this->getJson('/api/v1/user')->assertOk()->assertJsonCount(2, 'data.branches');
        $this->postJson('/api/v1/switch-branch', ['bc' => 'BR2'])->assertOk()->assertJsonPath('data.BC', 'BR2');
        $this->postJson('/api/v1/switch-branch', ['bc' => 'OLD'])->assertUnprocessable();
    }
}
