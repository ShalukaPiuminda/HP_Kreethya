<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DeviceToken extends Model
{
    protected $fillable = ['user_id', 'expo_push_token', 'platform', 'app'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
