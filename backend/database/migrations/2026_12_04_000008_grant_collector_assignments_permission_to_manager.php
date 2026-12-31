<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Manager gets full access to the new collector-assignments module — they're
 * the ones expected to schedule and replace collectors day to day.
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
            ->where('module', 'collector-assignments')
            ->exists();

        if ($exists) {
            return;
        }

        DB::table('role_permissions')->insert([
            'role_id' => $managerId,
            'module' => 'collector-assignments',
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

    public function down(): void
    {
        DB::table('role_permissions')->where('module', 'collector-assignments')->delete();
    }
};
