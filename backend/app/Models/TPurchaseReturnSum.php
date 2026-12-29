<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TPurchaseReturnSum extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 't_purchase_return_sums';
    protected $fillable = ['return_no', 'return_date', 'grn_no', 'supplier_code', 'store_id', 'reason', 'total_amount', 'payable_adjustment', 'refund_amount', 'refund_method', 'BC', 'UID'];

    protected $casts = [
        'return_date' => 'date:Y-m-d',
        'total_amount' => 'decimal:2',
        'payable_adjustment' => 'decimal:2',
        'refund_amount' => 'decimal:2',
    ];

    public function purchase()
    {
        return $this->belongsTo(TPurchasesSum::class, 'grn_no', 'Invoice_no');
    }

    public function supplier()
    {
        return $this->belongsTo(Supplier::class, 'supplier_code', 'Code');
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    public function details()
    {
        return $this->hasMany(TPurchaseReturnDetail::class, 'return_no', 'return_no');
    }
}
