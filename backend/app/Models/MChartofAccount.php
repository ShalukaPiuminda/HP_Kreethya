<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MChartofAccount extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected string $activityLabel = 'code';

    protected $table = 'm_chartof_accounts';
    protected $fillable = ['code', 'description', 'type_id', 'is_active', 'opening_balance', 'opening_balance_edits', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'is_active' => 'boolean',
        'opening_balance' => 'decimal:2',
        'opening_balance_edits' => 'integer',
    ];

    /** Normal balance side, from the category: Assets and Expenses are debit, the rest credit. */
    public function nature(): string
    {
        $category = $this->type?->category?->name;

        return in_array($category, ['Liabilities', 'Equity', 'Income'], true) ? 'credit' : 'debit';
    }
    
    public function type()
    {
        return $this->belongsTo(MMainAccountType::class, 'type_id');
    }

    public function transactions()
    {
        return $this->hasMany(TAccountTran::class, 'AccCode', 'code');
    }
}
