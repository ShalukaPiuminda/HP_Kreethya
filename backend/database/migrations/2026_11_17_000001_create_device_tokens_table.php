<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('device_tokens', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('expo_push_token', 100)->unique();
            $table->string('platform', 10);
            $table->timestamps();

            $table->index('user_id', 'idx_device_tokens_user');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('device_tokens');
    }
};
