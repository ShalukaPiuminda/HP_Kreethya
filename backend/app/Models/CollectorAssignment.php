<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class CollectorAssignment extends Model
{
    protected $table = 'collector_assignments';

    protected $fillable = [
        'BC', 'collector_id', 'scope', 'area_id', 'route_id',
        'start_date', 'end_date', 'weekdays',
        'source', 'replaces_assignment_id', 'reason', 'notes', 'status',
        'created_by', 'updated_by',
    ];

    protected $casts = [
        'start_date' => 'date',
        'end_date' => 'date',
        'weekdays' => 'array',
    ];

    public function collector()
    {
        return $this->belongsTo(Collector::class, 'collector_id');
    }

    public function area()
    {
        return $this->belongsTo(MArea::class, 'area_id');
    }

    public function route()
    {
        return $this->belongsTo(MRoute::class, 'route_id');
    }

    public function replaces()
    {
        return $this->belongsTo(self::class, 'replaces_assignment_id');
    }

    public function replacement()
    {
        return $this->hasOne(self::class, 'replaces_assignment_id');
    }

    public function scopeActive($query)
    {
        return $query->where('status', 'active');
    }

    public function coversDate($date): bool
    {
        $date = $date instanceof \Carbon\Carbon ? $date : \Carbon\Carbon::parse($date);

        if ($date->lt($this->start_date)) {
            return false;
        }

        if ($this->end_date !== null && $date->gt($this->end_date)) {
            return false;
        }

        if ($this->weekdays !== null && ! in_array($date->dayOfWeek, $this->weekdays, true)) {
            return false;
        }

        return true;
    }
}
