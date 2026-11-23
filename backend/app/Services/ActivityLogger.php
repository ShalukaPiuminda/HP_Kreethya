<?php

namespace App\Services;

use DateTimeInterface;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Request-scoped buffer for the activity / audit log.
 *
 * Performance contract:
 *  - During the request we only build a small array and append it in memory.
 *  - flush() runs from the app "terminating" hook, i.e. after PHP-FPM has
 *    already sent the response (fastcgi_finish_request), and writes every
 *    buffered row with a single multi-row INSERT.
 *  - Any failure is swallowed and logged; it can never break the user's save.
 */
class ActivityLogger
{
    public const CANCEL_STATUSES = ['cancelled', 'canceled', 'void', 'voided'];

    /** Columns never worth storing (noise or secrets). */
    private const IGNORED = ['created_at', 'updated_at', 'password', 'remember_token', 'api_token', 'token'];

    /** Tried in order to find a human readable label for a record. */
    private const LABEL_COLUMNS = [
        'invoice_no', 'agreement_no', 'payment_no', 'return_no', 'po_no', 'grn_no', 'claim_no',
        'revision_no', 'adjustment_no', 'voucher_no', 'cheque_no', 'serial_no', 'Code', 'code',
        'item_code', 'username', 'name',
    ];

    private const MAX_VALUE_LENGTH = 300;
    private const MAX_JSON_BYTES = 8000;
    private const FLUSH_THRESHOLD = 500;

    private array $buffer = [];
    private bool $enabled = true;

    public function enabled(): bool
    {
        return $this->enabled;
    }

    /** Run a callback with logging switched off (seeders, demo data, restores). */
    public function withoutLogging(callable $callback): mixed
    {
        $previous = $this->enabled;
        $this->enabled = false;
        try {
            return $callback();
        } finally {
            $this->enabled = $previous;
        }
    }

    /** Build (but do not store) an entry for a model event. */
    public function makeModelEntry(string $event, Model $model, array $old, array $new): ?array
    {
        $except = array_merge(self::IGNORED, $model->getHidden(), method_exists($model, 'activityExceptColumns') ? $model->activityExceptColumns() : []);
        $old = $this->clean(array_diff_key($old, array_flip($except)));
        $new = $this->clean(array_diff_key($new, array_flip($except)));

        if ($event === 'updated' && $new === []) {
            return null; // only ignored columns (e.g. updated_at) changed
        }

        return $this->entry(
            $event,
            null,
            class_basename($model),
            (string) $model->getKey(),
            $this->labelFor($model),
            ['old' => (object) $old, 'new' => (object) $new],
        );
    }

    /**
     * Manual business event that no model event covers (print, approve, export…).
     * Pass ['old' => [...], 'new' => [...]] to get a Before / After diff in the viewer.
     * Call it only after the transaction commits: entries are buffered immediately.
     */
    public function log(string $event, string $module, ?string $label = null, array $meta = [], ?string $subjectType = null, ?string $subjectId = null): void
    {
        if (! $this->enabled) {
            return;
        }
        try {
            $changes = array_key_exists('old', $meta) || array_key_exists('new', $meta)
                ? [
                    'old' => (object) $this->clean((array) ($meta['old'] ?? [])),
                    'new' => (object) $this->clean((array) ($meta['new'] ?? [])),
                ]
                : $this->clean($meta);
            $this->push($this->entry($event, $module, $subjectType, $subjectId, $label, $changes));
        } catch (\Throwable $e) {
            Log::warning('Activity log entry skipped: '.$e->getMessage());
        }
    }

    public function push(array $entry): void
    {
        $this->buffer[] = $entry;
        if (count($this->buffer) >= self::FLUSH_THRESHOLD) {
            $this->flush(); // keeps memory flat for very large console jobs
        }
    }

    public function flush(): void
    {
        if ($this->buffer === []) {
            return;
        }
        $rows = $this->buffer;
        $this->buffer = [];

        try {
            foreach (array_chunk($rows, 200) as $chunk) {
                DB::table('activity_logs')->insert($chunk);
            }
        } catch (\Throwable $e) {
            Log::warning('Activity log flush failed ('.count($rows).' rows): '.$e->getMessage());
        }
    }

    /** @internal for tests */
    public function pending(): array
    {
        return $this->buffer;
    }

    private function entry(string $event, ?string $module, ?string $subjectType, ?string $subjectId, ?string $label, array $changes): array
    {
        $console = app()->runningInConsole() && ! app()->runningUnitTests();
        $request = $console ? null : request();
        $user = $request?->user();
        $old = (array) ($changes['old'] ?? []);
        $new = (array) ($changes['new'] ?? []);
        $module ??= $request?->attributes->get('activity_module')
            ?? strtolower(preg_replace('/(?<!^)[A-Z]/', '-$0', (string) $subjectType));

        $json = json_encode($changes, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR);
        if ($json === false || strlen($json) > self::MAX_JSON_BYTES) {
            $json = json_encode([
                'truncated' => true,
                'fields' => array_values(array_unique(array_merge(
                    array_keys($old),
                    array_keys($new),
                ))),
            ]);
        }

        return [
            'event' => substr($event, 0, 20),
            'module' => substr((string) $module, 0, 50),
            'subject_type' => $subjectType ? substr($subjectType, 0, 64) : null,
            'subject_id' => $subjectId !== null && $subjectId !== '' ? substr($subjectId, 0, 64) : null,
            'subject_label' => $label !== null ? mb_substr($label, 0, 120) : null,
            'changes' => $json,
            'user_id' => $user?->getKey(),
            'username' => $user ? mb_substr((string) $user->username, 0, 100) : ($console ? 'system' : null),
            'BC' => substr((string) ($user?->BC ?? $new['BC'] ?? $old['BC'] ?? ''), 0, 10) ?: null,
            'ip' => $request?->ip(),
            'route' => $request ? mb_substr($request->method().' '.$request->path(), 0, 120) : 'console',
            'created_at' => now(),
        ];
    }

    private function labelFor(Model $model): ?string
    {
        $column = method_exists($model, 'activityLabelColumn') ? $model->activityLabelColumn() : null;
        if ($column) {
            return $model->getAttribute($column) !== null ? (string) $model->getAttribute($column) : null;
        }
        $attributes = $model->getAttributes();
        foreach (self::LABEL_COLUMNS as $candidate) {
            if (isset($attributes[$candidate]) && $attributes[$candidate] !== '') {
                return (string) $attributes[$candidate];
            }
        }

        return null;
    }

    private function clean(array $values): array
    {
        foreach ($values as $key => $value) {
            if ($value instanceof DateTimeInterface) {
                $value = $value->format('Y-m-d H:i:s');
            } elseif (is_array($value) || is_object($value)) {
                $value = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR);
            }
            if (is_string($value) && mb_strlen($value) > self::MAX_VALUE_LENGTH) {
                $value = mb_substr($value, 0, self::MAX_VALUE_LENGTH).'…';
            }
            $values[$key] = $value;
        }

        return $values;
    }
}
