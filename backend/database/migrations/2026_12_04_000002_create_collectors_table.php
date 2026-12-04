<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Field collectors (HP-Recovering app users) are a distinct concept from
 * m_salesmen (the Sales module's invoice salesperson master list) — this
 * table replaces the earlier, incorrect reuse of m_salesmen for recovery.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('collectors', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('phone', 20)->nullable();
            $table->string('BC', 20);
            $table->string('UID', 50)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('collectors');
    }
};
