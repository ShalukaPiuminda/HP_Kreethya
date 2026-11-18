<?php

namespace App\Models\Concerns;

use App\Services\ActivityLogger;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/**
 * Records create / update / delete of a model into activity_logs.
 *
 * Only an in-memory array push happens during the request; the DB insert is
 * deferred until after the response (ActivityLogger::flush). Events are
 * queued with afterCommit so rolled-back saves are never logged.
 *
 * Optional model properties:
 *   protected string $activityLabel = 'invoice_no';  // column shown in the log
 *   protected array  $activityExcept = ['column'];   // extra columns to ignore
 */
trait LogsActivity
{
    public static function bootLogsActivity(): void
    {
        static::created(fn (Model $model) => static::queueActivity('created', $model, [], $model->getAttributes()));

        static::updated(function (Model $model) {
            $new = $model->getChanges();
            $old = array_intersect_key($model->getOriginal(), $new);
            $event = array_key_exists('status', $new) && in_array(strtolower((string) $new['status']), ActivityLogger::CANCEL_STATUSES, true)
                ? 'cancelled'
                : 'updated';
            static::queueActivity($event, $model, $old, $new);
        });

        static::deleted(fn (Model $model) => static::queueActivity('deleted', $model, $model->getAttributes(), []));
    }

    protected static function queueActivity(string $event, Model $model, array $old, array $new): void
    {
        try {
            $logger = app(ActivityLogger::class);
            if (! $logger->enabled()) {
                return;
            }
            // Snapshot now: the model instance may change before commit.
            $entry = $logger->makeModelEntry($event, $model, $old, $new);
            if ($entry === null) {
                return;
            }
            DB::connection($model->getConnectionName())->afterCommit(fn () => $logger->push($entry));
        } catch (\Throwable $e) {
            report($e);
        }
    }

    public function activityLabelColumn(): ?string
    {
        return property_exists($this, 'activityLabel') ? $this->activityLabel : null;
    }

    public function activityExceptColumns(): array
    {
        return property_exists($this, 'activityExcept') ? (array) $this->activityExcept : [];
    }
}
