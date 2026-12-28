<?php

namespace App\Services;

use App\Models\MonthlySnapshot;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Monthly opening position ("one-shot dashboard").
 *
 * On the 1st of each month the opening balances of a branch are frozen into
 * monthly_snapshots. The dashboard then compares that opening position with
 * the live (or month-end) position and the money that moved during the month.
 */
class MonthlySnapshotService
{
    /** GL accounts treated as liquid money for the movement summary. */
    private const LIQUID_ACCOUNTS = [AccountingService::CASH, AccountingService::BANK];

    public function __construct(
        private readonly StockService $stockService,
        private readonly BankBalanceService $bankBalanceService,
    ) {
    }

    public static function periodStart(?string $period = null): Carbon
    {
        return ($period ? Carbon::createFromFormat('Y-m', substr($period, 0, 7)) : now())
            ->startOfMonth()
            ->startOfDay();
    }

    /** Branch codes that have a chart of accounts (i.e. are set up for trading). */
    public function branches(): array
    {
        // The chart is shared, so branches come from the branch list plus any branch with ledger postings.
        return DB::table('branch_dels')->pluck('bccode')
            ->merge(DB::table('t_account_trans')->distinct()->pluck('BC'))
            ->filter()->unique()->sort()->values()->all();
    }

    public function snapshot(string $bc, Carbon $period, ?User $user = null): MonthlySnapshot
    {
        $data = $this->build($bc, $period);

        return MonthlySnapshot::updateOrCreate(
            ['BC' => $bc, 'period' => $period->toDateString()],
            [
                'cash_in_hand' => $data['cash_in_hand'],
                'bank_total' => $data['bank_total'],
                'cheques_in_hand' => $data['cheques_in_hand'],
                'stock_value' => $data['stock_value'],
                'hp_due_month' => $data['hp']['due_month'],
                'hp_overdue_carried' => $data['hp']['overdue_carried'],
                'credit_outstanding' => $data['credit']['outstanding'],
                'last_month_expenses' => $data['last_month']['expenses_total'],
                'last_month_supplier_cheques' => $data['last_month']['supplier_cheques_total'],
                'payload' => $data,
                'generated_at' => now(),
                'generated_by' => $user?->id,
            ]
        );
    }

    /** Existing snapshot for the period, generated on demand when missing. */
    public function findOrCreate(string $bc, Carbon $period, ?User $user = null): MonthlySnapshot
    {
        return MonthlySnapshot::query()
            ->where('BC', $bc)
            ->whereDateIndexed('period', $period->toDateString())
            ->first()
            ?? $this->snapshot($bc, $period, $user);
    }

    /**
     * Opening figures as at the start of $period (everything dated before the 1st).
     */
    public function build(string $bc, Carbon $period): array
    {
        $asOf = $period->copy()->subDay()->toDateString();
        $monthStart = $period->toDateString();
        $monthEnd = $period->copy()->endOfMonth()->toDateString();
        $prevStart = $period->copy()->subMonthNoOverflow()->startOfMonth()->toDateString();
        $prevEnd = $asOf;

        $banks = $this->bankBalanceService->balances($bc, $asOf);

        $hpDue = $this->hpUnpaid($bc, $monthStart, $monthEnd);
        $hpOverdue = $this->hpUnpaid($bc, null, $asOf);

        $expenses = $this->expensesByCategory($bc, $prevStart, $prevEnd);
        $lastMonthCheques = $this->supplierCheques($bc, $prevStart, $prevEnd);
        $dueCheques = $this->supplierCheques($bc, $monthStart, $monthEnd, pendingOnly: true);

        return [
            'as_of' => $asOf,
            'period' => $monthStart,
            // Stock / HP / credit balances are read as they stand on this day.
            'captured_on' => today()->toDateString(),
            'cash_in_hand' => $this->bankBalanceService->glBalance($bc, AccountingService::CASH, $asOf),
            'bank_total' => $banks['gl_total'],
            'banks' => $banks,
            'cheques_in_hand' => $this->bankBalanceService->glBalance($bc, AccountingService::CHEQUES_IN_HAND, $asOf),
            'stock_value' => (float) $this->stockService->stockValueSummary($bc)['stock_value'],
            'hp' => [
                'due_month' => $hpDue['amount'],
                'due_month_count' => $hpDue['count'],
                'overdue_carried' => $hpOverdue['amount'],
                'overdue_carried_count' => $hpOverdue['count'],
            ],
            'credit' => [
                'outstanding' => $this->creditOutstanding($bc),
            ],
            'last_month' => [
                'from' => $prevStart,
                'to' => $prevEnd,
                'expenses' => $expenses['rows'],
                'expenses_total' => $expenses['total'],
                'supplier_cheques' => $lastMonthCheques['rows'],
                'supplier_cheques_total' => $lastMonthCheques['total'],
                'supplier_cheques_by_status' => $lastMonthCheques['by_status'],
            ],
            'supplier_cheques_due' => $dueCheques,
        ];
    }

