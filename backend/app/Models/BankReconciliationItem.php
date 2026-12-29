<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BankReconciliationItem extends Model
{
    protected $table = 'bank_reconciliation_items';
    protected $fillable = ['reconciliation_id', 'bank_detail_id', 'source_type', 'source_ref', 'amount', 'cleared_date', 'BC', 'created_at'];
    public $timestamps = false;

    protected $casts = [
        'amount' => 'decimal:2',
        'cleared_date' => 'date:Y-m-d',
    ];

    public function reconciliation()
    {
        return $this->belongsTo(BankReconciliation::class, 'reconciliation_id');
    }
}
