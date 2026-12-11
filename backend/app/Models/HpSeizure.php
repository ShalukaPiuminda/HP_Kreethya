<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class HpSeizure extends Model
{
    public const STATUS_ORDERED = 'ordered';
    public const STATUS_COLLECTED = 'collected';
    public const STATUS_CANCELLED = 'cancelled';

    protected $table = 't_hp_seizures';
    protected $fillable = [
        'seizure_no', 'invoice_no', 'agreement_no', 'customer_code', 'customer_name', 'order_date', 'reason',
        'collector_id', 'collector_name', 'status', 'outstanding_at_order', 'collected_date', 'store_id', 'outstanding_at_seizure',
        'purchase_value_total', 'resale_value_total', 'written_off_amount', 'collection_note', 'cancelled_date',
        'cancel_reason', 'print_count', 'agreement_snapshot', 'is_opening', 'BC', 'UID',
    ];

    protected $casts = [
        'order_date' => 'date:Y-m-d',
        'collected_date' => 'date:Y-m-d',
        'cancelled_date' => 'date:Y-m-d',
        'store_id' => 'integer',
        'outstanding_at_order' => 'decimal:2',
        'outstanding_at_seizure' => 'decimal:2',
        'purchase_value_total' => 'decimal:2',
        'resale_value_total' => 'decimal:2',
        'written_off_amount' => 'decimal:2',
        'print_count' => 'integer',
        'is_opening' => 'boolean',
        'agreement_snapshot' => 'array',
    ];

    public function details()
    {
        return $this->hasMany(HpSeizureDetail::class, 'seizure_no', 'seizure_no');
    }

    public function agreement()
    {
        return $this->belongsTo(THirePurchaseSum::class, 'invoice_no', 'invoice_no');
    }

    public function collector()
    {
        return $this->belongsTo(MCollector::class, 'collector_id');
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }
}
