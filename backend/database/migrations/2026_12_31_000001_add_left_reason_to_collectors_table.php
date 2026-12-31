<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('collectors', function (Blueprint $table) {
            $table->string('left_reason', 255)->nullable()->after('left_at');
        });
    }

    public function down(): void
    {
        Schema::table('collectors', function (Blueprint $table) {
            $table->dropColumn('left_reason');
        });
    }
};
