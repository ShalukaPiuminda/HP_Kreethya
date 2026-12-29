<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class RecoveryVisit extends Model
{
    protected $table = 'recovery_visits';

    protected $fillable = [
        'user_id', 'assignment_id', 'customer_id', 'hp_agreement_id', 'reference_number', 'idempotency_key',
        'customer_latitude', 'customer_longitude',
        'actual_latitude', 'actual_longitude',
        'gps_accuracy', 'distance_from_customer',
        'arrived_at', 'visit_status', 'notes',
        'BC', 'UID',
    ];

    protected $casts = [
        'arrived_at' => 'datetime',
        'customer_latitude' => 'decimal:7',
        'customer_longitude' => 'decimal:7',
        'actual_latitude' => 'decimal:7',
        'actual_longitude' => 'decimal:7',
        'gps_accuracy' => 'decimal:2',
        'distance_from_customer' => 'decimal:2',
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

    public function paymentSubmission()
    {
        return $this->hasOne(RecoveryPaymentSubmission::class, 'visit_id');
    }
}
