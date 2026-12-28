<?php

namespace App\Services;

use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Read-only figures for the HP dashboard tab: portfolio, arrears (with ageing),
 * upcoming dues, and period activity (new agreements, collections, due vs collected).
 */
class HPDashboardService
{
    private const AGEING_BUCKETS = [
        ['key' => '1_30', 'label' => '1–30 days', 'min' => 1, 'max' => 30],
        ['key' => '31_60', 'label' => '31–60 days', 'min' => 31, 'max' => 60],
        ['key' => '61_90', 'label' => '61–90 days', 'min' => 61, 'max' => 90],
        ['key' => '90_plus', 'label' => 'Over 90 days', 'min' => 91, 'max' => null],
    ];

    public function build(string|array $branch, string $from, string $to): array
    {
        $branch = (array) $branch;
        $today = Carbon::today();

        return [
            'period' => compact('from', 'to'),
            'as_of' => $today->toDateString(),
            'portfolio' => $this->portfolio($branch),
            'arrears' => $this->arrears($branch, $today),
            'due' => $this->upcoming($branch, $today),
            'activity' => $this->activity($branch, $from, $to),
            'daily' => $this->daily($branch, $from, $to),
            'schemes' => $this->schemes($branch),
        ];
    }

    private function portfolio(array $branch): array
    {
        $byStatus = DB::table('t_hire_purchase_sums')
            ->whereIn('BC', $branch)
            ->selectRaw('status, COUNT(*) as agreements, SUM(contract_amount) as contract, SUM(paid_amount) as paid, SUM(outstanding_amount) as outstanding')
            ->groupBy('status')
            ->get()
            ->keyBy('status');

        $active = $byStatus->get('active');

        return [
            'active_agreements' => (int) ($active->agreements ?? 0),
            'active_contract_value' => round((float) ($active->contract ?? 0), 2),
            'active_paid' => round((float) ($active->paid ?? 0), 2),
            'active_outstanding' => round((float) ($active->outstanding ?? 0), 2),
            'status_counts' => collect(['active', 'completed', 'converted', 'returned', 'seized', 'rescheduled'])
                ->map(fn (string $status) => [
                    'status' => $status,
                    'agreements' => (int) ($byStatus->get($status)->agreements ?? 0),
                ])
                ->values()
                ->all(),
        ];
    }

    private function arrears(array $branch, Carbon $today): array
    {
        $overdue = DB::table('t_instalments as i')
            ->join('t_hire_purchase_sums as h', fn ($join) => $join->on('h.invoice_no', '=', 'i.invoice_no')->on('h.BC', '=', 'i.BC'))
            ->whereIn('i.BC', $branch)
            ->where('h.status', 'active')
            ->whereIn('i.status', ['pending', 'partial'])
            ->where('i.balance_amount', '>', 0)
            ->whereDateIndexed('i.instalment_date', '<', $today->toDateString())
            ->get([
                'i.invoice_no',
                'i.instalment_date',
                'i.balance_amount',
                'h.id',
                'h.agreement_no',
                'h.customer_code',
                'h.customer_name',
                'h.customer_phone',
                'h.outstanding_amount',
                'h.schema_type',
            ])
            // By agreement id: invoice numbers repeat across branches.
            ->groupBy('id');

        $agreements = $overdue->map(function (Collection $rows) use ($today) {
            $first = $rows->first();
            $oldest = $rows->min(fn ($row) => substr((string) $row->instalment_date, 0, 10));

            return [
                'id' => (int) $first->id,
                'invoice_no' => $first->invoice_no,
                'agreement_no' => $first->agreement_no ?: $first->invoice_no,
                'customer_code' => $first->customer_code,
                'customer_name' => $first->customer_name,
                'customer_phone' => $first->customer_phone,
                'schema_type' => $first->schema_type,
                'overdue_instalments' => $rows->count(),
                'arrears_amount' => round((float) $rows->sum('balance_amount'), 2),
                'outstanding_amount' => round((float) $first->outstanding_amount, 2),
                'oldest_due_date' => $oldest,
                'days_overdue' => (int) Carbon::parse($oldest)->diffInDays($today),
            ];
        })->values();

        $buckets = collect(self::AGEING_BUCKETS)->map(function (array $bucket) use ($agreements) {
            $inBucket = $agreements->filter(fn (array $row) => $row['days_overdue'] >= $bucket['min']
                && ($bucket['max'] === null || $row['days_overdue'] <= $bucket['max']));

            return [
                'key' => $bucket['key'],
                'label' => $bucket['label'],
                'agreements' => $inBucket->count(),
                'amount' => round((float) $inBucket->sum('arrears_amount'), 2),
            ];
        })->values();

        $activeOutstanding = (float) DB::table('t_hire_purchase_sums')
            ->whereIn('BC', $branch)->where('status', 'active')->sum('outstanding_amount');
        $atRisk = (float) $agreements->sum('outstanding_amount');

        return [
            'amount' => round((float) $agreements->sum('arrears_amount'), 2),
            'agreements' => $agreements->count(),
            'instalments' => (int) $agreements->sum('overdue_instalments'),
            'outstanding_at_risk' => round($atRisk, 2),
            // Portfolio at risk: share of the active outstanding sitting on agreements in arrears.
            'portfolio_at_risk_percent' => $activeOutstanding > 0 ? round($atRisk / $activeOutstanding * 100, 1) : null,
            'ageing' => $buckets->all(),
            'top' => $agreements->sortByDesc('arrears_amount')->take(10)->values()->all(),
        ];
    }

