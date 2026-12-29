<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TSupplierPaymentRevision extends Model
{
    protected $table = 't_supplier_payment_revisions';
    protected $fillable = ['payment_no', 'revision_no', 'action', 'reason', 'snapshot', 'BC', 'UID', 'created_at'];
    public $timestamps = false;

    protected $casts = [
        'revision_no' => 'integer',
        'snapshot' => 'array',
        'created_at' => 'datetime',
    ];

    public function payment()
    {
        return $this->belongsTo(TSupplierPayment::class, 'payment_no', 'Payment_no');
    }
}
