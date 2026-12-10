<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Field staff sent to collect seized hire-purchase goods. */
class MCollector extends Model
{
    protected $table = 'm_collectors';
    protected $fillable = ['name', 'phone', 'nic', 'BC', 'UID'];
    public $timestamps = false;

    public function seizures()
    {
        return $this->hasMany(HpSeizure::class, 'collector_id');
    }
}
