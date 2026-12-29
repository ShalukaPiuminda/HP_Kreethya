<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ItemBatch extends Model
{
    protected $table = 'item_batches';
    protected $fillable = ['batch_no', 'item_code', 'store_id', 'purchase_price', 'sales_price', 'wholesale_price',
        'retail_min_qty', 'retail_max_qty', 'retail_min_price', 'retail_max_price',
        'wholesale_min_qty', 'wholesale_max_qty', 'wholesale_min_price', 'wholesale_max_price',
        'qty_in_hand', 'BC', 'UID'];

    protected $casts = [
        'store_id' => 'integer',
        'purchase_price' => 'decimal:2',
        'sales_price' => 'decimal:2',
        'wholesale_price' => 'decimal:2',
        'retail_min_qty' => 'integer',
        'retail_max_qty' => 'integer',
        'retail_min_price' => 'decimal:2',
        'retail_max_price' => 'decimal:2',
        'wholesale_min_qty' => 'integer',
        'wholesale_max_qty' => 'integer',
        'wholesale_min_price' => 'decimal:2',
        'wholesale_max_price' => 'decimal:2',
        'qty_in_hand' => 'integer',
    ];
    
    public function item()
    {
        return $this->belongsTo(Item::class, 'item_code', 'item_code');
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }

}
