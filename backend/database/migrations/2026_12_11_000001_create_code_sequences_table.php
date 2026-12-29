<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Running counter for generated master codes (CUST0001, SUP0001, ...). Key: "{table}.{column}:{prefix}".
        // Rows are locked while a code is issued; see App\Support\CodeSequence.
        Schema::create('code_sequences', function (Blueprint $table) {
            $table->id();
            $table->string('key', 120)->unique();
            $table->unsignedInteger('last_no')->default(0);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('code_sequences');
    }
};
