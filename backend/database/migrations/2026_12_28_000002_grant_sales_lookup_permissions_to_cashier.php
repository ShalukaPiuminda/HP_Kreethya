<?php

use App\Models\RolePermission;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The sales invoice screen loads stores, salespeople and sales return reasons, so the Cashier
 * role needs read access to them (view only, no create/edit/delete).
 */
return new class extends Migration
{
    private const MODULES = ['stores', 'salesmen', 'sales-return-reasons'];

    public function up(): void
    {
        $cashierId = DB::table('roles')->where('name', 'Cashier')->value('id');
        if (! $cashierId) {
            return;
        }

        foreach (self::MODULES as $module) {
            $existing = DB::table('role_permissions')->where('role_id', $cashierId)->where('module', $module)->first();
            if ($existing) {
                if (! $existing->can_read) {
                    DB::table('role_permissions')->where('id', $existing->id)->update(['can_read' => true, 'updated_at' => now()]);
                }
                continue;
            }

            DB::table('role_permissions')->insert([
                'role_id' => $cashierId,
                'module' => $module,
                'can_create' => false,
                'can_read' => true,
                'can_update' => false,
                'can_delete' => false,
                'BC' => 'HQ',
                'UID' => 'system',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        RolePermission::forgetCachedForRole((int) $cashierId);
    }

    public function down(): void
    {
        $cashierId = DB::table('roles')->where('name', 'Cashier')->value('id');
        if ($cashierId) {
            DB::table('role_permissions')
                ->where('role_id', $cashierId)
                ->whereIn('module', self::MODULES)
                ->where('can_create', false)
                ->delete();
            RolePermission::forgetCachedForRole((int) $cashierId);
        }
    }
};
