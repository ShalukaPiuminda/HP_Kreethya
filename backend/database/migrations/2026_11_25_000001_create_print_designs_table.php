<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Developer-made print layouts (Print Designer). One row per printed document.
 * No row, or active = false: the document prints with its standard layout.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('print_designs', function (Blueprint $table) {
            $table->id();
            $table->string('document_key', 50)->unique();
            $table->json('template');
            $table->boolean('active')->default(false);
            $table->string('updated_by', 100)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('print_designs');
    }
};
