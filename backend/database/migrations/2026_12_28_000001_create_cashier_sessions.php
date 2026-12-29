<?php

use App\Models\RolePermission;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Cashier sessions: a cashier opens a session (accepting the handed-over float), every cash
 * ledger line they post is tagged to it, and they close it with a counted total that the next
 * cashier accepts. The business day can only be closed once every session is closed.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cashier_sessions', function (Blueprint $table) {
            $table->id();
            $table->string('session_no', 30)->unique();
            $table->string('BC', 20);
            $table->unsignedBigInteger('user_id');
            $table->date('business_date');
            $table->dateTime('opened_at');
            $table->decimal('opening_float_expected', 15, 2)->default(0);
            $table->decimal('opening_float_counted', 15, 2)->default(0);
            $table->decimal('opening_variance', 15, 2)->default(0);
            $table->unsignedBigInteger('handover_from_session_id')->nullable();
            $table->dateTime('closed_at')->nullable();
            $table->decimal('expected_cash', 15, 2)->nullable();
            $table->decimal('counted_cash', 15, 2)->nullable();
            $table->decimal('variance', 15, 2)->nullable();
            $table->string('status', 10)->default('open');
            $table->string('handover_status', 12)->nullable();
            $table->text('opening_notes')->nullable();
            $table->text('closing_notes')->nullable();
            $table->unsignedBigInteger('closed_by')->nullable();
            $table->index(['BC', 'status']);
            $table->index(['BC', 'business_date']);
            $table->index(['user_id', 'status']);
        });

        Schema::table('t_account_trans', function (Blueprint $table) {
            $table->unsignedBigInteger('cashier_session_id')->nullable()->index();
        });

        $this->grantPermissions();
    }

    public function down(): void
    {
        Schema::table('t_account_trans', function (Blueprint $table) {
            $table->dropIndex(['cashier_session_id']);
            $table->dropColumn('cashier_session_id');
        });
        Schema::dropIfExists('cashier_sessions');
        DB::table('role_permissions')->whereIn('module', ['cashier-sessions', 'business-day-close'])->delete();
    }

    private function grantPermissions(): void
    {
        $roles = DB::table('roles')->pluck('id', 'name');
        $grants = [];

        if ($cashier = $roles['Cashier'] ?? null) {
            $grants[] = [$cashier, 'cashier-sessions', ['can_create' => true, 'can_read' => true, 'can_update' => false]];
            $grants[] = [$cashier, 'business-day-close', ['can_create' => true, 'can_read' => true, 'can_update' => false]];
        }
        if ($manager = $roles['Manager'] ?? null) {
            $grants[] = [$manager, 'cashier-sessions', ['can_create' => false, 'can_read' => true, 'can_update' => true]];
            $grants[] = [$manager, 'business-day-close', ['can_create' => true, 'can_read' => true, 'can_update' => false]];
        }

        // Roles that could close the day through the reports module keep that ability.
        DB::table('role_permissions')->where('module', 'reports')->get()->each(function ($row) use (&$grants) {
            $grants[] = [$row->role_id, 'business-day-close', [
                'can_create' => (bool) $row->can_create,
                'can_read' => (bool) $row->can_read,
                'can_update' => false,
            ]];
        });

        foreach ($grants as [$roleId, $module, $flags]) {
            $exists = DB::table('role_permissions')->where('role_id', $roleId)->where('module', $module)->exists();
            if ($exists) {
                continue;
            }
            DB::table('role_permissions')->insert($flags + [
                'role_id' => $roleId,
                'module' => $module,
                'can_delete' => false,
                'BC' => 'HQ',
                'UID' => 'system',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            RolePermission::forgetCachedForRole((int) $roleId);
        }
    }
};
