<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Existing installs never re-run the seeder, so give the Manager role the new
 * HP seizure and HP reschedule modules here (Super Admin has them implicitly).
 */
return new class extends Migration
{
    private const MODULES = ['hp-seizure', 'hp-reschedule'];

    public function up(): void
    {
        $managerId = DB::table('roles')->where('name', 'Manager')->value('id');

        if (! $managerId) {
            return;
        }

        foreach (self::MODULES as $module) {
            $exists = DB::table('role_permissions')
                ->where('role_id', $managerId)
                ->where('module', $module)
                ->exists();

            if ($exists) {
                continue;
            }

            DB::table('role_permissions')->insert([
                'role_id' => $managerId,
                'module' => $module,
                'can_create' => true,
                'can_read' => true,
                'can_update' => true,
                'can_delete' => false,
                'BC' => 'HQ',
                'UID' => 'system',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        DB::table('role_permissions')->whereIn('module', self::MODULES)->delete();
    }
};
