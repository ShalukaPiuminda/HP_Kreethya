<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * users.salesman_id and m_routes.salesman_id were added purely to let the
 * HP-Recovering app resolve "which collector am I" — nothing in the Sales
 * module touches either column. Repoint both to the new collectors table
 * and drop the m_salesmen-based columns entirely.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('users', 'salesman_id')) {
            Schema::table('users', function (Blueprint $table) {
                $table->dropConstrainedForeignId('salesman_id');
            });
        }
        if (! Schema::hasColumn('users', 'collector_id')) {
            Schema::table('users', function (Blueprint $table) {
                $table->foreignId('collector_id')->nullable()->unique()->after('role_id')->constrained('collectors')->nullOnDelete();
            });
        }

        if (Schema::hasColumn('m_routes', 'salesman_id')) {
            Schema::table('m_routes', function (Blueprint $table) {
                $table->dropConstrainedForeignId('salesman_id');
            });
        }
        if (! Schema::hasColumn('m_routes', 'collector_id')) {
            Schema::table('m_routes', function (Blueprint $table) {
                $table->foreignId('collector_id')->nullable()->after('area_id')->constrained('collectors')->nullOnDelete();
            });
        }

        if (Schema::hasTable('salesman_targets') && ! Schema::hasTable('collector_targets')) {
            Schema::rename('salesman_targets', 'collector_targets');
        }
        if (Schema::hasColumn('collector_targets', 'salesman_id')) {
            Schema::table('collector_targets', function (Blueprint $table) {
                // MySQL keeps the key's name from before the table was renamed; SQLite (tests) only drops by column.
                $table->dropForeign(DB::getDriverName() === 'sqlite' ? ['salesman_id'] : 'salesman_targets_salesman_id_foreign');
                $table->dropUnique('idx_salesman_targets_period');
            });
            Schema::table('collector_targets', function (Blueprint $table) {
                $table->renameColumn('salesman_id', 'collector_id');
            });
            Schema::table('collector_targets', function (Blueprint $table) {
                $table->foreign('collector_id')->references('id')->on('collectors')->cascadeOnDelete();
                $table->unique(['BC', 'collector_id', 'target_year', 'target_month'], 'idx_collector_targets_period');
            });
        }
    }

    public function down(): void
    {
        Schema::table('collector_targets', function (Blueprint $table) {
            $table->dropForeign(['collector_id']);
            $table->dropUnique('idx_collector_targets_period');
        });
        Schema::table('collector_targets', function (Blueprint $table) {
            $table->renameColumn('collector_id', 'salesman_id');
        });
        Schema::table('collector_targets', function (Blueprint $table) {
            $table->foreign('salesman_id')->references('id')->on('m_salesmen')->cascadeOnDelete();
            $table->unique(['BC', 'salesman_id', 'target_year', 'target_month'], 'idx_salesman_targets_period');
        });
        Schema::rename('collector_targets', 'salesman_targets');

        Schema::table('m_routes', function (Blueprint $table) {
            $table->dropConstrainedForeignId('collector_id');
        });
        Schema::table('m_routes', function (Blueprint $table) {
            $table->foreignId('salesman_id')->nullable()->after('area_id')->constrained('m_salesmen')->nullOnDelete();
        });

        Schema::table('users', function (Blueprint $table) {
            $table->dropConstrainedForeignId('collector_id');
        });
        Schema::table('users', function (Blueprint $table) {
            $table->foreignId('salesman_id')->nullable()->after('role_id')->constrained('m_salesmen')->nullOnDelete();
        });
    }
};
