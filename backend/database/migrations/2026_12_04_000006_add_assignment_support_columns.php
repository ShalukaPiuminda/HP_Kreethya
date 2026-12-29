<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('collectors', function (Blueprint $table) {
            $table->boolean('is_active')->default(true)->after('phone');
        });

        Schema::table('recovery_visits', function (Blueprint $table) {
            $table->foreignId('assignment_id')->nullable()->after('user_id')
                ->constrained('collector_assignments')->nullOnDelete();
        });

        Schema::table('recovery_payment_submissions', function (Blueprint $table) {
            $table->foreignId('assignment_id')->nullable()->after('user_id')
                ->constrained('collector_assignments')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('recovery_payment_submissions', function (Blueprint $table) {
            $table->dropConstrainedForeignId('assignment_id');
        });

        Schema::table('recovery_visits', function (Blueprint $table) {
            $table->dropConstrainedForeignId('assignment_id');
        });

        Schema::table('collectors', function (Blueprint $table) {
            $table->dropColumn('is_active');
        });
    }
};
