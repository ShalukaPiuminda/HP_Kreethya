<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Seeds a dedicated "Collector" role so the new Collectors admin page has a
 * ready-made role to assign — field collectors only ever need hp-recovery
 * access (submit visits/payments, edit customer details in the field), never
 * the admin approval queue's write actions or any other module.
 */
return new class extends Migration
{
    public function up(): void
    {
        $roleId = DB::table('roles')->where('name', 'Collector')->value('id');

        if (! $roleId) {
            $roleId = DB::table('roles')->insertGetId([
                'name' => 'Collector',
                'description' => 'Field collector — HP-Recovering mobile app access only.',
            ]);
        }

        $exists = DB::table('role_permissions')
            ->where('role_id', $roleId)
            ->where('module', 'hp-recovery')
            ->exists();

        if ($exists) {
            return;
        }

        DB::table('role_permissions')->insert([
            'role_id' => $roleId,
            'module' => 'hp-recovery',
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
        $roleId = DB::table('roles')->where('name', 'Collector')->value('id');
        if ($roleId) {
            DB::table('role_permissions')->where('role_id', $roleId)->where('module', 'hp-recovery')->delete();
        }
    }
};
