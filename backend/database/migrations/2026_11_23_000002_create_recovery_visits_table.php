<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('recovery_visits', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->foreignId('customer_id')->constrained('customers')->restrictOnDelete();
            $table->foreignId('hp_agreement_id')->nullable()->constrained('t_hire_purchase_sums')->nullOnDelete();
            $table->decimal('customer_latitude', 10, 7)->nullable();
            $table->decimal('customer_longitude', 10, 7)->nullable();
            $table->decimal('actual_latitude', 10, 7)->nullable();
            $table->decimal('actual_longitude', 10, 7)->nullable();
            $table->decimal('gps_accuracy', 8, 2)->nullable();
            $table->decimal('distance_from_customer', 10, 2)->nullable();
            $table->timestamp('arrived_at')->nullable();
            $table->string('visit_status', 20); // arrived | location_mismatch | location_unavailable | completed | failed
            $table->string('notes', 500)->nullable();
            $table->string('BC', 10);
            $table->string('UID', 50);
            $table->timestamps();
            $table->index(['user_id', 'created_at'], 'idx_recovery_visits_user');
            $table->index(['customer_id', 'created_at'], 'idx_recovery_visits_customer');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('recovery_visits');
    }
};
