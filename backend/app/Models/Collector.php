<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Collector extends Model
{
    protected $table = 'collectors';
    protected $fillable = ['name', 'phone', 'is_active', 'BC', 'UID'];

    protected $casts = [
        'is_active' => 'boolean',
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
}
