<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A developer-made layout for one printed document. */
class PrintDesign extends Model
{
    /** Documents the Print Designer can lay out (keys shared with the frontend). */
    public const DOCUMENTS = [
        'sales_invoice',
        'sales_delivery_order',
        'hp_agreement',
        'hp_invoice',
        'hp_downpayment_receipt',
        'hp_delivery_order',
        'installment_receipt',
        'after_sales_intake',
        'after_sales_handover',
        'reminder_letter',
        'purchase_grn',
        'purchase_return',
        'cheque',
    ];

    /** Cheque layout for one of our own bank accounts: cheque_bank_{bank_details.id}. */
    public const CHEQUE_BANK_PATTERN = '/^cheque_bank_(\d+)$/';

    /** A fixed document key, or a per-bank cheque key whose bank account exists. */
    public static function isValidKey(string $key): bool
    {
        if (in_array($key, self::DOCUMENTS, true)) {
            return true;
        }

        return preg_match(self::CHEQUE_BANK_PATTERN, $key, $match) === 1
            && BankDetail::query()->whereKey((int) $match[1])->exists();
    }

    protected $fillable = ['document_key', 'template', 'active', 'updated_by'];

    protected $casts = [
        'template' => 'array',
        'active' => 'boolean',
    ];
}
