<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TInvoiceDeil extends Model
{
    protected $table = 't_invoice_deils';
    protected $fillable = ['Invoice_no', 'Invoice_date', 'Item_code', 'Item_s_code', 'Item_description', 'batch_no', 'store_id', 'serial_numbers', 'QTY', 'Unit_price', 'price_type', 'Discount', 'discount_type', 'discount_value', 'Net_value', 'seizure_detail_id', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'Invoice_date' => 'date:Y-m-d',
        'store_id' => 'integer',
        'serial_numbers' => 'array',
        'QTY' => 'integer',
        'Unit_price' => 'decimal:2',
        'Discount' => 'decimal:2',
        'discount_value' => 'decimal:2',
        'Net_value' => 'decimal:2',
    ];

    public function sum()
    {
        return $this->belongsTo(TInvoiceSum::class, 'Invoice_no', 'Invoice_no');
    }

    public function item()
    {
        return $this->belongsTo(Item::class, 'Item_code', 'item_code');
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    public function returnDetails()
    {
        return $this->hasMany(TSalesReturnDetail::class, 'invoice_detail_id');
    }
}
