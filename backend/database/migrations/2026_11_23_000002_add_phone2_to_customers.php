<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /** Optional second contact number (landline or another mobile). */
    public function up(): void
    {
        if (! Schema::hasColumn('customers', 'phone2')) {
            Schema::table('customers', function (Blueprint $table) {
                $table->string('phone2', 15)->nullable()->after('phone');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('customers', 'phone2')) {
            Schema::table('customers', function (Blueprint $table) {
                $table->dropColumn('phone2');
            });
        }
    }
};
