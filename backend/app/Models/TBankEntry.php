<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TBankEntry extends Model
{
    use \App\Models\Concerns\LogsActivity;

    public const TYPE_DEPOSIT = 'deposit';
    public const TYPE_WITHDRAWAL = 'withdrawal';
    public const TYPE_TRANSFER = 'transfer';

    public const SOURCE_MANUAL = 'manual';
    public const SOURCE_SUPPLIER_CHEQUE = 'supplier_cheque';
    public const SOURCE_CUSTOMER_CHEQUE = 'customer_cheque';

    protected string $activityLabel = 'invoice_no';

    protected $table = 't_bank_entries';
    protected $fillable = [
        'invoice_no', 'bank_detail_id', 'to_bank_detail_id', 'entry_type', 'source_type', 'source_ref',
        'date', 'cramount', 'crcode', 'dramount', 'drcode', 'description', 'amount', 'bank_charges',
        'status', 'edit_count', 'void_reason', 'voided_by', 'voided_at', 'cleared_date',
        'reconciliation_id', 'BC', 'UID',
    ];
    public $timestamps = false;

    protected $casts = [
        'date' => 'date:Y-m-d',
        'cleared_date' => 'date:Y-m-d',
        'voided_at' => 'datetime',
        'amount' => 'decimal:2',
        'bank_charges' => 'decimal:2',
        'cramount' => 'decimal:2',
        'dramount' => 'decimal:2',
        'edit_count' => 'integer',
    ];

    public function bankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'bank_detail_id');
    }

    public function toBankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'to_bank_detail_id');
    }

    public function debitAccount()
    {
        return $this->belongsTo(MChartofAccount::class, 'drcode', 'code');
    }

    public function creditAccount()
    {
        return $this->belongsTo(MChartofAccount::class, 'crcode', 'code');
    }

    public function revisions()
    {
        return $this->hasMany(TBankEntryRevision::class, 'invoice_no', 'invoice_no')->orderBy('id');
    }
}
