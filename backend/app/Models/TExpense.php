<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TExpense extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 't_expenses';
    protected $fillable = ['Expense_no', 'Expense_date', 'ExpenseType', 'expense_account_code', 'Expense_note', 'Expense_Amount', 'payment_method', 'bank_detail_id', 'status', 'edit_count', 'last_edit_reason', 'void_reason', 'voided_by', 'voided_at', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'Expense_date' => 'date:Y-m-d',
        'Expense_Amount' => 'decimal:2',
        'edit_count' => 'integer',
        'voided_at' => 'datetime',
    ];

    /** GL number holding the expense's current posting. */
    public function activeGlNumber(): string
    {
        return (int) $this->edit_count > 0
            ? "{$this->Expense_no}-E{$this->edit_count}"
            : $this->Expense_no;
    }

    public function account()
    {
        return $this->belongsTo(MChartofAccount::class, 'expense_account_code', 'code');
    }

    public function bankAccount()
    {
        return $this->belongsTo(BankDetail::class, 'bank_detail_id');
    }
}
