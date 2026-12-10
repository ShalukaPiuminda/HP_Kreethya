<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * One down payment receipt on an HP agreement: the sale-time receipt ({posting}-DP)
 * or a later balance collection ({invoice}-DP2, -DP3, ...). receipt_no is the GL trance_no.
 */
class THpDownPayment extends Model
{
    public const STATUS_POSTED = 'posted';
    public const STATUS_CANCELLED = 'cancelled';

    protected $table = 't_hp_down_payments';

    protected $fillable = [
        'receipt_no',
        'invoice_no',
        'payment_date',
        'amount',
        'payment_method',
        'bank_detail_id',
        'status',
        'BC',
        'UID',
    ];

    protected $casts = [
        'payment_date' => 'date',
        'amount' => 'decimal:2',
        'bank_detail_id' => 'integer',
    ];

    public function bankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'bank_detail_id');
    }
}
