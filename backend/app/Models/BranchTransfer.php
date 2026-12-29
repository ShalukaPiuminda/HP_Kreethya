<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BranchTransfer extends Model
{
    use \App\Models\Concerns\LogsActivity;

    public const IN_TRANSIT = 'in_transit';
    public const RECEIVED = 'received';
    public const CANCELLED = 'cancelled';
    public const REJECTED = 'rejected';

    protected $table = 'branch_transfers';

    protected $fillable = [
        'transfer_no', 'transfer_date', 'from_bc', 'to_bc', 'from_store_id', 'to_store_id', 'status',
        'total_cost', 'note', 'sent_by', 'sent_at', 'received_by', 'received_at', 'closed_reason',
    ];

    protected $casts = [
        'transfer_date' => 'date:Y-m-d',
        'total_cost' => 'decimal:2',
        'sent_at' => 'datetime',
        'received_at' => 'datetime',
    ];

    public function lines()
    {
        return $this->hasMany(BranchTransferLine::class);
    }

    public function fromStore()
    {
        return $this->belongsTo(Store::class, 'from_store_id');
    }

    public function toStore()
    {
        return $this->belongsTo(Store::class, 'to_store_id');
    }

    public function fromBranch()
    {
        return $this->belongsTo(BranchDel::class, 'from_bc', 'bccode');
    }

    public function toBranch()
    {
        return $this->belongsTo(BranchDel::class, 'to_bc', 'bccode');
    }
}
