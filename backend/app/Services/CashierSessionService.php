<?php

namespace App\Services;

use App\Models\CashierSession;
use App\Models\DayEndBalance;
use App\Models\User;
use App\Support\CodeSequence;
use App\Support\DayEnd;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Cashier sessions (shifts). A cashier opens a session by counting the float handed over by
 * the previous cashier, cash ledger lines they post are tagged to it, and closing it records
 * expected vs counted cash and hands the float over to the next cashier.
 */
class CashierSessionService
{
    public const MODULE = 'cashier-sessions';

    /** Ledger labels for the closing breakdown, keyed by t_account_trans.trance_type. */
    private const TYPE_LABELS = [
        'SALES_INVOICE' => 'Sales invoices',
        'CUSTOMER_ADVANCE_RECEIPT' => 'Customer advance receipts',
        'HP_AGREEMENT' => 'HP agreements / down payments',
        'HP_INSTALLMENT' => 'HP installments',
        'HP_INSTALLMENT_CANCEL' => 'HP installment cancellations',
        'HP_RETURN_REFUND' => 'HP return refunds',
        'SERVICE_INVOICE' => 'Service invoices',
        'SERVICE_CUSTOMER_PAYMENT' => 'Service payments',
        'SERVICE_SUPPLIER_PAYMENT' => 'Service supplier payments',
        'EXPENSE' => 'Expenses',
        'PAYMENT_VOUCHER' => 'Payment vouchers',
        'SUPPLIER_PAYMENT' => 'Supplier payments',
    ];

    /** Users who take cash must work inside an open session. Admins and managers are not forced. */
    public static function requiresSession(User $user): bool
    {
        if ($user->isDeveloper() || $user->isSuperAdmin()) {
            return false;
        }

        return $user->canAccessModule(self::MODULE, 'can_create');
    }

    public static function currentFor(User $user): ?CashierSession
    {
        return CashierSession::query()
            ->open()
            ->where('user_id', $user->id)
            ->where('BC', $user->BC)
            ->latest('id')
            ->first();
    }

    /**
     * The session id a ledger line should carry. Only cash-account lines are tagged; a user who
     * must work in a session cannot post cash without one.
     */
    public static function sessionIdForLedgerLine(User $user, string $accountCode): ?int
    {
        if ($accountCode !== AccountingService::CASH) {
            return null;
        }

        $session = self::currentFor($user);
        if (! $session && self::requiresSession($user)) {
            throw ValidationException::withMessages([
                'cashier_session' => 'Open your cashier session before taking or paying cash.',
            ]);
        }

        return $session?->id;
    }

    public function pendingHandover(string $bc): ?CashierSession
    {
        return CashierSession::query()
            ->forBranch($bc)
            ->where('status', CashierSession::CLOSED)
            ->where('handover_status', CashierSession::HANDOVER_PENDING)
            ->with('user')
            ->latest('closed_at')
            ->latest('id')
            ->first();
    }

    /** What the next cashier should find in the drawer, and where it came from. */
    public function openingFloat(string $bc): array
    {
        $handover = $this->pendingHandover($bc);
        if ($handover) {
            return [
                'amount' => (float) $handover->counted_cash,
                'source' => 'handover',
                'session' => $handover,
            ];
        }

        $lastClose = DayEndBalance::query()->where('BC', $bc)->orderByDesc('close_date')->first();

        return [
            'amount' => (float) ($lastClose?->counted_cash ?? 0),
            'source' => $lastClose ? 'day_close' : 'none',
            'close_date' => $lastClose?->close_date?->format('Y-m-d'),
            'session' => null,
        ];
    }

    public function current(User $user): array
    {
        $session = self::currentFor($user);

        return [
            'required' => self::requiresSession($user),
            'session' => $session ? $this->present($session) : null,
            'opening_float' => $session ? null : $this->openingFloat($user->BC),
            'business_date' => Carbon::today()->format('Y-m-d'),
            'day_closed' => DayEnd::isClosed($user->BC, Carbon::today()->format('Y-m-d')),
        ];
    }

    public function open(User $user, float $counted, ?string $notes): CashierSession
    {
        return DB::transaction(function () use ($user, $counted, $notes) {
            // Serialise opens in this branch so two cashiers cannot accept the same handover.
            DB::table('cashier_sessions')->where('BC', $user->BC)->lockForUpdate()->get(['id']);

            if (self::currentFor($user)) {
                throw ValidationException::withMessages(['cashier_session' => 'You already have an open cashier session.']);
            }

            $today = Carbon::today()->format('Y-m-d');
            if (DayEnd::isClosed($user->BC, $today)) {
                throw ValidationException::withMessages([
                    'cashier_session' => "The business day {$today} is already closed. A new session cannot be opened.",
                ]);
            }

            $float = $this->openingFloat($user->BC);
            $expected = round((float) $float['amount'], 2);
            $counted = round($counted, 2);
            $variance = round($counted - $expected, 2);

            if (abs($variance) > 0.009 && trim((string) $notes) === '') {
                throw ValidationException::withMessages([
                    'notes' => 'The counted float differs from the handed-over amount. Add a note explaining the difference.',
                ]);
            }

            /** @var CashierSession|null $handover */
            $handover = $float['session'];
            if ($handover) {
                $handover->update(['handover_status' => CashierSession::HANDOVER_ACCEPTED]);
            }

            return CashierSession::create([
                'session_no' => CodeSequence::next(CashierSession::class, 'session_no', 'CS'.$user->BC.'-', 6),
                'BC' => $user->BC,
                'user_id' => $user->id,
                'business_date' => $today,
                'opened_at' => now(),
                'opening_float_expected' => $expected,
                'opening_float_counted' => $counted,
                'opening_variance' => $variance,
                'handover_from_session_id' => $handover?->id,
                'status' => CashierSession::OPEN,
                'opening_notes' => $notes,
            ]);
        });
    }

