<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Branches a user may work in. users.BC stays the user's *active* branch (every query
 * scopes by it); switching branch moves users.BC to another branch from this list.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('user_branches', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('BC', 10);
            $table->timestamps();
            $table->unique(['user_id', 'BC'], 'idx_user_branch_unique');
            $table->index('BC', 'idx_user_branch_bc');
        });

        $now = now();
        DB::table('users')->select(['id', 'BC'])->orderBy('id')->chunk(500, function ($users) use ($now) {
            DB::table('user_branches')->insert($users->map(fn ($user) => [
                'user_id' => $user->id,
                'BC' => $user->BC,
                'created_at' => $now,
                'updated_at' => $now,
            ])->all());
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('user_branches');
    }
};
