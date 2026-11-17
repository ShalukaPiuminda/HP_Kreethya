<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * System-wide user activity / audit trail. Rows are buffered in memory
     * during a request and bulk-inserted after the response is sent
     * (see App\Services\ActivityLogger), so writes never slow down users.
     */
    public function up(): void
    {
        Schema::create('activity_logs', function (Blueprint $table) {
            $table->id();
            $table->string('event', 20);            // created | updated | deleted | cancelled | custom
            $table->string('module', 50);
            $table->string('subject_type', 64)->nullable();
            $table->string('subject_id', 64)->nullable();
            $table->string('subject_label', 120)->nullable();
            $table->json('changes')->nullable();     // {old:{}, new:{}} or free-form meta
            $table->unsignedBigInteger('user_id')->nullable();
            $table->string('username', 100)->nullable();
            $table->string('BC', 10)->nullable();
            $table->string('ip', 45)->nullable();
            $table->string('route', 120)->nullable();
            $table->timestamp('created_at')->useCurrent();
            $table->index('created_at', 'idx_activity_logs_created');
            $table->index(['BC', 'created_at'], 'idx_activity_logs_branch');
            $table->index(['subject_type', 'subject_id'], 'idx_activity_logs_subject');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('activity_logs');
    }
};
