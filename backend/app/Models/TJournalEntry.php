<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TJournalEntry extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected string $activityLabel = 'jv_no';

    protected $table = 't_journal_entries';
    protected $fillable = [
        'jv_no', 'date', 'narration', 'reference', 'status', 'total', 'edit_count',
        'posted_by', 'posted_at', 'last_edit_reason', 'void_reason', 'voided_by', 'voided_at', 'BC', 'UID',
    ];

    protected $casts = [
        'date' => 'date:Y-m-d',
        'total' => 'decimal:2',
        'edit_count' => 'integer',
        'posted_at' => 'datetime',
        'voided_at' => 'datetime',
    ];

    /** GL number holding the entry's current posting. */
    public function activeGlNumber(): string
    {
        return (int) $this->edit_count > 0
            ? "{$this->jv_no}-E{$this->edit_count}"
            : $this->jv_no;
    }

    public function lines()
    {
        return $this->hasMany(TJournalEntryLine::class, 'journal_entry_id')->orderBy('line_no');
    }
}
