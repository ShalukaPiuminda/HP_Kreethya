<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Existing installs never re-run the seeder. Manager gets read + update
 * (review and approve/reject submissions) on the new hp-recovery module;
 * create is reserved for a dedicated "Recovery Officer" role the admin
 * creates via the existing Roles screen, since field salesmen submit
 * collections but shouldn't see the approval queue.
 */
return new class extends Migration
{
    public function up(): void
    {
        $managerId = DB::table('roles')->where('name', 'Manager')->value('id');

        if (! $managerId) {
            return;
        }

        $exists = DB::table('role_permissions')
            ->where('role_id', $managerId)
            ->where('module', 'hp-recovery')
            ->exists();

        if ($exists) {
            return;
        }

        DB::table('role_permissions')->insert([
            'role_id' => $managerId,
            'module' => 'hp-recovery',
            'can_create' => false,
            'can_read' => true,
            'can_update' => true,
            'can_delete' => false,
            'BC' => 'HQ',
            'UID' => 'system',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        DB::table('role_permissions')->where('module', 'hp-recovery')->delete();
    }
};
