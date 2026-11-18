<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Company extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 'companies';
    protected $fillable = ['name', 'address', 'phone', 'email', 'logo'];
    
    
}
