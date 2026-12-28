<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

class CashierSession extends Model
{
    public const OPEN = 'open';
    public const CLOSED = 'closed';

    public const HANDOVER_PENDING = 'pending';
    public const HANDOVER_ACCEPTED = 'accepted';
    public const HANDOVER_DAY_CLOSED = 'day_closed';

    protected $table = 'cashier_sessions';
    public $timestamps = false;

    protected $fillable = [
        'session_no', 'BC', 'user_id', 'business_date', 'opened_at',
        'opening_float_expected', 'opening_float_counted', 'opening_variance', 'handover_from_session_id',
        'closed_at', 'expected_cash', 'counted_cash', 'variance',
        'status', 'handover_status', 'opening_notes', 'closing_notes', 'closed_by',
    ];

    protected $casts = [
        'business_date' => 'date:Y-m-d',
        'opened_at' => 'datetime',
        'closed_at' => 'datetime',
        'opening_float_expected' => 'decimal:2',
        'opening_float_counted' => 'decimal:2',
        'opening_variance' => 'decimal:2',
        'expected_cash' => 'decimal:2',
        'counted_cash' => 'decimal:2',
        'variance' => 'decimal:2',
    ];

    public function user()
    {
        return $this->belongsTo(User::class, 'user_id')->select(['id', 'username']);
    }

    public function closedByUser()
    {
        return $this->belongsTo(User::class, 'closed_by')->select(['id', 'username']);
    }

    public function handoverFrom()
    {
        return $this->belongsTo(self::class, 'handover_from_session_id');
    }

    public function scopeOpen(Builder $query): Builder
    {
        return $query->where('status', self::OPEN);
    }

    public function scopeForBranch(Builder $query, string $bc): Builder
    {
        return $query->where('BC', $bc);
    }
}
