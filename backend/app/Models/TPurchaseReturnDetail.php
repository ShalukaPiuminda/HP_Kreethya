<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TPurchaseReturnDetail extends Model
{
    protected $table = 't_purchase_return_details';
    protected $fillable = ['return_no', 'purchase_detail_id', 'item_code', 'batch_no', 'store_id', 'qty', 'unit_cost', 'amount', 'serial_numbers', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'serial_numbers' => 'array',
        'qty' => 'integer',
        'unit_cost' => 'decimal:2',
        'amount' => 'decimal:2',
    ];

    public function return()
    {
        return $this->belongsTo(TPurchaseReturnSum::class, 'return_no', 'return_no');
    }

    public function purchaseDetail()
    {
        return $this->belongsTo(TPurchasesDetail::class, 'purchase_detail_id');
    }

    public function item()
    {
        return $this->belongsTo(Item::class, 'item_code', 'item_code');
    }
}
