<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RecoveryPaymentSubmission extends Model
{
    protected $table = 'recovery_payment_submissions';

    protected $fillable = [
        'reference_number', 'user_id', 'assignment_id', 'customer_id', 'hp_agreement_id', 'instalment_id', 'visit_id',
        'amount', 'payment_method', 'submitted_at', 'status',
        'approved_by', 'approved_at', 'rejected_by', 'rejected_at', 'rejection_reason',
        'hp_payment_reference', 'cash_received_at', 'cash_received_by',
        'reversed_by', 'reversed_at', 'reversal_reason', 'day_end_remittance_id',
        'idempotency_key', 'BC', 'UID',
    ];

    protected $casts = [
        'amount' => 'decimal:2',
        'submitted_at' => 'datetime',
        'approved_at' => 'datetime',
        'rejected_at' => 'datetime',
        'cash_received_at' => 'datetime',
        'reversed_at' => 'datetime',
    ];

    public function user()
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function assignment()
    {
        return $this->belongsTo(CollectorAssignment::class, 'assignment_id');
    }

    public function customer()
    {
        return $this->belongsTo(Customer::class, 'customer_id');
    }

    public function hpAgreement()
    {
        return $this->belongsTo(THirePurchaseSum::class, 'hp_agreement_id');
    }

    public function instalment()
    {
        return $this->belongsTo(TInstalment::class, 'instalment_id');
    }

    public function visit()
    {
        return $this->belongsTo(RecoveryVisit::class, 'visit_id');
    }

    public function approvedBy()
    {
        return $this->belongsTo(User::class, 'approved_by');
    }

    public function rejectedBy()
    {
        return $this->belongsTo(User::class, 'rejected_by');
    }

    public function cashReceivedBy()
    {
        return $this->belongsTo(User::class, 'cash_received_by');
    }

    public function reversedBy()
    {
        return $this->belongsTo(User::class, 'reversed_by');
    }

    public function dayEndRemittance()
    {
        return $this->belongsTo(CollectorDayEndRemittance::class, 'day_end_remittance_id');
    }
}
