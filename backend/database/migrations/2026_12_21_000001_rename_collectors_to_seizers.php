<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * "Collectors" (field staff who bring seized HP goods back) are now called "seizers".
 * Renames the master table, its references on seizing orders and the permission module; data is kept.
 */
return new class extends Migration
{
    public function up(): void
    {
        $this->rename('collector', 'seizer');
    }

    public function down(): void
    {
        $this->rename('seizer', 'collector');
    }

    private function rename(string $from, string $to): void
    {
        Schema::table('t_hp_seizures', function (Blueprint $table) use ($from) {
            $table->dropForeign(["{$from}_id"]);
        });

        Schema::rename("m_{$from}s", "m_{$to}s");

        Schema::table("m_{$to}s", function (Blueprint $table) use ($from, $to) {
            $table->renameIndex("idx_{$from}_bc", "idx_{$to}_bc");
        });

        Schema::table('t_hp_seizures', function (Blueprint $table) use ($from, $to) {
            $table->renameColumn("{$from}_id", "{$to}_id");
            $table->renameColumn("{$from}_name", "{$to}_name");
        });

        // MySQL keeps the index it created for the dropped foreign key; SQLite never creates one.
        $oldIndex = "t_hp_seizures_{$from}_id_foreign";
        if (Schema::hasIndex('t_hp_seizures', $oldIndex)) {
            Schema::table('t_hp_seizures', function (Blueprint $table) use ($oldIndex, $to) {
                $table->renameIndex($oldIndex, "t_hp_seizures_{$to}_id_foreign");
            });
        }

        Schema::table('t_hp_seizures', function (Blueprint $table) use ($to) {
            $table->foreign("{$to}_id")->references('id')->on("m_{$to}s")->nullOnDelete();
        });

        DB::table('role_permissions')->where('module', "{$from}s")->update(['module' => "{$to}s"]);
    }
};
