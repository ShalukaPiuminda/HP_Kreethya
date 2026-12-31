<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('collectors', function (Blueprint $table) {
            $table->timestamp('left_at')->nullable()->after('is_active');
            $table->unsignedBigInteger('replaced_by_collector_id')->nullable()->after('left_at');

            $table->foreign('replaced_by_collector_id')->references('id')->on('collectors')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('collectors', function (Blueprint $table) {
            $table->dropForeign(['replaced_by_collector_id']);
            $table->dropColumn(['left_at', 'replaced_by_collector_id']);
        });
    }
};
