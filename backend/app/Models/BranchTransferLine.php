<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BranchTransferLine extends Model
{
    protected $table = 'branch_transfer_lines';

    protected $fillable = [
        'branch_transfer_id', 'item_code', 'batch_no', 'qty', 'unit_cost', 'sales_price', 'wholesale_price', 'serial_numbers',
    ];

    protected $casts = [
        'qty' => 'integer',
        'unit_cost' => 'decimal:2',
        'sales_price' => 'decimal:2',
        'wholesale_price' => 'decimal:2',
        'serial_numbers' => 'array',
    ];

    public function transfer()
    {
        return $this->belongsTo(BranchTransfer::class, 'branch_transfer_id');
    }

    public function item()
    {
        return $this->belongsTo(Item::class, 'item_code', 'item_code');
    }
}
