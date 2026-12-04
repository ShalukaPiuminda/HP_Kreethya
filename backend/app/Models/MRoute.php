<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MRoute extends Model
{
    protected $table = 'm_routes';
    protected $fillable = ['name', 'area_id', 'collector_id', 'BC', 'UID'];
    public $timestamps = false;

    public function area()
    {
        return $this->belongsTo(MArea::class, 'area_id');
    }

    public function collector()
    {
        return $this->belongsTo(Collector::class, 'collector_id');
    }

    public function customers()
    {
        return $this->hasMany(Customer::class, 'route_id');
    }

}
