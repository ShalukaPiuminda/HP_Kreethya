<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Existing installs never re-run the seeder, so give the Manager role read
 * access to the Monthly Snapshot dashboard here (Super Admin has it implicitly).
 */
return new class extends Migration
{
    private const MODULE = 'monthly-snapshot';

    public function up(): void
    {
        $managerId = DB::table('roles')->where('name', 'Manager')->value('id');

        if (! $managerId) {
            return;
        }

        $exists = DB::table('role_permissions')
            ->where('role_id', $managerId)
            ->where('module', self::MODULE)
            ->exists();

        if ($exists) {
            return;
        }

        DB::table('role_permissions')->insert([
            'role_id' => $managerId,
            'module' => self::MODULE,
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

    public function down(): void
    {
        DB::table('role_permissions')->where('module', self::MODULE)->delete();
    }
};
