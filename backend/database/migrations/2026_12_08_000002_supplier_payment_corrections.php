<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Supplier payment corrections: payments can be edited (same number, effects re-posted)
 * or cancelled (effects reversed, record kept). Every change is stored as a revision so
 * the supplier statement can show the full history. The Manager role gets edit rights.
 */
return new class extends Migration
{
    private const MODULE = 'supplier-payment-corrections';

    public function up(): void
    {
        Schema::table('t_supplier_payments', function (Blueprint $table) {
            $table->string('status', 20)->default('posted')->index();
            $table->unsignedInteger('edit_count')->default(0);
            $table->text('last_edit_reason')->nullable();
            $table->string('last_edited_by', 50)->nullable();
            $table->dateTime('last_edited_at')->nullable();
            $table->text('cancel_reason')->nullable();
            $table->string('cancelled_by', 50)->nullable();
            $table->dateTime('cancelled_at')->nullable();
        });

        Schema::create('t_supplier_payment_revisions', function (Blueprint $table) {
            $table->id();
            $table->string('payment_no', 50)->index();
            $table->unsignedInteger('revision_no')->default(0);
            $table->string('action', 20);
            $table->text('reason')->nullable();
            $table->json('snapshot')->nullable();
            $table->string('BC', 10)->index();
            $table->string('UID', 50)->nullable();
            $table->timestamp('created_at')->nullable();
        });

        $managerId = DB::table('roles')->where('name', 'Manager')->value('id');
        if ($managerId && ! DB::table('role_permissions')
            ->where('role_id', $managerId)
            ->where('module', self::MODULE)
            ->exists()) {
            DB::table('role_permissions')->insert([
                'role_id' => $managerId,
                'module' => self::MODULE,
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
    }

    public function down(): void
    {
        DB::table('role_permissions')->where('module', self::MODULE)->delete();
        Schema::dropIfExists('t_supplier_payment_revisions');
        Schema::table('t_supplier_payments', function (Blueprint $table) {
            $table->dropIndex(['status']);
            $table->dropColumn([
                'status', 'edit_count', 'last_edit_reason', 'last_edited_by', 'last_edited_at',
                'cancel_reason', 'cancelled_by', 'cancelled_at',
            ]);
        });
    }
};
