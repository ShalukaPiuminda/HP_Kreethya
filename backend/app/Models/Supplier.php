<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Supplier extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 'suppliers';
    protected $fillable = ['Code', 'name', 'phone', 'address', 'type', 'BC', 'UID'];
    public $timestamps = false;
    
}
