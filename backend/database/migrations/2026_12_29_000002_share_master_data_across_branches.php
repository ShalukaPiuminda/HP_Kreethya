<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Items, customers, suppliers, guarantors and their masters (categories, brands, makes, colors,
 * areas, routes) are shared by every branch from now on; stock and documents stay per branch.
 *
 * Masters that two branches created under the same name are merged into the oldest row, and
 * every reference is moved to it. Item barcodes become unique across all branches.
 */
return new class extends Migration
{
    public function up(): void
    {
        $this->assertBarcodesUnique();

        DB::transaction(function () {
            $this->mergeCategories();
            $this->merge('m_brands', ['name'], [['items', 'brand_id']]);
            $this->merge('m__makes', ['name'], [['items', 'make_id']]);
            $this->merge('m_colors', ['name'], [['items', 'color_id']]);
            $this->merge('m_areas', ['name'], [['customers', 'area_id'], ['m_routes', 'area_id']]);
            $this->merge('m_routes', ['name', 'area_id'], [['customers', 'route_id']]);
        });

        Schema::table('items', function (Blueprint $table) {
            $table->dropUnique('idx_item_bc_barcode');
            $table->unique('barcode', 'idx_item_barcode');
        });
    }

    public function down(): void
    {
        // Merged masters cannot be split again; only the barcode index is restored.
        Schema::table('items', function (Blueprint $table) {
            $table->dropUnique('idx_item_barcode');
            $table->unique(['BC', 'barcode'], 'idx_item_bc_barcode');
        });
    }

    private function assertBarcodesUnique(): void
    {
        $duplicates = DB::table('items')
            ->whereNotNull('barcode')
            ->where('barcode', '!=', '')
            ->groupBy('barcode')
            ->havingRaw('COUNT(*) > 1')
            ->pluck('barcode');

        if ($duplicates->isEmpty()) {
            return;
        }

        $rows = DB::table('items')
            ->whereIn('barcode', $duplicates)
            ->orderBy('barcode')
            ->get(['barcode', 'item_code', 'BC'])
            ->map(fn ($row) => "{$row->barcode}: {$row->item_code} ({$row->BC})")
            ->implode('; ');

        throw new RuntimeException(
            'Items are now shared by all branches, so a barcode can belong to one item only. '
            ."Change these barcodes first, then migrate again: {$rows}"
        );
    }

    /**
     * Top-level categories merge by name, then each level below by name within its (merged) parent.
     */
    private function mergeCategories(): void
    {
        do {
            $merged = $this->merge('categories', ['name', 'parent_id'], [['items', 'category_id'], ['categories', 'parent_id']]);
        } while ($merged > 0);
    }

    /**
     * Keep the oldest row of each group of same-valued rows; point references at it and delete the rest.
     *
     * @param  array<int, string>  $columns
     * @param  array<int, array{0: string, 1: string}>  $references
     * @return int rows removed
     */
    private function merge(string $table, array $columns, array $references): int
    {
        if (! Schema::hasTable($table)) {
            return 0;
        }

        $removed = 0;
        $rows = DB::table($table)->orderBy('id')->get(array_merge(['id'], $columns));
        $groups = $rows->groupBy(fn ($row) => implode("\x1f", array_map(
            fn (string $column) => mb_strtolower(trim((string) $row->{$column})),
            $columns
        )));

        foreach ($groups as $group) {
            if ($group->count() < 2) {
                continue;
            }

            $keep = (int) $group->first()->id;
            $drop = $group->slice(1)->pluck('id')->map(fn ($id) => (int) $id)->all();

            foreach ($references as [$refTable, $refColumn]) {
                if (Schema::hasColumn($refTable, $refColumn)) {
                    DB::table($refTable)->whereIn($refColumn, $drop)->update([$refColumn => $keep]);
                }
            }

            $removed += DB::table($table)->whereIn('id', $drop)->delete();
        }

        return $removed;
    }
};
