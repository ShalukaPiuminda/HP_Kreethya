<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class THirePurchaseSum extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 't_hire_purchase_sums';
    protected $fillable = ['invoice_no', 'reference_no', 'opening_reference_no', 'opening_note', 'opening_penalty', 'opening_penalty_balance', 'agreement_note', 'agreement_no', 'invoice_date', 'customer_code', 'customer_name', 'customer_nic', 'customer_phone', 'customer_address', 'guarantor_1_code', 'guarantor_2_code', 'schema_type', 'store_id', 'document_charge_type', 'document_charge_rate', 'document_charge', 'down_payment_rate', 'down_payment', 'advance_applied', 'down_payment_outstanding', 'transport', 'instalment_rate', 'instalment_amount', 'no_of_instalment', 'instalment_due_date', 'instalment', 'due_amount', 'gross_amount', 'discount', 'discount_type', 'discount_value', 'net_amount', 'contract_amount', 'paid_amount', 'outstanding_amount', 'returned_amount', 'is_cash_converted', 'is_opening', 'document_charge_in_capital', 'interest_on_document_charge', 'first_installment_collected', 'penalty_rate', 'grace_period_days', 'status', 'collector_id', 'converted_at', 'completed_at', 'edit_count', 'last_edited_at', 'last_edited_by', 'rescheduled_from_invoice_no', 'rescheduled_to_invoice_no', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'invoice_date' => 'date:Y-m-d',
        'document_charge' => 'decimal:2',
        'down_payment' => 'decimal:2',
        'advance_applied' => 'decimal:2',
        'down_payment_outstanding' => 'decimal:2',
        'transport' => 'decimal:2',
        'instalment_amount' => 'decimal:2',
        'instalment' => 'decimal:2',
        'due_amount' => 'decimal:2',
        'gross_amount' => 'decimal:2',
        'discount' => 'decimal:2',
        'discount_value' => 'decimal:2',
        'net_amount' => 'decimal:2',
        'contract_amount' => 'decimal:2',
        'paid_amount' => 'decimal:2',
        'outstanding_amount' => 'decimal:2',
        'returned_amount' => 'decimal:2',
        'is_cash_converted' => 'boolean',
        'is_opening' => 'boolean',
        'opening_penalty' => 'decimal:2',
        'opening_penalty_balance' => 'decimal:2',
        'document_charge_in_capital' => 'boolean',
        'interest_on_document_charge' => 'boolean',
        'first_installment_collected' => 'decimal:2',
        'penalty_rate' => 'decimal:2',
        'grace_period_days' => 'integer',
        'converted_at' => 'datetime',
        'completed_at' => 'datetime',
        'edit_count' => 'integer',
        'last_edited_at' => 'datetime',
    ];
    
    public function details()
    {
        return $this->hasMany(THirePurchaseDetail::class, 'invoice_no', 'invoice_no');
    }

    public function warranties()
    {
        return $this->hasMany(SerialWarranty::class, 'sale_no', 'invoice_no')
            ->where('sale_type', 'HP')
            ->orderBy('item_code')
            ->orderBy('item_serial_no');
    }

    public function instalments()
    {
        return $this->hasMany(TInstalment::class, 'invoice_no', 'invoice_no');
    }

    public function schema()
    {
        return $this->belongsTo(MSchema::class, 'schema_type', 'SchemaType');
    }

    /**
     * Penalty % for late installments: the agreement's own value (stored since
     * the Custom scheme could change it per agreement), else the scheme's.
     */
    public function penaltyRate(?MSchema $schema = null): float
    {
        if ($this->penalty_rate !== null) {
            return (float) $this->penalty_rate;
        }

        return (float) (($schema ?? $this->schema)?->PanaltyCharage ?? 0);
    }

    /** Grace days before a penalty applies: the agreement's own value, else the scheme's. */
    public function gracePeriodDays(?MSchema $schema = null): int
    {
        if ($this->grace_period_days !== null) {
            return (int) $this->grace_period_days;
        }

        return (int) (($schema ?? $this->schema)?->GracePeriodDays ?? 5);
    }

    public function customer()
    {
        return $this->belongsTo(Customer::class, 'customer_code', 'Code');
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    /** Per-agreement collector override — see 2026_12_21_000001_add_collector_id_to_hire_purchase_sums migration. */
    public function collector()
    {
        return $this->belongsTo(Collector::class, 'collector_id');
    }

    public function histories()
    {
        return $this->hasMany(HpStatusHistory::class, 'invoice_no', 'invoice_no')
            ->orderBy('created_at');
    }

    public function conversions()
    {
        return $this->hasMany(THirePurchaseToSale::class, 'invoice_no', 'invoice_no');
    }

    public function returns()
    {
        return $this->hasMany(THirePurchaseReturnSum::class, 'invoice_no', 'invoice_no');
    }

    public function seizures()
    {
        return $this->hasMany(HpSeizure::class, 'invoice_no', 'invoice_no')->orderByDesc('id');
    }

    /** The agreement this one replaced through a reschedule. */
    public function rescheduledFrom()
    {
        return $this->belongsTo(self::class, 'rescheduled_from_invoice_no', 'invoice_no')
            ->select(['id', 'invoice_no', 'agreement_no', 'status']);
    }

    /** The new agreement created when this one was rescheduled. */
    public function rescheduledTo()
    {
        return $this->belongsTo(self::class, 'rescheduled_to_invoice_no', 'invoice_no')
            ->select(['id', 'invoice_no', 'agreement_no', 'status']);
    }

    public function advanceAllocations()
    {
        return $this->hasMany(TCustomerHpAdvanceAllocation::class, 'hp_invoice_no', 'invoice_no');
    }

    public function downPayments()
    {
        return $this->hasMany(THpDownPayment::class, 'invoice_no', 'invoice_no')->orderBy('id');
    }
}
