<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class SalesTarget extends Model
{
    /** target_month value used for the yearly target row. */
    public const YEARLY = 0;

    protected $table = 'sales_targets';

    protected $fillable = [
        'BC',
        'target_year',
        'target_month',
        'sales_target',
        'hp_target',
        'collection_target',
        'created_by',
        'updated_by',
    ];

    protected $casts = [
        'target_year' => 'integer',
        'target_month' => 'integer',
        'sales_target' => 'decimal:2',
        'hp_target' => 'decimal:2',
        'collection_target' => 'decimal:2',
    ];
}
