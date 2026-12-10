<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class HpSeizureDetail extends Model
{
    protected $table = 't_hp_seizure_details';
    protected $fillable = [
        'seizure_no', 'hp_detail_id', 'item_code', 'item_description', 'original_batch_no', 'new_batch_no',
        'serial_numbers', 'qty', 'sold_qty', 'sold_invoices', 'original_unit_price', 'purchase_value', 'resale_price', 'condition_note', 'BC', 'UID',
    ];
    public $timestamps = false;

    protected $casts = [
        'hp_detail_id' => 'integer',
        'serial_numbers' => 'array',
        'qty' => 'integer',
        'sold_qty' => 'integer',
        'sold_invoices' => 'array',
        'original_unit_price' => 'decimal:2',
        'purchase_value' => 'decimal:2',
        'resale_price' => 'decimal:2',
    ];

    public function seizure()
    {
        return $this->belongsTo(HpSeizure::class, 'seizure_no', 'seizure_no');
    }

    public function item()
    {
        return $this->belongsTo(Item::class, 'item_code', 'item_code');
    }
}
