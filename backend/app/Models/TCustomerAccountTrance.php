<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class TCustomerAccountTrance extends Model
{
    protected $table = 't_customer_account_trances';
    protected $fillable = ['no', 'customer_code', 'dr_amount', 'cr_amount', 'trance_type', 'trance_no', 'dDate', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'dr_amount' => 'decimal:2',
        'cr_amount' => 'decimal:2',
        'dDate' => 'date:Y-m-d',
    ];

    /** Post one debit/credit line to a customer's account, stamped with the user's branch. */
    public static function record(
        string $number,
        string $customerCode,
        float $debit,
        float $credit,
        string $type,
        string $date,
        User $user
    ): self {
        return self::create([
            'no' => $number,
            'customer_code' => $customerCode,
            'dr_amount' => $debit,
            'cr_amount' => $credit,
            'trance_type' => $type,
            'trance_no' => $number,
            'dDate' => $date,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);
    }
}