    private function upcoming(array $branch, Carbon $today): array
    {
        $window = fn (string $start, string $end) => DB::table('t_instalments as i')
            ->join('t_hire_purchase_sums as h', fn ($join) => $join->on('h.invoice_no', '=', 'i.invoice_no')->on('h.BC', '=', 'i.BC'))
            ->whereIn('i.BC', $branch)
            ->where('h.status', 'active')
            ->whereIn('i.status', ['pending', 'partial'])
            ->where('i.balance_amount', '>', 0)
            ->whereDateIndexed('i.instalment_date', '>=', $start)
            ->whereDateIndexed('i.instalment_date', '<=', $end)
            ->selectRaw('COUNT(*) as instalments, COALESCE(SUM(i.balance_amount), 0) as amount')
            ->first();

        $todayRow = $window($today->toDateString(), $today->toDateString());
        $weekRow = $window($today->copy()->addDay()->toDateString(), $today->copy()->addDays(7)->toDateString());
        $monthRow = $window($today->copy()->addDay()->toDateString(), $today->copy()->addDays(30)->toDateString());

        $shape = fn ($row) => [
            'instalments' => (int) ($row->instalments ?? 0),
            'amount' => round((float) ($row->amount ?? 0), 2),
        ];

        return [
            'today' => $shape($todayRow),
            'next_7_days' => $shape($weekRow),
            'next_30_days' => $shape($monthRow),
        ];
    }

    private function activity(array $branch, string $from, string $to): array
    {
        $agreements = DB::table('t_hire_purchase_sums')
            ->whereIn('BC', $branch)
            ->whereBetween('invoice_date', [$from, $to])
            ->selectRaw('COUNT(*) as agreements, COALESCE(SUM(net_amount), 0) as value, COALESCE(SUM(down_payment), 0) as down_payments, COALESCE(SUM(document_charge), 0) as document_charges')
            ->first();

        $payments = DB::table('t_hp_installment_payments')
            ->whereIn('BC', $branch)
            ->where('status', 'posted')
            ->whereBetween('payment_date', [$from, $to])
            ->selectRaw('COUNT(*) as payments, COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(principal_amount), 0) as principal, COALESCE(SUM(penalty_amount), 0) as penalty, COALESCE(SUM(discount_amount), 0) as discount')
            ->first();

        $dueInPeriod = (float) DB::table('t_instalments as i')
            ->join('t_hire_purchase_sums as h', fn ($join) => $join->on('h.invoice_no', '=', 'i.invoice_no')->on('h.BC', '=', 'i.BC'))
            ->whereIn('i.BC', $branch)
            ->whereNotIn('h.status', ['returned', 'seized', 'rescheduled'])
            ->whereDateIndexed('i.instalment_date', '>=', $from)
            ->whereDateIndexed('i.instalment_date', '<=', $to)
            ->sum('i.instalment_amount');

        $collected = (float) $payments->total;

        return [
            'new_agreements' => (int) $agreements->agreements,
            'new_agreement_value' => round((float) $agreements->value, 2),
            'down_payments' => round((float) $agreements->down_payments, 2),
            'document_charges' => round((float) $agreements->document_charges, 2),
            'payments' => (int) $payments->payments,
            'collections' => round($collected, 2),
            'principal_collected' => round((float) $payments->principal, 2),
            'penalty_collected' => round((float) $payments->penalty, 2),
            'discounts' => round((float) $payments->discount, 2),
            'due_in_period' => round($dueInPeriod, 2),
            'collection_rate_percent' => $dueInPeriod > 0 ? round($collected / $dueInPeriod * 100, 1) : null,
        ];
    }

    private function daily(array $branch, string $from, string $to): array
    {
        $due = DB::table('t_instalments as i')
            ->join('t_hire_purchase_sums as h', fn ($join) => $join->on('h.invoice_no', '=', 'i.invoice_no')->on('h.BC', '=', 'i.BC'))
            ->whereIn('i.BC', $branch)
            ->whereNotIn('h.status', ['returned', 'seized', 'rescheduled'])
            ->whereDateIndexed('i.instalment_date', '>=', $from)
            ->whereDateIndexed('i.instalment_date', '<=', $to)
            ->selectRaw('i.instalment_date as day, SUM(i.instalment_amount) as total')
            ->groupBy('i.instalment_date')
            ->get();

        $collected = DB::table('t_hp_installment_payments')
            ->whereIn('BC', $branch)
            ->where('status', 'posted')
            ->whereBetween('payment_date', [$from, $to])
            ->selectRaw('payment_date as day, SUM(total_amount) as total')
            ->groupBy('payment_date')
            ->get();

        $points = fn (Collection $rows) => $rows
            ->map(fn ($row) => ['date' => substr((string) $row->day, 0, 10), 'total' => round((float) $row->total, 2)])
            ->values()
            ->all();

        return [
            'due' => $points($due),
            'collected' => $points($collected),
        ];
    }

    private function schemes(array $branch): array
    {
        return DB::table('t_hire_purchase_sums')
            ->whereIn('BC', $branch)
            ->where('status', 'active')
            ->selectRaw('schema_type, COUNT(*) as agreements, SUM(outstanding_amount) as outstanding')
            ->groupBy('schema_type')
            ->orderByDesc('outstanding')
            ->get()
            ->map(fn ($row) => [
                'schema_type' => $row->schema_type,
                'agreements' => (int) $row->agreements,
                'outstanding' => round((float) $row->outstanding, 2),
            ])
            ->all();
    }
}
