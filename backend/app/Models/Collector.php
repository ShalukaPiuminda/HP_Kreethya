<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Collector extends Model
{
    protected $table = 'collectors';
    protected $fillable = ['name', 'phone', 'is_active', 'left_at', 'left_reason', 'replaced_by_collector_id', 'BC', 'UID'];

    protected $casts = [
        'is_active' => 'boolean',
        'left_at' => 'datetime',
    ];

    public function user()
    {
        return $this->hasOne(User::class, 'collector_id');
    }

    public function assignments()
    {
        return $this->hasMany(CollectorAssignment::class, 'collector_id');
    }

    /** Agreements exception-assigned to this collector — see 2026_12_21_000001 migration. */
    public function exceptionAgreements()
    {
        return $this->hasMany(THirePurchaseSum::class, 'collector_id');
    }

    /** Who took over this collector's work when they left, if anyone. */
    public function replacedBy()
    {
        return $this->belongsTo(Collector::class, 'replaced_by_collector_id');
    }

    /** Collectors this one has taken over for after they left. */
    public function replacedCollectors()
    {
        return $this->hasMany(Collector::class, 'replaced_by_collector_id');
    }
}
