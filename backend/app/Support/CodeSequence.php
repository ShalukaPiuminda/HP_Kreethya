<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * Generated master-record codes ({prefix}0001, {prefix}0002, ...) from a locked counter row.
 *
 * The counter is seeded once from the codes already in the table, so later calls cost one locked
 * row read instead of scanning every code, and concurrent creates never receive the same number.
 */
final class CodeSequence
{
    /** @param  class-string<\Illuminate\Database\Eloquent\Model>  $modelClass */
    public static function next(string $modelClass, string $field, string $prefix, int $width = 4): string
    {
        $key = (new $modelClass)->getTable().'.'.$field.':'.$prefix;

        return DB::transaction(function () use ($modelClass, $field, $prefix, $width, $key) {
            $counter = fn () => DB::table('code_sequences')->where('key', $key)->lockForUpdate()->first();

            $row = $counter();
            if (! $row) {
                $maximum = $modelClass::query()
                    ->where($field, 'like', $prefix.'%')
                    ->pluck($field)
                    ->map(fn (string $code) => (int) substr($code, strlen($prefix)))
                    ->max() ?? 0;
                DB::table('code_sequences')->insertOrIgnore([
                    'key' => $key, 'last_no' => $maximum, 'created_at' => now(), 'updated_at' => now(),
                ]);
                $row = $counter();
            }

            // Skip numbers taken outside the counter (imports, manual codes) instead of failing on the unique key.
            $next = (int) $row->last_no;
            do {
                $code = $prefix.str_pad((string) ++$next, $width, '0', STR_PAD_LEFT);
            } while ($modelClass::query()->where($field, $code)->exists());

            DB::table('code_sequences')->where('key', $key)->update(['last_no' => $next, 'updated_at' => now()]);

            return $code;
        });
    }
}
