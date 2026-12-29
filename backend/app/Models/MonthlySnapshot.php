<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MonthlySnapshot extends Model
{
    protected $table = 'monthly_snapshots';

    protected $fillable = [
        'BC',
        'period',
        'cash_in_hand',
        'bank_total',
        'cheques_in_hand',
        'stock_value',
        'hp_due_month',
        'hp_overdue_carried',
        'credit_outstanding',
        'last_month_expenses',
        'last_month_supplier_cheques',
        'payload',
        'generated_at',
        'generated_by',
    ];

    protected $casts = [
        'period' => 'date:Y-m-d',
        'cash_in_hand' => 'float',
        'bank_total' => 'float',
        'cheques_in_hand' => 'float',
        'stock_value' => 'float',
        'hp_due_month' => 'float',
        'hp_overdue_carried' => 'float',
        'credit_outstanding' => 'float',
        'last_month_expenses' => 'float',
        'last_month_supplier_cheques' => 'float',
        'payload' => 'array',
        'generated_at' => 'datetime',
    ];

    public function generatedBy()
    {
        return $this->belongsTo(User::class, 'generated_by');
    }
}
