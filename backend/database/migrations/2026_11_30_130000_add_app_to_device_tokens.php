<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('device_tokens', fn (Blueprint $table) => $table->string('app', 20)->default('admin'));
        Schema::table('app_notifications', fn (Blueprint $table) => $table->text('body')->change());
    }

    public function down(): void
    {
        Schema::table('app_notifications', fn (Blueprint $table) => $table->string('body', 255)->change());
        Schema::table('device_tokens', fn (Blueprint $table) => $table->dropColumn('app'));
    }
};
