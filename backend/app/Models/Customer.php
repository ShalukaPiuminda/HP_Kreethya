<?php

namespace App\Models;

use App\Services\Sms\NotifyLkClient;
use Illuminate\Database\Eloquent\Model;

class Customer extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 'customers';
    protected $fillable = ['Code', 'name', 'NIC', 'phone', 'phone2', 'address', 'area_id', 'route_id', 'latitude', 'longitude', 'location_note', 'advance_balance', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'area_id' => 'integer',
        'route_id' => 'integer',
        'latitude' => 'decimal:7',
        'longitude' => 'decimal:7',
        'advance_balance' => 'decimal:2',
        // Computed by CustomerController::query(): credit sale or HP agreement exists.
        'nic_locked' => 'boolean',
        // Computed by CustomerController::query(): a linked guarantor record exists.
        'is_guarantor' => 'boolean',
    ];

    /**
     * Store valid mobile numbers as 07XXXXXXXX so SMS always reaches them.
     */
    public function setPhoneAttribute(?string $value): void
    {
        $normalised = NotifyLkClient::normalisePhone($value);
        $this->attributes['phone'] = $normalised ? '0'.substr($normalised, 2) : ($value === '' ? null : $value);
    }

    public function area()
    {
        return $this->belongsTo(MArea::class, 'area_id');
    }

    public function route()
    {
        return $this->belongsTo(MRoute::class, 'route_id');
    }

    public function invoices()
    {
        return $this->hasMany(TInvoiceSum::class, 'customer_code', 'Code');
    }

    public function advances()
    {
        return $this->hasMany(TAdvancCusPayment::class, 'customer_code', 'Code');
    }

    public function payments()
    {
        return $this->hasMany(TCustomerPayment::class, 'customer_code', 'Code');
    }

    public function hpAgreements()
    {
        return $this->hasMany(THirePurchaseSum::class, 'customer_code', 'Code');
    }

    /**
     * Advance this customer can spend in one branch: the unspent advance receipts taken there.
     * Customers are shared by every branch, but an advance is cash held by the branch that took it.
     * advance_balance on the customer row is the total across all branches.
     */
    public function advanceBalanceIn(string $bc): float
    {
        return round((float) TAdvancCusPayment::query()
            ->where('customer_code', $this->Code)
            ->where('BC', $bc)
            ->where('remaining_amount', '>', 0)
            ->sum('remaining_amount'), 2);
    }

    /**
     * Unspent advance per branch for many customers at once, keyed by customer code.
     *
     * @param  iterable<int, string>  $codes
     * @return array<string, float>
     */
    public static function advanceBalancesIn(string|array $bc, iterable $codes): array
    {
        return TAdvancCusPayment::query()
            ->whereIn('BC', (array) $bc)
            ->whereIn('customer_code', collect($codes)->filter()->unique()->values())
            ->where('remaining_amount', '>', 0)
            ->groupBy('customer_code')
            ->selectRaw('customer_code, SUM(remaining_amount) as balance')
            ->pluck('balance', 'customer_code')
            ->map(fn ($balance) => round((float) $balance, 2))
            ->all();
    }
}
