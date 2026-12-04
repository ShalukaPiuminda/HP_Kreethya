<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Collector extends Model
{
    protected $table = 'collectors';
    protected $fillable = ['name', 'phone', 'BC', 'UID'];

    public function user()
    {
        return $this->hasOne(User::class, 'collector_id');
    }
}
