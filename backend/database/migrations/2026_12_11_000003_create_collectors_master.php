<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Collectors master: the field staff sent out to bring seized HP goods back.
 * Seizing orders now reference a collector (the name is still stored on the order as a snapshot
 * so printed orders and history stay correct if the collector is later renamed or deleted).
 */
return new class extends Migration
{
    private const MODULE = 'collectors';

    public function up(): void
    {
        Schema::create('m_collectors', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('phone', 25)->nullable();
            $table->string('nic', 20)->nullable();
            $table->string('BC', 10);
            $table->string('UID', 50);
            $table->timestamp('created_at')->useCurrent();
            $table->index('BC', 'idx_collector_bc');
        });

        Schema::table('t_hp_seizures', function (Blueprint $table) {
            $table->foreignId('collector_id')->nullable()->after('reason')->constrained('m_collectors')->nullOnDelete();
        });

        // Existing installs never re-run the seeder, so give the Manager role the new module here.
        $managerId = DB::table('roles')->where('name', 'Manager')->value('id');
        if ($managerId && ! DB::table('role_permissions')->where('role_id', $managerId)->where('module', self::MODULE)->exists()) {
            DB::table('role_permissions')->insert([
                'role_id' => $managerId,
                'module' => self::MODULE,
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
        DB::table('role_permissions')->where('module', self::MODULE)->delete();

        Schema::table('t_hp_seizures', function (Blueprint $table) {
            $table->dropConstrainedForeignId('collector_id');
        });

        Schema::dropIfExists('m_collectors');
    }
};
