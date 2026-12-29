<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TBankEntryRevision extends Model
{
    protected $table = 't_bank_entry_revisions';
    protected $fillable = ['invoice_no', 'revision_no', 'action', 'reason', 'snapshot', 'BC', 'UID', 'created_at'];
    public $timestamps = false;

    protected $casts = [
        'revision_no' => 'integer',
        'snapshot' => 'array',
        'created_at' => 'datetime',
    ];
}
