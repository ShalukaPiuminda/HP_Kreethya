<?php

namespace App\Providers;

use App\Models\Customer;
use App\Models\MRoute;
use App\Services\Notifications\RecoveryNotifier;
use DateTimeInterface;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Carbon;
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

        /*
         * whereDate() compiles to DATE(col) = ? on MySQL, which prevents index use.
         * For columns that are already DATE typed, compare against a plain Y-m-d
         * value instead. Other drivers (SQLite in tests) keep whereDate semantics.
         */
        QueryBuilder::macro('whereDateIndexed', function (string $column, $operator, $value = null, string $boolean = 'and') {
            /** @var QueryBuilder $this */
            [$value, $operator] = $this->prepareValueAndOperator($value, $operator, func_num_args() === 2);

            if (! in_array($this->getConnection()->getDriverName(), ['mysql', 'mariadb'], true)) {
                return $this->whereDate($column, $operator, $value, $boolean);
            }

            $date = $value instanceof DateTimeInterface
                ? Carbon::instance($value)->toDateString()
                : Carbon::parse((string) $value)->toDateString();

            return $this->where($column, $operator, $date, $boolean);
        });
    }
}
