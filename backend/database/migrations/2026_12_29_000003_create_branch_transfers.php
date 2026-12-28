<?php

use App\Models\RolePermission;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Stock sent from one branch to another. Sending takes the stock out of the source store
 * (in transit); the receiving branch puts it into one of its stores, or rejects it back.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('branch_transfers', function (Blueprint $table) {
            $table->id();
            $table->string('transfer_no', 50)->unique();
            $table->date('transfer_date');
            $table->string('from_bc', 10);
            $table->string('to_bc', 10);
            $table->foreignId('from_store_id')->constrained('stores');
            $table->foreignId('to_store_id')->nullable()->constrained('stores');
            $table->string('status', 20)->default('in_transit'); // in_transit | received | cancelled | rejected
            $table->decimal('total_cost', 15, 2)->default(0);
            $table->text('note')->nullable();
            $table->string('sent_by', 50);
            $table->timestamp('sent_at')->nullable();
            $table->string('received_by', 50)->nullable();
            $table->timestamp('received_at')->nullable();
            $table->string('closed_reason', 500)->nullable();
            $table->timestamps();
            $table->index(['from_bc', 'status'], 'idx_branch_transfer_from');
            $table->index(['to_bc', 'status'], 'idx_branch_transfer_to');
        });

        Schema::create('branch_transfer_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('branch_transfer_id')->constrained()->cascadeOnDelete();
            $table->string('item_code', 50);
            $table->string('batch_no', 50)->nullable();
            $table->integer('qty');
            $table->decimal('unit_cost', 15, 2)->default(0);
            $table->decimal('sales_price', 15, 2)->default(0);
            $table->decimal('wholesale_price', 15, 2)->nullable();
            $table->json('serial_numbers')->nullable();
            $table->timestamps();
            $table->index('item_code', 'idx_branch_transfer_line_item');
        });

        // Roles that may run stock operations may also send and receive between branches.
        $roleIds = DB::table('role_permissions')
            ->where('module', 'items')
            ->where('can_update', true)
            ->pluck('role_id')
            ->unique();

        foreach ($roleIds as $roleId) {
            DB::table('role_permissions')->updateOrInsert(
                ['role_id' => $roleId, 'module' => 'branch-transfers'],
                [
                    'can_create' => true,
                    'can_read' => true,
                    'can_update' => true,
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
        $roleIds = DB::table('role_permissions')->where('module', 'branch-transfers')->pluck('role_id');
        DB::table('role_permissions')->where('module', 'branch-transfers')->delete();
        foreach ($roleIds as $roleId) {
            RolePermission::forgetCachedForRole((int) $roleId);
        }

        Schema::dropIfExists('branch_transfer_lines');
        Schema::dropIfExists('branch_transfers');
    }
};
