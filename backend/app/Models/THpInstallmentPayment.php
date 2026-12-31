<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class THpInstallmentPayment extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 't_hp_installment_payments';
    public $timestamps = false;

    protected $fillable = [
        'payment_no',
        'collection_no',
        'instalment_id',
        'recovery_payment_submission_id',
        'invoice_no',
        'payment_date',
        'principal_amount',
        'penalty_amount',
        'opening_penalty_amount',
        'opening_penalty_waived',
        'discount_amount',
        'total_amount',
        'payment_method',
        'bank_detail_id',
        'note',
        'status',
        'returned_at',
        'return_reason',
        'source',
        'instalment_before',
        'cancelled_at',
        'cancelled_by',
        'cancel_reason',
        'replaced_by_receipt',
        'replaces_receipt',
        'closed_day_override',
        'BC',
        'UID',
    ];

    protected $casts = [
        'payment_date' => 'date:Y-m-d',
        'principal_amount' => 'decimal:2',
        'penalty_amount' => 'decimal:2',
        'opening_penalty_amount' => 'decimal:2',
        'opening_penalty_waived' => 'decimal:2',
        'discount_amount' => 'decimal:2',
        'total_amount' => 'decimal:2',
        'returned_at' => 'datetime',
        'cancelled_at' => 'datetime',
        'instalment_before' => 'array',
        'closed_day_override' => 'boolean',
    ];

    /** Snapshot is internal restore data; keep it out of the activity log. */
    protected array $activityExcept = ['instalment_before'];

    /** Posted = counts as a real collection (not cancelled, not bounced). */
    public function scopePosted($query)
    {
        return $query->where('status', 'posted');
    }

    public function instalment()
    {
        return $this->belongsTo(TInstalment::class, 'instalment_id');
    }

    public function bankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'bank_detail_id');
    }

    /** The field collection this payment was posted from, if any (null for payments taken at the office). */
    public function submission()
    {
        return $this->belongsTo(RecoveryPaymentSubmission::class, 'recovery_payment_submission_id');
    }
}
