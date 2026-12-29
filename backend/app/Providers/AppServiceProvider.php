<?php

namespace App\Providers;

use App\Models\Customer;
use App\Models\MRoute;
use App\Services\Notifications\RecoveryNotifier;
use DateTimeInterface;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->singleton(\App\Services\ActivityLogger::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $notifyRoute = static function (Customer $customer) {
            $route = $customer->route()->where('BC', $customer->BC)->first();
            if ($route) app(RecoveryNotifier::class)->customersAssigned($route);
        };
        Customer::created($notifyRoute);
        Customer::updated(static function (Customer $customer) use ($notifyRoute) {
            if ($customer->wasChanged('route_id')) $notifyRoute($customer);
        });

        MRoute::saved(static function (MRoute $route) {
            if ($route->wasChanged('collector_id') && $route->customers()->where('BC', $route->BC)->exists()) {
                app(RecoveryNotifier::class)->customersAssigned($route);
            }
        });

        /*
         * Activity log rows are buffered in memory during the request and written
         * here in one INSERT. On PHP-FPM this runs after the response has been
         * sent, so users never wait for it. Also runs at the end of artisan commands.
         */
        $this->app->terminating(fn () => $this->app->make(\App\Services\ActivityLogger::class)->flush());

        $this->registerQueryMonitoring();

        /*
         * whereDate() compiles to DATE(col) = ? on MySQL, which prevents index use.
         * Compare against day boundaries instead, so the result is the same for
         * DATE and DATETIME/TIMESTAMP columns:
         *   >= d  ->  col >= d          <  d  ->  col <  d
         *   >  d  ->  col >= d+1        <= d  ->  col <  d+1
         *   =  d  ->  col >= d AND col < d+1
         * Other drivers (SQLite in tests) keep whereDate semantics.
         */
        QueryBuilder::macro('whereDateIndexed', function (string $column, $operator, $value = null, string $boolean = 'and') {
            /** @var QueryBuilder $this */
            [$value, $operator] = $this->prepareValueAndOperator($value, $operator, func_num_args() === 2);

            if (! in_array($this->getConnection()->getDriverName(), ['mysql', 'mariadb'], true)) {
                return $this->whereDate($column, $operator, $value, $boolean);
            }

            $day = ($value instanceof DateTimeInterface ? Carbon::instance($value) : Carbon::parse((string) $value))->startOfDay();
            $start = $day->toDateString();
            $next = $day->copy()->addDay()->toDateString();

            return match ($operator) {
                '>=' => $this->where($column, '>=', $start, $boolean),
                '<' => $this->where($column, '<', $start, $boolean),
                '>' => $this->where($column, '>=', $next, $boolean),
                '<=' => $this->where($column, '<', $next, $boolean),
                '=' => $this->where(fn (QueryBuilder $q) => $q->where($column, '>=', $start)->where($column, '<', $next), null, null, $boolean),
                default => $this->whereDate($column, $operator, $value, $boolean),
            };
        });
    }

    /**
     * Performance visibility (log only, never throws):
     *  - queries slower than DB_SLOW_QUERY_MS go to storage/logs/slow-queries-*.log
     *  - outside production, Eloquent lazy loads (N+1 suspects) are logged there too
     * Set DB_SLOW_QUERY_MS=0 to disable the slow-query listener.
     */
    private function registerQueryMonitoring(): void
    {
        $threshold = (int) config('database.slow_query_ms', 500);

        if ($threshold > 0) {
            DB::listen(function (QueryExecuted $query) use ($threshold) {
                if ($query->time < $threshold) {
                    return;
                }

                Log::channel('slow-queries')->warning('Slow query', [
                    'ms' => round($query->time, 1),
                    'connection' => $query->connectionName,
                    'sql' => $query->sql,
                    'bindings' => count($query->bindings),
                    'url' => app()->runningInConsole() ? 'console' : request()->method().' '.request()->path(),
                ]);
            });
        }

        if (! $this->app->isProduction()) {
            Model::preventLazyLoading();
            Model::handleLazyLoadingViolationUsing(function (Model $model, string $relation) {
                Log::channel('slow-queries')->info('Lazy load (possible N+1)', [
                    'model' => $model::class,
                    'relation' => $relation,
                    'url' => app()->runningInConsole() ? 'console' : request()->method().' '.request()->path(),
                ]);
            });
        }
    }
}