    /**
     * Opening snapshot + current (or month-end) position + month movements.
     */
    public function dashboard(string $bc, Carbon $period, ?User $user = null): array
    {
        $snapshot = $this->findOrCreate($bc, $period, $user);
        $opening = $snapshot->payload ?? $this->build($bc, $period);

        $monthStart = $period->toDateString();
        $monthEnd = $period->copy()->endOfMonth()->toDateString();
        $isCurrent = $period->isSameMonth(now());
        $asOf = $isCurrent ? today()->toDateString() : $monthEnd;

        // Stock and credit balances only exist as current values. For a past
        // month use the next month's opening snapshot as its closing value.
        $nextSnapshot = $isCurrent ? null : MonthlySnapshot::query()
            ->where('BC', $bc)
            ->whereDateIndexed('period', $period->copy()->addMonthNoOverflow()->toDateString())
            ->first();

        $banks = $this->bankBalanceService->balances($bc, $asOf);
        $openingBanks = collect($opening['banks']['accounts'] ?? [])->keyBy('id');

        $bankRows = collect($banks['accounts'])->map(function (array $row) use ($openingBanks) {
            $open = (float) ($openingBanks->get($row['id'])['balance'] ?? 0);

            return $row + ['opening' => $open, 'current' => $row['balance'], 'change' => round($row['balance'] - $open, 2)];
        })->values()->all();

        $hpCollected = $this->hpCollected($bc, $monthStart, $asOf);
        $hpRemaining = $this->hpUnpaid($bc, $monthStart, $monthEnd);
        $creditCollected = round((float) DB::table('t_customer_payments')
            ->where('BC', $bc)
            ->whereDateIndexed('Payment_date', '>=', $monthStart)
            ->whereDateIndexed('Payment_date', '<=', $asOf)
            ->sum('Payment_Amount'), 2);

        $current = [
            'as_of' => $asOf,
            'cash_in_hand' => $this->bankBalanceService->glBalance($bc, AccountingService::CASH, $asOf),
            'bank_total' => $banks['gl_total'],
            'cheques_in_hand' => $this->bankBalanceService->glBalance($bc, AccountingService::CHEQUES_IN_HAND, $asOf),
            'stock_value' => $isCurrent
                ? (float) $this->stockService->stockValueSummary($bc)['stock_value']
                : ($nextSnapshot?->stock_value),
            'credit_outstanding' => $isCurrent ? $this->creditOutstanding($bc) : ($nextSnapshot?->credit_outstanding),
        ];

        $expensesMtd = $this->expensesByCategory($bc, $monthStart, $asOf);

        return [
            'branch' => $bc,
            'period' => $period->format('Y-m'),
            'is_current' => $isCurrent,
            'snapshot' => [
                'id' => $snapshot->id,
                'generated_at' => $snapshot->generated_at?->toIso8601String(),
                'generated_by' => $snapshot->generatedBy?->username,
                'auto' => $snapshot->generated_by === null,
            ],
            'opening' => $opening,
            'current' => $current,
            'banks' => [
                'accounts' => $bankRows,
                'unallocated_opening' => (float) ($opening['banks']['unallocated'] ?? 0),
                'unallocated_current' => $banks['unallocated'],
                'opening_total' => (float) ($opening['bank_total'] ?? 0),
                'current_total' => $banks['gl_total'],
            ],
            'collections' => [
                'hp' => [
                    'expected' => (float) ($opening['hp']['due_month'] ?? 0),
                    'expected_count' => (int) ($opening['hp']['due_month_count'] ?? 0),
                    'overdue_carried' => (float) ($opening['hp']['overdue_carried'] ?? 0),
                    'collected' => $hpCollected,
                    'remaining_due_month' => $hpRemaining['amount'],
                    'remaining_count' => $hpRemaining['count'],
                ],
                'credit' => [
                    'opening_outstanding' => (float) ($opening['credit']['outstanding'] ?? 0),
                    'collected' => $creditCollected,
                    'current_outstanding' => $current['credit_outstanding'],
                    'new_credit_sales' => $this->newCreditSales($bc, $monthStart, $asOf),
                ],
            ],
            'expenses' => [
                'last_month' => $opening['last_month'] ?? null,
                'this_month' => $expensesMtd['rows'],
                'this_month_total' => $expensesMtd['total'],
                'supplier_cheques_due' => $opening['supplier_cheques_due'] ?? null,
                'supplier_cheques_this_month' => $this->supplierCheques($bc, $monthStart, $monthEnd),
                'carried_cheques' => $this->carriedCheques($opening),
            ],
            'sales' => [
                'invoice_sales' => round((float) DB::table('t_invoice_sums')
                    ->where('BC', $bc)
                    ->where('is_opening', false)
                    ->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'cancelled'))
                    ->whereDateIndexed('Invoice_date', '>=', $monthStart)
                    ->whereDateIndexed('Invoice_date', '<=', $asOf)
                    ->sum('Net_Amount'), 2),
                'hp_sales' => round((float) DB::table('t_hire_purchase_sums')
                    ->where('BC', $bc)
                    ->where(fn ($w) => $w->whereNull('is_opening')->orWhere('is_opening', false))
                    ->whereDateIndexed('invoice_date', '>=', $monthStart)
                    ->whereDateIndexed('invoice_date', '<=', $asOf)
                    ->sum('net_amount'), 2),
            ],
            'movements' => $this->liquidMovements($bc, $monthStart, $asOf),
        ];
    }

    /** Periods that already have a snapshot for the branch, newest first. */
    public function periods(string $bc): array
    {
        return MonthlySnapshot::query()
            ->where('BC', $bc)
            ->orderByDesc('period')
            ->get(['period', 'generated_at'])
            ->map(fn (MonthlySnapshot $s) => [
                'period' => $s->period->format('Y-m'),
                'generated_at' => $s->generated_at?->toIso8601String(),
            ])
            ->values()
            ->all();
    }

    /**
     * Supplier cheques from earlier months that were still pending when the
     * snapshot was taken: they are money expected to leave the bank this month.
     */
    private function carriedCheques(array $opening): array
    {
        $pending = collect($opening['last_month']['supplier_cheques'] ?? [])->where('status', 'pending');
        $now = DB::table('t_sup_cheques')
            ->whereIn('id', $pending->pluck('id')->all() ?: [0])
            ->pluck('status', 'id');

        $amountWhere = fn (string $status) => round((float) $pending
            ->filter(fn ($row) => ($now[$row['id']] ?? 'pending') === $status)
            ->sum('amount'), 2);

        return [
            'expected' => round((float) $pending->sum('amount'), 2),
            'count' => $pending->count(),
            'passed' => $amountWhere('passed'),
            'returned' => $amountWhere('returned'),
            'pending' => $amountWhere('pending'),
        ];
    }

    private function hpUnpaid(string $bc, ?string $from, string $to): array
    {
        $row = DB::table('t_instalments as i')
            ->join('t_hire_purchase_sums as h', 'h.invoice_no', '=', 'i.invoice_no')
            ->where('i.BC', $bc)
            ->where('h.status', 'active')
            ->whereIn('i.status', ['pending', 'partial'])
            ->where('i.balance_amount', '>', 0)
            ->when($from, fn ($q) => $q->whereDateIndexed('i.instalment_date', '>=', $from))
            ->whereDateIndexed('i.instalment_date', '<=', $to)
            ->selectRaw('COUNT(*) as instalments, COALESCE(SUM(i.balance_amount), 0) as amount')
            ->first();

        return ['amount' => round((float) ($row->amount ?? 0), 2), 'count' => (int) ($row->instalments ?? 0)];
    }

    private function hpCollected(string $bc, string $from, string $to): float
    {
        return round((float) DB::table('t_hp_installment_payments')
            ->where('BC', $bc)
            ->where('status', 'posted')
            ->whereDateIndexed('payment_date', '>=', $from)
            ->whereDateIndexed('payment_date', '<=', $to)
            ->sum('total_amount'), 2);
    }

    private function creditOutstanding(string $bc): float
    {
        return round((float) DB::table('t_invoice_sums')
            ->where('BC', $bc)
            ->where('Credite', '>', 0)
            ->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'cancelled'))
            ->sum('Credite'), 2);
    }

    private function newCreditSales(string $bc, string $from, string $to): float
    {
        // Net amount not settled at the counter = credit given on new invoices.
        return round((float) DB::table('t_invoice_sums')
            ->where('BC', $bc)
            ->where('is_opening', false)
            ->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'cancelled'))
            ->whereDateIndexed('Invoice_date', '>=', $from)
            ->whereDateIndexed('Invoice_date', '<=', $to)
            ->where('Credite', '>', 0)
            ->sum('Credite'), 2);
    }

    private function expensesByCategory(string $bc, string $from, string $to): array
    {
        $rows = DB::table('t_expenses')
            ->where('BC', $bc)
            ->where('status', 'posted')
            ->whereDateIndexed('Expense_date', '>=', $from)
            ->whereDateIndexed('Expense_date', '<=', $to)
            ->groupBy('expense_account_code', 'ExpenseType')
            ->selectRaw('expense_account_code as code, ExpenseType as category, COUNT(*) as entries, SUM(Expense_Amount) as amount')
            ->get()
            ->groupBy(fn ($row) => $row->code ?: $row->category)
            ->map(fn ($group) => [
                'code' => $group->first()->code,
                'category' => $group->first()->category ?: 'Uncategorised',
                'entries' => (int) $group->sum('entries'),
                'amount' => round((float) $group->sum('amount'), 2),
            ])
            ->sortByDesc('amount')
            ->values();

        return ['rows' => $rows->all(), 'total' => round((float) $rows->sum('amount'), 2)];
    }

    private function supplierCheques(string $bc, string $from, string $to, bool $pendingOnly = false): array
    {
        $rows = DB::table('t_sup_cheques')
            ->where('BC', $bc)
            ->whereDateIndexed('release_date', '>=', $from)
            ->whereDateIndexed('release_date', '<=', $to)
            ->when($pendingOnly, fn ($q) => $q->where('status', 'pending'))
            ->orderBy('release_date')
            ->get(['id', 'cheques_no', 'bank', 'release_date', 'amount', 'status', 'realized_date', 'trans_no'])
            ->map(fn ($row) => [
                'id' => $row->id,
                'cheque_no' => $row->cheques_no,
                'bank' => $row->bank,
                'release_date' => substr((string) $row->release_date, 0, 10),
                'amount' => round((float) $row->amount, 2),
                'status' => $row->status,
                'realized_date' => $row->realized_date ? substr((string) $row->realized_date, 0, 10) : null,
                'reference' => $row->trans_no,
            ]);

        return [
            'rows' => $rows->values()->all(),
            'total' => round((float) $rows->sum('amount'), 2),
            'by_status' => $rows->groupBy('status')
                ->map(fn ($g) => ['count' => $g->count(), 'amount' => round((float) $g->sum('amount'), 2)])
                ->all(),
        ];
    }

    /**
     * How cash + bank moved from the opening balance: ledger movements on the
     * liquid accounts grouped by transaction type. Transfers between cash and
     * bank net to zero.
     */
    private function liquidMovements(string $bc, string $from, string $to): array
    {
        $rows = DB::table('t_account_trans')
            ->where('BC', $bc)
            ->whereIn('AccCode', self::LIQUID_ACCOUNTS)
            ->whereDateIndexed('Ddate', '>=', $from)
            ->whereDateIndexed('Ddate', '<=', $to)
            ->groupBy('trance_type')
            ->selectRaw('trance_type, SUM(COALESCE(dr_amount, 0)) as money_in, SUM(COALESCE(cr_amount, 0)) as money_out')
            ->get()
            ->groupBy(fn ($row) => $this->movementLabel((string) $row->trance_type))
            ->map(fn ($group, $label) => [
                'label' => $label,
                'types' => $group->pluck('trance_type')->values()->all(),
                'money_in' => round((float) $group->sum('money_in'), 2),
                'money_out' => round((float) $group->sum('money_out'), 2),
                'net' => round((float) $group->sum('money_in') - (float) $group->sum('money_out'), 2),
            ])
            ->filter(fn ($row) => abs($row['net']) >= 0.01)
            ->sortByDesc('net')
            ->values();

        return [
            'rows' => $rows->all(),
            'money_in' => round((float) $rows->sum('money_in'), 2),
            'money_out' => round((float) $rows->sum('money_out'), 2),
            'net' => round((float) $rows->sum('net'), 2),
        ];
    }

    private function movementLabel(string $type): string
    {
        $known = [
            'SALES_INVOICE' => 'Sales receipts',
            'SALES_INVOICE_RECEIPT' => 'Sales receipts',
            'CUSTOMER_PAYMENT' => 'Credit collections',
            'CUSTOMER_PAYMENT_RECEIPT' => 'Credit collections',
            'CUSTOMER_ADVANCE_RECEIPT' => 'Customer advances',
            'CUSTOMER_CHEQUE_PASS' => 'Customer cheques realised',
            'CUSTOMER_CHEQUE_RETURN' => 'Customer cheques returned',
            'HP_INSTALLMENT' => 'HP collections',
            'HP_INSTALLMENT_CANCEL' => 'HP receipt cancellations',
            'HP_PAYMENT' => 'HP settlements',
            'HP_DOWN_PAYMENT' => 'HP down payments',
            'HP_AGREEMENT' => 'HP down payments',
            'HP_RETURN_REFUND' => 'HP return refunds',
            'PURCHASE' => 'Purchases paid',
            'PURCHASE_PAYMENT' => 'Purchases paid',
            'SUPPLIER_PAYMENT' => 'Supplier payments',
            'SUPPLIER_CHEQUE_PASS' => 'Supplier cheques paid',
            'SUPPLIER_CHEQUE_RETURN' => 'Supplier cheques returned',
            'EXPENSE' => 'Expenses',
            'PAYMENT_VOUCHER' => 'Payment vouchers',
            'BANK_ENTRY' => 'Bank deposits / withdrawals',
            'SERVICE_CUSTOMER_PAYMENT' => 'Service collections',
            'SERVICE_SUPPLIER_PAYMENT' => 'Service supplier payments',
        ];

        // Invoice / agreement edit reversals net out inside the original movement.
        $type = str_replace(DocumentReversalService::TYPE_SUFFIX, '', $type);

        return $known[$type] ?? ucwords(strtolower(str_replace(['_', '-'], ' ', $type)));
    }
}
