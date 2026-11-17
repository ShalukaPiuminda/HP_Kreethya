<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TSupplierPayment extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 't_supplier_payments';
    protected $fillable = ['Payment_no', 'Payment_date', 'Supplier_Code', 'Supplier_Name', 'Supplier_Phone', 'Payment_note', 'Payment_Amount', 'cash_payment', 'card_payment', 'cheque_payment', 'bank_transfer', 'bank_detail_id', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'Payment_date' => 'date:Y-m-d',
        'Payment_Amount' => 'decimal:2',
        'cash_payment' => 'decimal:2',
        'card_payment' => 'decimal:2',
        'cheque_payment' => 'decimal:2',
        'bank_transfer' => 'decimal:2',
        'bank_detail_id' => 'integer',
    ];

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
}
