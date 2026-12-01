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
    ];

    protected $fillable = ['document_key', 'template', 'active', 'updated_by'];

    protected $casts = [
        'template' => 'array',
        'active' => 'boolean',
    ];
}
