<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TJournalEntryLine extends Model
{
    protected $table = 't_journal_entry_lines';
    protected $fillable = ['journal_entry_id', 'line_no', 'account_code', 'debit', 'credit', 'memo'];
    public $timestamps = false;

    protected $casts = [
        'line_no' => 'integer',
        'debit' => 'decimal:2',
        'credit' => 'decimal:2',
    ];

    public function account()
    {
        return $this->belongsTo(MChartofAccount::class, 'account_code', 'code');
    }
}
