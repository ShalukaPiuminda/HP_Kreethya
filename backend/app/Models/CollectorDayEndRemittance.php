<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class CollectorDayEndRemittance extends Model
{
    protected $table = 'collector_day_end_remittances';

    protected $fillable = [
        'BC', 'collector_id', 'user_id', 'remittance_date', 'reference_number',
        'total_amount', 'method', 'bank_id', 'received_by', 'received_at',
    ];

    protected $casts = [
        'remittance_date' => 'date',
        'total_amount' => 'decimal:2',
        'received_at' => 'datetime',
    ];

    public function collector()
    {
        return $this->belongsTo(Collector::class, 'collector_id');
    }

    public function user()
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function bank()
    {
        return $this->belongsTo(BankDetail::class, 'bank_id');
    }

    public function receivedBy()
    {
        return $this->belongsTo(User::class, 'received_by');
    }

    public function submissions()
    {
        return $this->hasMany(RecoveryPaymentSubmission::class, 'day_end_remittance_id');
    }
}
