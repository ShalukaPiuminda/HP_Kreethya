<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class CollectorTarget extends Model
{
    protected $table = 'collector_targets';

    protected $fillable = [
        'collector_id',
        'BC',
        'target_year',
        'target_month',
        'collection_target',
        'created_by',
        'updated_by',
    ];

    protected $casts = [
        'target_year' => 'integer',
        'target_month' => 'integer',
        'collection_target' => 'decimal:2',
    ];

    public function collector()
    {
        return $this->belongsTo(Collector::class, 'collector_id');
    }
}
