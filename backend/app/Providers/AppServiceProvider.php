<?php

namespace App\Providers;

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
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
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
