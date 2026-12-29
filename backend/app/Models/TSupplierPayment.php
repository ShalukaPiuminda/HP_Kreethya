<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

class TSupplierPayment extends Model
{
    use \App\Models\Concerns\LogsActivity;

    public const STATUS_POSTED = 'posted';
    public const STATUS_CANCELLED = 'cancelled';

    protected $table = 't_supplier_payments';
    protected $fillable = [
        'Payment_no', 'Payment_date', 'Supplier_Code', 'Supplier_Name', 'Supplier_Phone', 'Payment_note',
        'Payment_Amount', 'cash_payment', 'card_payment', 'cheque_payment', 'bank_transfer', 'bank_detail_id',
        'status', 'edit_count', 'last_edit_reason', 'last_edited_by', 'last_edited_at',
        'cancel_reason', 'cancelled_by', 'cancelled_at',
        'BC', 'UID',
    ];
    public $timestamps = false;

    protected $attributes = [
        'status' => self::STATUS_POSTED,
        'edit_count' => 0,
    ];

    protected $casts = [
        'Payment_date' => 'date:Y-m-d',
        'Payment_Amount' => 'decimal:2',
        'cash_payment' => 'decimal:2',
        'card_payment' => 'decimal:2',
        'cheque_payment' => 'decimal:2',
        'bank_transfer' => 'decimal:2',
        'bank_detail_id' => 'integer',
        'edit_count' => 'integer',
        'last_edited_at' => 'datetime',
        'cancelled_at' => 'datetime',
    ];

    public function scopePosted(Builder $query): Builder
    {
        return $query->where('status', self::STATUS_POSTED);
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'Supplier_Code', 'Code');
    }

    public function allocations()
    {
        return $this->hasMany(TSupplierInvoicePayment::class, 'payment_no', 'Payment_no');
    }

    public function bankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'bank_detail_id');
    }

    public function cheques()
    {
        return $this->hasMany(TSupCheque::class, 'trans_no', 'Payment_no')
            ->where('trans_type', 'SUPPLIER_PAYMENT')
            ->orderBy('id');
    }

    public function revisions()
    {
        return $this->hasMany(TSupplierPaymentRevision::class, 'payment_no', 'Payment_no')
            ->orderBy('id');
    }
}
