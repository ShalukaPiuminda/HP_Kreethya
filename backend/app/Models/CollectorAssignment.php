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

    protected $appends = ['has_ended'];

    /** Date-cast attributes serialize as plain Y-m-d — the default ISO8601 + UTC
     *  conversion shifts a local midnight onto the previous day for timezones
     *  ahead of UTC, which is exactly wrong for a calendar date like this. */
    protected function serializeDate(\DateTimeInterface $date): string
    {
        return $date->format('Y-m-d');
    }

    /** True once the assignment's end date has passed, regardless of the
     *  admin-controlled active/cancelled status — a separate, time-based fact. */
    public function getHasEndedAttribute(): bool
    {
        return $this->end_date !== null && $this->end_date->lt(today());
    }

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
