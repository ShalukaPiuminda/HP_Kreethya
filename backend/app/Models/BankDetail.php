<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BankDetail extends Model
{
    protected $table = 'bank_details';
    protected $fillable = ['bank_name', 'account_no', 'opening_balance', 'opening_date', 'BC', 'UID'];

    protected $casts = [
        'opening_balance' => 'decimal:2',
        'opening_date' => 'date:Y-m-d',
    ];
    public $timestamps = false;
    
    public function branches()
    {
        return $this->hasMany(BankBranch::class, 'bank_id');
    }

}