    public function close(CashierSession $session, User $user, float $counted, ?string $notes): CashierSession
    {
        return DB::transaction(function () use ($session, $user, $counted, $notes) {
            $session = CashierSession::query()->lockForUpdate()->findOrFail($session->id);

            if ($session->BC !== $user->BC) {
                abort(404);
            }
            if ($session->status !== CashierSession::OPEN) {
                throw ValidationException::withMessages(['cashier_session' => 'This cashier session is already closed.']);
            }
            $isOwner = (int) $session->user_id === (int) $user->id;
            if (! $isOwner && ! $user->canAccessModule(self::MODULE, 'can_update')) {
                throw ValidationException::withMessages(['cashier_session' => 'Only the cashier or a manager can close this session.']);
            }

            $expected = $this->expectedCash($session);
            $counted = round($counted, 2);
            $variance = round($counted - $expected, 2);

            if (abs($variance) > 0.009 && trim((string) $notes) === '') {
                throw ValidationException::withMessages([
                    'notes' => 'Counted cash differs from expected cash. Add a note explaining the difference.',
                ]);
            }

            $session->update([
                'closed_at' => now(),
                'expected_cash' => $expected,
                'counted_cash' => $counted,
                'variance' => $variance,
                'status' => CashierSession::CLOSED,
                'handover_status' => CashierSession::HANDOVER_PENDING,
                'closing_notes' => $notes,
                'closed_by' => $user->id,
            ]);

            return $session->fresh(['user', 'closedByUser']);
        });
    }

    public function expectedCash(CashierSession $session): float
    {
        return round((float) $session->opening_float_counted + $this->cashMovement($session), 2);
    }

    private function cashMovement(CashierSession $session): float
    {
        return (float) DB::table('t_account_trans')
            ->where('cashier_session_id', $session->id)
            ->where('AccCode', AccountingService::CASH)
            ->selectRaw('COALESCE(SUM(dr_amount - cr_amount), 0) AS net')
            ->value('net');
    }

    /** Session with live cash totals, by ledger transaction type. */
    public function present(CashierSession $session): array
    {
        $session->loadMissing(['user', 'closedByUser', 'handoverFrom.user']);

        $rows = DB::table('t_account_trans')
            ->where('cashier_session_id', $session->id)
            ->where('AccCode', AccountingService::CASH)
            ->groupBy('trance_type')
            ->selectRaw('trance_type, SUM(dr_amount) AS cash_in, SUM(cr_amount) AS cash_out, COUNT(DISTINCT trance_no) AS documents')
            ->orderBy('trance_type')
            ->get();

        $breakdown = $rows->map(fn ($row) => [
            'type' => $row->trance_type,
            'label' => self::TYPE_LABELS[$row->trance_type] ?? ucwords(strtolower(str_replace('_', ' ', (string) $row->trance_type))),
            'cash_in' => round((float) $row->cash_in, 2),
            'cash_out' => round((float) $row->cash_out, 2),
            'documents' => (int) $row->documents,
        ])->values();

        $cashIn = round($breakdown->sum('cash_in'), 2);
        $cashOut = round($breakdown->sum('cash_out'), 2);
        $expected = $session->status === CashierSession::OPEN
            ? round((float) $session->opening_float_counted + $cashIn - $cashOut, 2)
            : (float) $session->expected_cash;

        return $session->toArray() + [
            'cash_in' => $cashIn,
            'cash_out' => $cashOut,
            'live_expected_cash' => $expected,
            'breakdown' => $breakdown,
        ];
    }

    public function sessionsForDate(string $bc, string $date): array
    {
        return CashierSession::query()
            ->forBranch($bc)
            ->whereDateIndexed('business_date', $date)
            ->with('user')
            ->orderBy('opened_at')
            ->get()
            ->map(fn (CashierSession $session) => $this->present($session))
            ->all();
    }

    /** Open sessions on or before a date: they block the business day close. */
    public function openSessionsUpTo(string $bc, string $date)
    {
        return CashierSession::query()
            ->forBranch($bc)
            ->open()
            ->whereDateIndexed('business_date', '<=', $date)
            ->with('user')
            ->get();
    }

    public function assertCanCloseDay(string $bc, string $date): void
    {
        $open = $this->openSessionsUpTo($bc, $date);
        if ($open->isEmpty()) {
            return;
        }

        $names = $open->map(fn (CashierSession $s) => $s->user?->username ?? "user #{$s->user_id}")->unique()->implode(', ');

        throw ValidationException::withMessages([
            'cashier_session' => "Close every cashier session before closing the business day. Still open: {$names}.",
        ]);
    }

    /** Called when the business day closes: the drawer float now belongs to the day close. */
    public function settleHandovers(string $bc): void
    {
        CashierSession::query()
            ->forBranch($bc)
            ->where('handover_status', CashierSession::HANDOVER_PENDING)
            ->update(['handover_status' => CashierSession::HANDOVER_DAY_CLOSED]);
    }
}
