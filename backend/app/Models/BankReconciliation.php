<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BankReconciliation extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 'bank_reconciliations';
    protected $fillable = [
        'bank_detail_id', 'statement_date', 'statement_balance', 'book_balance', 'difference',
        'status', 'notes', 'finalized_by', 'finalized_at', 'BC', 'UID',
    ];

    protected $casts = [
        'statement_date' => 'date:Y-m-d',
        'statement_balance' => 'decimal:2',
        'book_balance' => 'decimal:2',
        'difference' => 'decimal:2',
        'finalized_at' => 'datetime',
    ];

    public function bankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'bank_detail_id');
    }

    public function items()
    {
        return $this->hasMany(BankReconciliationItem::class, 'reconciliation_id');
    }
}
