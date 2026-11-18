<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // One row per print of an invoice/receipt. The first print is the
        // original; any later row means the document is a reprint.
        Schema::create('document_prints', function (Blueprint $table) {
            $table->id();
            $table->string('BC', 20);
            $table->string('document_type', 40);
            $table->string('document_key', 100);
            $table->string('printed_by', 100)->nullable();
            $table->timestamp('printed_at')->useCurrent();
            $table->index(['BC', 'document_type', 'document_key'], 'idx_document_prints_doc');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('document_prints');
    }
};
