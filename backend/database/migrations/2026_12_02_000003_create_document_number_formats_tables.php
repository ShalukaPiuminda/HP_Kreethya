<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * User-defined number formats for agreements and invoices.
 * No row, or active = false: the document keeps the standard {PREFIX}-{BC}-{Ymd}-{NNNN} number.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('document_number_formats', function (Blueprint $table) {
            $table->id();
            $table->string('document_key', 50)->unique();
            $table->string('pattern', 100);
            $table->unsignedTinyInteger('seq_padding')->default(4);
            $table->string('reset_period', 10)->default('yearly');
            $table->unsignedInteger('start_number')->default(1);
            $table->boolean('active')->default(true);
            $table->string('updated_by', 100)->nullable();
            $table->timestamps();
        });

        // One running counter per document, branch (when the pattern uses {BRANCH}) and reset period.
        Schema::create('document_number_sequences', function (Blueprint $table) {
            $table->id();
            $table->string('document_key', 50);
            $table->string('scope_key', 100);
            $table->unsignedBigInteger('last_number')->default(0);
            $table->timestamps();

            $table->unique(['document_key', 'scope_key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('document_number_sequences');
        Schema::dropIfExists('document_number_formats');
    }
};
