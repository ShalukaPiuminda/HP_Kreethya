<?php

use App\Models\RolePermission;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /** Managers, and roles with full report access, may view all their branches together. */
    public function up(): void
    {
        $roleIds = DB::table('roles')->where('name', 'Manager')->pluck('id')
            ->merge(DB::table('role_permissions')
                ->where('module', 'reports')
                ->where('can_read', true)
                ->where('can_update', true)
                ->pluck('role_id'))
            ->unique();

        foreach ($roleIds as $roleId) {
            DB::table('role_permissions')->updateOrInsert(
                ['role_id' => $roleId, 'module' => 'branch-view-all'],
                [
                    'can_create' => false,
                    'can_read' => true,
                    'can_update' => false,
                    'can_delete' => false,
                    'BC' => 'HQ',
                    'UID' => 'system',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]
            );
            RolePermission::forgetCachedForRole((int) $roleId);
        }
    }

    public function down(): void
    {
        $roleIds = DB::table('role_permissions')->where('module', 'branch-view-all')->pluck('role_id');
        DB::table('role_permissions')->where('module', 'branch-view-all')->delete();
        foreach ($roleIds as $roleId) {
            RolePermission::forgetCachedForRole((int) $roleId);
        }
    }
};
