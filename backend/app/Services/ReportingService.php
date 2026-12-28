<?php

namespace App\Services;

use App\Models\Customer;
use App\Models\DayEndBalance;
use App\Models\Item;
use App\Models\MChartofAccount;
use App\Models\SalesTarget;
use App\Models\Supplier;
use App\Models\Store;
use App\Models\TAccountTran;
use App\Models\TItemMovement;
use App\Models\TItemSerialMovement;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ReportingService
{
    /** Branches the read-only reports cover; null = the user's active branch. */
    private ?array $branches = null;

    public function __construct(private readonly StockService $stockService)
    {
    }

    /**
     * A copy of this service whose reports cover the given branches (see App\Support\BranchScope).
     * Day-end, closing and other writes always stay in the user's active branch.
     *
     * @param  array<int, string>  $codes
     */
    public function forBranches(array $codes): static
    {
        $copy = clone $this;
        $copy->branches = array_values($codes);

        return $copy;
    }

    /** @return array<int, string> */
    private function scope(User $user): array
    {
        return $this->branches ?: [$user->BC];
    }

    public function options(User $user): array
    {
        return [
            'stores' => Store::query()
                ->whereIn('BC', $this->scope($user))
                ->orderBy('name')
                ->get(['id', 'name', 'location']),
            'items' => Item::query()
                ->orderBy('item_code')
                ->get(['id', 'item_code', 'item_description', 'is_batch', 'is_serialized']),
            'customers' => Customer::query()
                ->orderBy('name')
                ->get(['id', 'Code', 'name', 'NIC', 'phone']),
            'suppliers' => Supplier::query()
                ->orderBy('name')
                ->get(['id', 'Code', 'name', 'type']),
            'cash_accounts' => MChartofAccount::query()
                ->whereIn('code', [AccountingService::CASH, AccountingService::BANK])
                ->orderBy('code')
                ->get(['id', 'code', 'description']),
        ];
    }

    public function overview(User $user, string $from, string $to): array
    {
        $sales = (float) DB::table('t_invoice_sums')
            ->whereIn('BC', $this->scope($user))
            ->where('is_opening', false)
            ->whereBetween('Invoice_date', [$from, $to])
            ->sum('Net_Amount');
        $purchases = (float) DB::table('t_purchases_sums')
            ->whereIn('BC', $this->scope($user))
            ->where('is_opening', false)
            ->whereBetween('Invoice_date', [$from, $to])
            ->sum('Net_Amount');
        $expenses = (float) DB::table('t_expenses')
            ->whereIn('BC', $this->scope($user))
            ->where('status', 'posted')
            ->whereBetween('Expense_date', [$from, $to])
            ->sum('Expense_Amount');
        $customerCollections = (float) DB::table('t_customer_payments')
            ->whereIn('BC', $this->scope($user))
            ->whereBetween('Payment_date', [$from, $to])
            ->sum('Payment_Amount');
        $hpCollections = (float) DB::table('t_hp_installment_payments')
            ->whereIn('BC', $this->scope($user))
            ->where('status', 'posted')
            ->whereBetween('payment_date', [$from, $to])
            ->sum('total_amount');
        $serviceCollections = (float) DB::table('t_service_customer_payments')
            ->whereIn('BC', $this->scope($user))
            ->whereBetween('payment_date', [$from, $to])
            ->sum('amount');
        $supplierPayments = (float) DB::table('t_supplier_payments')
            ->whereIn('BC', $this->scope($user))
            ->where('status', 'posted')
            ->whereBetween('Payment_date', [$from, $to])
            ->sum('Payment_Amount');
        $hpSales = (float) DB::table('t_hire_purchase_sums')
            ->whereIn('BC', $this->scope($user))
            ->whereBetween('invoice_date', [$from, $to])
            ->sum('net_amount');
        $hpOutstanding = round((float) DB::table('t_hire_purchase_sums')
            ->whereIn('BC', $this->scope($user))->where('status', 'active')->sum('outstanding_amount'), 2);
        $customerReceivables = round((float) DB::table('t_invoice_sums')
            ->whereIn('BC', $this->scope($user))->sum('Credite'), 2);

        $dailySales = DB::table('t_invoice_sums')
            ->selectRaw('Invoice_date as report_date, SUM(Net_Amount) as total')
            ->whereIn('BC', $this->scope($user))
            ->where('is_opening', false)
            ->whereBetween('Invoice_date', [$from, $to])
            ->groupBy('Invoice_date')
            ->orderBy('Invoice_date')
            ->get()
            ->map(fn ($row) => ['date' => $row->report_date, 'total' => round((float) $row->total, 2)]);
        $dailyCollections = collect()
            ->merge($this->dailyTotals('t_customer_payments', 'Payment_date', 'Payment_Amount', $this->scope($user), $from, $to))
            ->merge($this->dailyTotals('t_hp_installment_payments', 'payment_date', 'total_amount', $this->scope($user), $from, $to, true))
            ->merge($this->dailyTotals('t_service_customer_payments', 'payment_date', 'amount', $this->scope($user), $from, $to))
            ->groupBy('date')
            ->map(fn ($rows, $date) => ['date' => $date, 'total' => round((float) $rows->sum('total'), 2)])
            ->sortBy('date')
            ->values();

        $trialBalance = $this->trialBalance($user, $to);
        $assetTotal = collect($trialBalance['accounts'])
            ->where('category', 'Assets')
            ->sum('display_balance');
        $liabilityTotal = collect($trialBalance['accounts'])
            ->where('category', 'Liabilities')
            ->sum('display_balance');

        return [
            'period' => compact('from', 'to'),
            'sales' => round($sales, 2),
            'purchases' => round($purchases, 2),
            'expenses' => round($expenses, 2),
            'customer_collections' => round($customerCollections + $hpCollections + $serviceCollections, 2),
            'hp_collections' => round($hpCollections, 2),
            'supplier_payments' => round($supplierPayments, 2),
            'net_cash_flow' => round(
                $customerCollections + $hpCollections + $serviceCollections - $supplierPayments - $expenses,
                2
            ),
            'hp_sales' => round($hpSales, 2),
            'active_hp_outstanding' => $hpOutstanding,
            'customer_receivables' => $customerReceivables,
            'total_outstanding' => round($hpOutstanding + $customerReceivables, 2),
            'supplier_payables' => round((float) DB::table('t_purchases_sums')
                ->whereIn('BC', $this->scope($user))
                ->sum(DB::raw('CASE WHEN COALESCE(Net_Amount, 0) - COALESCE(paid_amount, 0) - COALESCE(returned_amount, 0) > 0 THEN COALESCE(Net_Amount, 0) - COALESCE(paid_amount, 0) - COALESCE(returned_amount, 0) ELSE 0 END')), 2),
            'assets' => round((float) $assetTotal, 2),
            'liabilities' => round((float) $liabilityTotal, 2),
            'daily_sales' => $dailySales,
            'daily_collections' => $dailyCollections,
            'trial_balance_difference' => $trialBalance['difference'],
        ];
    }

    /**
     * Day-bucketed series for the admin app's Dashboard chart carousel —
     * one call returns everything (sales, purchases, collections, HP
     * installment collections, net cash flow, overdue) for a given range,
     * so the mobile client isn't firing off several requests per swipe.
     *
     * Most series are sparse (only days with activity are present) to match
     * the existing `overview()` convention — the caller is expected to
     * zero-fill gaps when bucketing for a chart, same as it already does
     * with mock data. `daily_overdue` is the one exception: it's a running
     * balance-as-of-that-day snapshot, not a daily sum, so it's naturally
     * dense (one entry per day in range).
     */
    public function dashboardCharts(User $user, string $from, string $to): array
    {
        $dailySales = DB::table('t_invoice_sums')
            ->selectRaw('Invoice_date as report_date, SUM(Net_Amount) as total, COUNT(*) as record_count')
            ->whereIn('BC', $this->scope($user))
            ->where('is_opening', false)
            ->whereBetween('Invoice_date', [$from, $to])
            ->groupBy('Invoice_date')
            ->orderBy('Invoice_date')
            ->get()
            ->map(fn ($row) => ['date' => $row->report_date, 'total' => round((float) $row->total, 2), 'count' => (int) $row->record_count])
            ->values();

        $dailyPurchases = DB::table('t_purchases_sums')
            ->selectRaw('Invoice_date as report_date, SUM(Net_Amount) as total, COUNT(*) as record_count')
            ->whereIn('BC', $this->scope($user))
            ->where('is_opening', false)
            ->whereBetween('Invoice_date', [$from, $to])
            ->groupBy('Invoice_date')
            ->orderBy('Invoice_date')
            ->get()
            ->map(fn ($row) => ['date' => $row->report_date, 'total' => round((float) $row->total, 2), 'count' => (int) $row->record_count])
            ->values();

        $dailyHpCollections = $this->dailyTotals('t_hp_installment_payments', 'payment_date', 'total_amount', $this->scope($user), $from, $to, true)
            ->groupBy('date')
            ->map(fn ($rows, $date) => ['date' => $date, 'total' => round((float) $rows->sum('total'), 2), 'count' => (int) $rows->sum('count')])
            ->sortBy('date')
            ->values();

        $dailyCollections = collect()
            ->merge($this->dailyTotals('t_customer_payments', 'Payment_date', 'Payment_Amount', $this->scope($user), $from, $to))
            ->merge($this->dailyTotals('t_hp_installment_payments', 'payment_date', 'total_amount', $this->scope($user), $from, $to, true))
            ->merge($this->dailyTotals('t_service_customer_payments', 'payment_date', 'amount', $this->scope($user), $from, $to))
            ->groupBy('date')
            ->map(fn ($rows, $date) => ['date' => $date, 'total' => round((float) $rows->sum('total'), 2), 'count' => (int) $rows->sum('count')])
            ->sortBy('date')
            ->values();

        $dailySupplierPayments = $this->dailyTotals('t_supplier_payments', 'Payment_date', 'Payment_Amount', $this->scope($user), $from, $to, true);
        $dailyExpenses = DB::table('t_expenses')
            ->selectRaw('Expense_date as report_date, SUM(Expense_Amount) as total')
            ->whereIn('BC', $this->scope($user))
            ->where('status', 'posted')
            ->whereBetween('Expense_date', [$from, $to])
            ->groupBy('Expense_date')
            ->get()
            ->map(fn ($row) => ['date' => $row->report_date, 'total' => (float) $row->total]);

        $netByDate = [];
        foreach ($dailyCollections as $row) {
            $netByDate[$row['date']]['in'] = ($netByDate[$row['date']]['in'] ?? 0) + $row['total'];
        }
        foreach ($dailySupplierPayments as $row) {
            $netByDate[$row['date']]['out'] = ($netByDate[$row['date']]['out'] ?? 0) + $row['total'];
        }
        foreach ($dailyExpenses as $row) {
            $netByDate[$row['date']]['out'] = ($netByDate[$row['date']]['out'] ?? 0) + $row['total'];
        }
        ksort($netByDate);
        $dailyNetCashFlow = collect($netByDate)
            ->map(fn ($totals, $date) => [
                'date' => $date,
                'total' => round(($totals['in'] ?? 0) - ($totals['out'] ?? 0), 2),
            ])
            ->values();

        // Overdue as of day D = unpaid instalments due before D. Computed as one
        // total for everything due before the range plus per-day totals inside it,
        // then a running sum, so no instalment rows are loaded into PHP.
        $unpaid = fn () => DB::table('t_instalments')
            ->whereIn('BC', $this->scope($user))
            ->whereIn('status', ['pending', 'partial']);
        $before = $unpaid()
            ->where('instalment_date', '<', $from)
            ->selectRaw('COALESCE(SUM(balance_amount), 0) as total, COUNT(*) as record_count')
            ->first();
        $dueByDay = $unpaid()
            ->where('instalment_date', '>=', $from)
            ->where('instalment_date', '<', $to)
            ->selectRaw('instalment_date as due_date, SUM(balance_amount) as total, COUNT(*) as record_count')
            ->groupBy('instalment_date')
            ->get()
            ->groupBy(fn ($row) => substr((string) $row->due_date, 0, 10))
            ->map(fn (Collection $rows) => [
                'total' => (float) $rows->sum('total'),
                'count' => (int) $rows->sum('record_count'),
            ]);

        $runningTotal = (float) ($before->total ?? 0);
        $runningCount = (int) ($before->record_count ?? 0);
        $dailyOverdue = collect(\Carbon\CarbonPeriod::create($from, $to))
            ->map(function ($day) use ($dueByDay, &$runningTotal, &$runningCount) {
                $date = $day->format('Y-m-d');
                $point = ['date' => $date, 'total' => round($runningTotal, 2), 'count' => $runningCount];
                // Instalments due on this day count as overdue from the next day.
                $runningTotal += $dueByDay[$date]['total'] ?? 0;
                $runningCount += $dueByDay[$date]['count'] ?? 0;

                return $point;
            })
            ->values();

        return [
            'period' => compact('from', 'to'),
            'daily_sales' => $dailySales,
            'daily_purchases' => $dailyPurchases,
            'daily_collections' => $dailyCollections,
            'daily_hp_collections' => $dailyHpCollections,
            'daily_net_cash_flow' => $dailyNetCashFlow,
            'daily_overdue' => $dailyOverdue,
        ];
    }

    /**
     * Real transaction rows for the admin app's report drill-down screens,
     * normalized into the same shape the UI already uses for its table/chart
     * components: {id, type, title, customer, amount, date, time, status,
     * employee, paymentMethod, lineItems, notes}. `category` picks the
     * source: sales, purchases, collections (all payment sources merged),
     * hp_collections (HP installment payments only), or overdue (unpaid
     * installments past due, as of today — `to` is ignored for this one).
     */
    public function reportRows(User $user, string $category, string $from, string $to): array
    {
        return match ($category) {
            'sales' => $this->salesReportRows($user, $from, $to),
            'purchases' => $this->purchasesReportRows($user, $from, $to),
            'collections' => [
                ...$this->customerPaymentRows($user, $from, $to),
                ...$this->hpInstallmentPaymentRows($user, $from, $to),
                ...$this->servicePaymentRows($user, $from, $to),
            ],
            'hp_collections' => $this->hpInstallmentPaymentRows($user, $from, $to),
            'overdue' => $this->overdueReportRows($user, $from, $to),
            default => [],
        };
    }

    /**
     * Latest N transactions for the Dashboard's "Recent Transactions" list,
     * across one or all of sales/purchases/collections/hp_collections —
     * same normalized row shape as `reportRows()`. Each source is queried
     * with its own `ORDER BY date DESC LIMIT $limit` (not a shared date
     * range), then merged and re-sorted, so a quiet source doesn't crowd
     * out an active one before the final trim to `$limit`.
     */
    public function recentTransactions(User $user, ?string $type, int $limit): array
    {
        $types = ($type && $type !== 'all') ? [$type] : ['sale', 'purchase', 'collection', 'hp_collection'];

        $rows = collect();
        if (in_array('sale', $types, true)) {
            $rows = $rows->merge($this->salesReportRows($user, null, null, $limit));
        }
        if (in_array('purchase', $types, true)) {
            $rows = $rows->merge($this->purchasesReportRows($user, null, null, $limit));
        }
        if (in_array('collection', $types, true)) {
            $rows = $rows
                ->merge($this->customerPaymentRows($user, null, null, $limit))
                ->merge($this->servicePaymentRows($user, null, null, $limit));
        }
        if (in_array('hp_collection', $types, true)) {
            $rows = $rows->merge($this->hpInstallmentPaymentRows($user, null, null, $limit));
        }

        $rows = $rows
            ->sortByDesc(fn ($row) => $row['date'].$row['id'])
            ->values()
            ->take($limit)
            ->all();

        return $this->enrichTransactionRows($user, $rows);
    }

    public function transactionDetail(User $user, string $type, string $id, ?string $source = null): ?array
    {
        $rows = match ($type) {
            'sale' => $this->salesReportRows($user, null, null, 1, $id),
            'purchase' => $this->purchasesReportRows($user, null, null, 1, $id),
            'hp_collection' => $this->hpInstallmentPaymentRows($user, null, null, 1, $id),
            'collection' => $source === 'service'
                ? $this->servicePaymentRows($user, null, null, 1, $id)
                : $this->customerPaymentRows($user, null, null, 1, $id),
            default => [],
        };
        $record = $this->enrichTransactionRows($user, $rows)[0] ?? null;
        if (!$record) {
            return null;
        }
        $branch = \App\Models\BranchDel::with('company')->where('bccode', $record['branch'] ?? $user->BC)->first();
        $company = $branch?->company;
        $record['companyName'] = $company?->name;
        $record['companyAddress'] = $branch?->address ?: $company?->address;
        $record['companyPhone'] = $branch?->phone ?: $company?->phone;
        $record['companyEmail'] = $company?->email;
        $record['branchName'] = $branch?->name;
        return $record;
    }

    private function enrichTransactionRows(User $user, array $rows): array
    {
        // Fetch detail records in batches, scoped to the signed-in branch.
        foreach (['sale' => ['t_invoice_sums', 't_invoice_deils'], 'purchase' => ['t_purchases_sums', 't_purchases_details']] as $type => [$summaryTable, $detailTable]) {
            $ids = collect($rows)->where('type', $type)->pluck('id')->all();
            if (!$ids) {
                continue;
            }
            $summaries = DB::table($summaryTable)->whereIn('BC', $this->scope($user))->whereIn('Invoice_no', $ids)->get()->keyBy(fn ($row) => "{$row->BC}|{$row->Invoice_no}");
            $items = DB::table($detailTable)->whereIn('BC', $this->scope($user))->whereIn('Invoice_no', $ids)->get()->groupBy(fn ($row) => "{$row->BC}|{$row->Invoice_no}");
            foreach ($rows as &$row) {
                if ($row['type'] !== $type) {
                    continue;
                }
                $summary = $summaries->get("{$row['branch']}|{$row['id']}");
                if (!$summary) {
                    continue;
                }
                $row['subtotal'] = (float) $summary->Gross_Amount;
                $row['discount'] = (float) $summary->Discount;
                $row['paidAmount'] = (float) $summary->paid_amount;
                $row['returnedAmount'] = (float) ($summary->returned_amount ?? 0);
                $row['balance'] = max(0, round($row['amount'] - $row['returnedAmount'] - $row['paidAmount'], 2));
                $row['paymentStatus'] = $summary->payment_status;
                $row['phone'] = $summary->Customer_Phone;
                $row['address'] = $summary->Customer_Address ?? null;
                $row['cashPaid'] = (float) ($type === 'sale' ? $summary->Cash_Pay : $summary->cash_payment);
                $row['employee'] = $summary->UID;
                $row['lineItems'] = collect($items->get("{$row['branch']}|{$row['id']}", []))->map(fn ($item) => [
                    'name' => $item->Item_description,
                    'code' => $item->Item_code,
                    'qty' => (float) $item->QTY,
                    'unitPrice' => (float) $item->Unit_price,
                    'discount' => (float) $item->Discount,
                    'discountType' => $item->discount_type ?? null,
                    'discountValue' => isset($item->discount_value) ? (float) $item->discount_value : null,
                    'total' => (float) $item->Net_value,
                    'serialNumbers' => json_decode($item->serial_numbers ?? '[]', true) ?: [],
                ])->values()->all();
            }
            unset($row);
        }


        // Payment details for collection rows, fetched in one query per table
        // (not per row), keyed "BC|number" like the sale/purchase lookups above.
        $isCustomerPayment = fn (array $row) => $row['type'] === 'collection' && ($row['source'] ?? null) !== 'service';
        $isServicePayment = fn (array $row) => $row['type'] !== 'hp_collection' && ($row['source'] ?? null) === 'service';
        $idsWhere = fn (callable $test) => collect($rows)->filter($test)->pluck('id')->unique()->values()->all();
        $fetch = function (string $table, string $numberColumn, array $ids) use ($user) {
            return $ids === [] ? collect() : DB::table($table)
                ->whereIn('BC', $this->scope($user))
                ->whereIn($numberColumn, $ids)
                ->get();
        };

        $customerPaymentIds = $idsWhere($isCustomerPayment);
        $customerPayments = $fetch('t_customer_payments', 'Payment_no', $customerPaymentIds)
            ->keyBy(fn ($payment) => "{$payment->BC}|{$payment->Payment_no}");
        $allocations = $fetch('t_customer_invoice_payments', 'payment_no', $customerPaymentIds)
            ->groupBy(fn ($allocation) => "{$allocation->BC}|{$allocation->payment_no}");
        $hpPayments = $fetch('t_hp_installment_payments', 'payment_no', $idsWhere(fn (array $row) => $row['type'] === 'hp_collection'))
            ->keyBy(fn ($payment) => "{$payment->BC}|{$payment->payment_no}");
        $instalments = $fetch('t_instalments', 'id', $hpPayments->pluck('instalment_id')->filter()->unique()->values()->all())
            ->keyBy(fn ($instalment) => "{$instalment->BC}|{$instalment->id}");
        $servicePayments = $fetch('t_service_customer_payments', 'payment_no', $idsWhere($isServicePayment))
            ->keyBy(fn ($payment) => "{$payment->BC}|{$payment->payment_no}");
        $bankIds = $customerPayments->concat($hpPayments)->concat($servicePayments)->pluck('bank_detail_id')->filter()->unique()->values()->all();
        $banks = $fetch('bank_details', 'id', $bankIds)
            ->keyBy(fn ($bank) => "{$bank->BC}|{$bank->id}");

        foreach ($rows as &$row) {
            if ($isCustomerPayment($row)) {
                $payment = $customerPayments->get("{$row['branch']}|{$row['id']}");
                if (!$payment) continue;
                $row['notes'] = $payment->Payment_note;
                $row['phone'] = $payment->Customer_Phone;
                $row['employee'] = $payment->UID;
                $row['paymentBreakdown'] = [
                    'Cash' => (float) $payment->cash_payment,
                    'Card' => (float) $payment->card_payment,
                    'Cheque' => (float) $payment->cheque_payment,
                    'Bank transfer' => (float) $payment->bank_transfer,
                ];
                $row['allocations'] = collect($allocations->get("{$row['branch']}|{$row['id']}", []))
                    ->map(fn ($allocation) => ['invoice' => $allocation->sales_invoice_no, 'amount' => (float) $allocation->amount_allocated])
                    ->values()->all();
                $row['unallocatedAmount'] = round($row['amount'] - array_sum(array_column($row['allocations'], 'amount')), 2);
            } elseif ($row['type'] === 'hp_collection') {
                $payment = $hpPayments->get("{$row['branch']}|{$row['id']}");
                if (!$payment) continue;
                $instalment = $instalments->get("{$row['branch']}|{$payment->instalment_id}");
                $row['notes'] = $payment->note;
                $row['employee'] = $payment->UID;
                $row['invoice'] = $payment->invoice_no;
                $row['agreement'] = $instalment?->agreement_no;
                $row['installment'] = $instalment?->instalment_no;
                $row['principal'] = (float) $payment->principal_amount;
                $row['penalty'] = (float) $payment->penalty_amount;
                $row['discount'] = (float) $payment->discount_amount;
                $row['paymentStatus'] = $payment->status;
                $row['returnReason'] = $payment->return_reason;
            } elseif (($row['source'] ?? null) === 'service') {
                $payment = $servicePayments->get("{$row['branch']}|{$row['id']}");
                if (!$payment) continue;
                $row['notes'] = $payment->payment_note;
                $row['employee'] = $payment->UID;
                $row['invoice'] = $payment->invoice_no;
            }
            if (isset($payment) && in_array($row['type'], ['collection', 'hp_collection'], true)) {
                $bank = $banks->get("{$row['branch']}|".($payment->bank_detail_id ?? ''));
                $row['bank'] = $bank?->bank_name;
                $row['bankAccount'] = $bank?->account_no;
            }
            unset($payment);
        }
        unset($row);
        return $rows;
    }

    private function dominantPaymentMethod(array $amounts): ?string
    {
        arsort($amounts);
        $top = array_key_first($amounts);
        return ($amounts[$top] ?? 0) > 0 ? $top : null;
    }

    private function salesReportRows(User $user, ?string $from = null, ?string $to = null, ?int $limit = null, ?string $reference = null): array
    {
        return DB::table('t_invoice_sums as s')
            ->whereIn('s.BC', $this->scope($user))
            ->when($reference !== null, fn ($q) => $q->where('s.Invoice_no', $reference))
            ->when($from && $to, fn ($q) => $q->whereBetween('s.Invoice_date', [$from, $to]))
            ->orderByDesc('s.Invoice_date')
            ->when($limit, fn ($q) => $q->limit($limit))
            ->get(['s.BC', 's.Invoice_no as invoice_no', 's.reference_no', 's.Invoice_date as invoice_date', 's.Customer_Name as customer_name', 's.Net_Amount as net_amount', 's.Cash_Pay as cash_payment', 's.card_payment', 's.Cheque as cheque_payment', 's.bank_transfer'])
            ->map(fn ($row) => [
                'id' => $row->invoice_no,
                'branch' => $row->BC,
                'type' => 'sale',
                'title' => $row->reference_no ?: $row->invoice_no,
                'customer' => $row->customer_name,
                'amount' => round((float) $row->net_amount, 2),
                'date' => $row->invoice_date,
                'time' => '',
                'status' => 'completed',
                'employee' => null,
                'paymentMethod' => $this->dominantPaymentMethod([
                    'Cash' => (float) $row->cash_payment,
                    'Card' => (float) $row->card_payment,
                    'Cheque' => (float) $row->cheque_payment,
                    'Bank Transfer' => (float) $row->bank_transfer,
                ]),
                'lineItems' => [],
                'notes' => '',
            ])
            ->values()
            ->all();
    }

    private function purchasesReportRows(User $user, ?string $from = null, ?string $to = null, ?int $limit = null, ?string $reference = null): array
    {
        return DB::table('t_purchases_sums as s')
            ->whereIn('s.BC', $this->scope($user))
            ->when($reference !== null, fn ($q) => $q->where('s.Invoice_no', $reference))
            ->when($from && $to, fn ($q) => $q->whereBetween('s.Invoice_date', [$from, $to]))
            ->orderByDesc('s.Invoice_date')
            ->when($limit, fn ($q) => $q->limit($limit))
            ->get(['s.BC', 's.Invoice_no as invoice_no', 's.Ref_no as reference_no', 's.Invoice_date as invoice_date', 's.Customer_Name as supplier_name', 's.Net_Amount as net_amount', 's.cash_payment', 's.cheque_payment', 's.credit_payment'])
            ->map(fn ($row) => [
                'id' => $row->invoice_no,
                'branch' => $row->BC,
                'type' => 'purchase',
                'title' => $row->reference_no ?: $row->invoice_no,
                'customer' => $row->supplier_name,
                'amount' => round((float) $row->net_amount, 2),
                'date' => $row->invoice_date,
                'time' => '',
                'status' => 'completed',
                'employee' => null,
                'paymentMethod' => $this->dominantPaymentMethod([
                    'Cash' => (float) $row->cash_payment,
                    'Cheque' => (float) $row->cheque_payment,
                    'Credit' => (float) $row->credit_payment,
                ]),
                'lineItems' => [],
                'notes' => '',
            ])
            ->values()
            ->all();
    }

    private function customerPaymentRows(User $user, ?string $from = null, ?string $to = null, ?int $limit = null, ?string $reference = null): array
    {
        return DB::table('t_customer_payments')
            ->whereIn('BC', $this->scope($user))
            ->when($reference !== null, fn ($q) => $q->where('Payment_no', $reference))
            ->when($from && $to, fn ($q) => $q->whereBetween('Payment_date', [$from, $to]))
            ->orderByDesc('Payment_date')
            ->when($limit, fn ($q) => $q->limit($limit))
            ->get(['BC', 'Payment_no', 'Payment_date', 'Customer_Name', 'Payment_Amount', 'cash_payment', 'card_payment', 'cheque_payment', 'bank_transfer'])
            ->map(fn ($row) => [
                'id' => $row->Payment_no,
                'branch' => $row->BC,
                'type' => 'collection',
                'source' => 'customer',
                'title' => 'Customer Payment',
                'customer' => $row->Customer_Name,
                'amount' => round((float) $row->Payment_Amount, 2),
                'date' => $row->Payment_date,
                'time' => '',
                'status' => 'completed',
                'employee' => null,
                'paymentMethod' => $this->dominantPaymentMethod([
                    'Cash' => (float) $row->cash_payment,
                    'Card' => (float) $row->card_payment,
                    'Cheque' => (float) $row->cheque_payment,
                    'Bank Transfer' => (float) $row->bank_transfer,
                ]),
                'lineItems' => [],
                'notes' => '',
            ])
            ->values()
            ->all();
    }

    private function hpInstallmentPaymentRows(User $user, ?string $from = null, ?string $to = null, ?int $limit = null, ?string $reference = null): array
    {
        return DB::table('t_hp_installment_payments as hip')
            ->join('t_instalments as i', 'i.id', '=', 'hip.instalment_id')
            ->whereIn('hip.BC', $this->scope($user))
            ->when($reference === null, fn ($q) => $q->where('hip.status', 'posted'))
            ->when($reference !== null, fn ($q) => $q->where('hip.payment_no', $reference))
            ->when($from && $to, fn ($q) => $q->whereBetween('hip.payment_date', [$from, $to]))
            ->orderByDesc('hip.payment_date')
            ->when($limit, fn ($q) => $q->limit($limit))
            ->get(['hip.BC', 'hip.payment_no', 'hip.payment_date', 'hip.total_amount', 'hip.payment_method', 'i.customer_name', 'i.agreement_no', 'i.instalment_no'])
            ->map(fn ($row) => [
                'id' => $row->payment_no,
                'branch' => $row->BC,
                'type' => 'hp_collection',
                'title' => "Installment #{$row->instalment_no} · {$row->agreement_no}",
                'customer' => $row->customer_name,
                'amount' => round((float) $row->total_amount, 2),
                'date' => $row->payment_date,
                'time' => '',
                'status' => 'completed',
                'employee' => null,
                'paymentMethod' => $row->payment_method ? ucfirst($row->payment_method) : null,
                'lineItems' => [],
                'notes' => '',
            ])
            ->values()
            ->all();
    }

    private function servicePaymentRows(User $user, ?string $from = null, ?string $to = null, ?int $limit = null, ?string $reference = null): array
    {
        return DB::table('t_service_customer_payments')
            ->whereIn('BC', $this->scope($user))
            ->when($reference !== null, fn ($q) => $q->where('payment_no', $reference))
            ->when($from && $to, fn ($q) => $q->whereBetween('payment_date', [$from, $to]))
            ->orderByDesc('payment_date')
            ->when($limit, fn ($q) => $q->limit($limit))
            ->get(['BC', 'payment_no', 'invoice_no', 'payment_date', 'amount', 'payment_method'])
            ->map(fn ($row) => [
                'id' => $row->payment_no,
                'branch' => $row->BC,
                'type' => 'collection',
                'source' => 'service',
                'title' => 'Service Payment',
                'customer' => "Service invoice {$row->invoice_no}",
                'amount' => round((float) $row->amount, 2),
                'date' => $row->payment_date,
                'time' => '',
                'status' => 'completed',
                'employee' => null,
                'paymentMethod' => $row->payment_method ? ucfirst($row->payment_method) : null,
                'lineItems' => [],
                'notes' => '',
            ])
            ->values()
            ->all();
    }

    private function overdueReportRows(User $user, string $from, string $to): array
    {
        $today = Carbon::today('Asia/Colombo')->format('Y-m-d');
        return DB::table('t_instalments')
            ->whereIn('BC', $this->scope($user))
            ->whereIn('status', ['pending', 'partial'])
            ->where('instalment_date', '<', $today)
            ->whereBetween('instalment_date', [$from, $to])
            ->orderBy('instalment_date')
            ->get(['BC', 'invoice_no', 'agreement_no', 'customer_name', 'instalment_no', 'instalment_date', 'balance_amount'])
            ->map(fn ($row) => [
                'id' => "{$row->invoice_no}-{$row->instalment_no}",
                'branch' => $row->BC,
                'type' => 'collection',
                'title' => "Installment #{$row->instalment_no} · {$row->agreement_no}",
                'customer' => $row->customer_name,
                'amount' => round((float) $row->balance_amount, 2),
                'date' => $row->instalment_date,
                'time' => '',
                'status' => 'overdue',
                'employee' => null,
                'paymentMethod' => null,
                'lineItems' => [],
                'notes' => "Due {$row->instalment_date}",
            ])
            ->values()
            ->all();
    }

    /**
     * Monthly target vs achievement for the user's branch. Achievement uses the
     * same sources as overview(): invoice sales, HP agreement value, and
     * customer + HP installment + service collections.
     */
    public function targetAchievement(User $user, int $year): array
    {
        $from = sprintf('%04d-01-01', $year);
        $to = sprintf('%04d-12-31', $year);
        $branch = $this->scope($user);

        // Several branches: each month's target is the sum of the branches' targets.
        $targets = SalesTarget::query()
            ->whereIn('BC', $branch)
            ->where('target_year', $year)
            ->get()
            ->groupBy('target_month')
            ->map(fn ($rows) => (object) [
                'sales_target' => $rows->sum(fn ($row) => (float) $row->sales_target),
                'hp_target' => $rows->sum(fn ($row) => (float) $row->hp_target),
                'collection_target' => $rows->sum(fn ($row) => (float) $row->collection_target),
            ]);

        $sales = $this->monthlyTotals('t_invoice_sums', 'Invoice_date', 'Net_Amount', $branch, $from, $to);
        $hp = $this->monthlyTotals('t_hire_purchase_sums', 'invoice_date', 'net_amount', $branch, $from, $to);
        $collections = [];
        foreach ([
            ['t_customer_payments', 'Payment_date', 'Payment_Amount'],
            ['t_hp_installment_payments', 'payment_date', 'total_amount'],
            ['t_service_customer_payments', 'payment_date', 'amount'],
        ] as [$table, $dateColumn, $amountColumn]) {
            foreach ($this->monthlyTotals($table, $dateColumn, $amountColumn, $branch, $from, $to) as $month => $total) {
                $collections[$month] = ($collections[$month] ?? 0) + $total;
            }
        }

        $metric = fn (float $target, float $achieved) => [
            'target' => round($target, 2),
            'achieved' => round($achieved, 2),
        ];

        $months = [];
        foreach (range(1, 12) as $month) {
            $row = $targets->get($month);
            $months[] = [
                'month' => $month,
                'label' => Carbon::create($year, $month, 1)->format('M'),
                'sales' => $metric((float) ($row?->sales_target ?? 0), $sales[$month] ?? 0),
                'hp' => $metric((float) ($row?->hp_target ?? 0), $hp[$month] ?? 0),
                'collection' => $metric((float) ($row?->collection_target ?? 0), $collections[$month] ?? 0),
            ];
        }

        $yearlyRow = $targets->get(SalesTarget::YEARLY);
        $yearly = [];
        foreach (['sales' => 'sales_target', 'hp' => 'hp_target', 'collection' => 'collection_target'] as $key => $column) {
            $target = (float) ($yearlyRow?->{$column} ?? 0);
            $achieved = (float) collect($months)->sum(fn ($row) => $row[$key]['achieved']);
            $yearly[$key] = $metric($target, $achieved) + [
                'percent' => $target > 0 ? round($achieved / $target * 100, 1) : null,
            ];
        }

        return [
            'year' => $year,
            'bc' => implode(',', $branch),
            'months' => $months,
            'yearly' => $yearly,
        ];
    }

    public function trialBalance(User $user, string $to): array
    {
        $accounts = MChartofAccount::query()
            ->with('type.category')
            ->orderBy('code')
            ->get();
        $totals = TAccountTran::query()
            ->whereIn('BC', $this->scope($user))
            ->whereDateIndexed('Ddate', '<=', $to)
            ->selectRaw('AccCode, SUM(dr_amount) as debit, SUM(cr_amount) as credit')
            ->groupBy('AccCode')
            ->get()
            ->keyBy('AccCode');

        $rows = $accounts->map(function (MChartofAccount $account) use ($totals) {
            $total = $totals->get($account->code);
            $debit = round((float) ($total->debit ?? 0), 2);
            $credit = round((float) ($total->credit ?? 0), 2);
            // Opening balances are posted to the ledger (OPENING_BALANCE), so they are already in debit/credit.
            $rawBalance = round($debit - $credit, 2);
            $category = $account->type?->category?->name ?? 'Unclassified';
            $creditNature = in_array($category, ['Liabilities', 'Equity', 'Income'], true);

            return [
                'code' => $account->code,
                'description' => $account->description,
                'type' => $account->type?->name,
                'category' => $category,
                'debit' => $debit,
                'credit' => $credit,
                'debit_balance' => $rawBalance > 0 ? $rawBalance : 0,
                'credit_balance' => $rawBalance < 0 ? abs($rawBalance) : 0,
                'display_balance' => $creditNature ? -$rawBalance : $rawBalance,
            ];
        })->values();

        $debitTotal = round((float) $rows->sum('debit'), 2);
        $creditTotal = round((float) $rows->sum('credit'), 2);

        return [
            'as_of' => $to,
            'accounts' => $rows,
            'debit_total' => $debitTotal,
            'credit_total' => $creditTotal,
            'difference' => round($debitTotal - $creditTotal, 2),
        ];
    }

    public function stockInHand(User $user, array $filters): array
    {
        $search = trim((string) ($filters['search'] ?? ''));
        $itemCode = $filters['item_code'] ?? null;
        $storeId = isset($filters['store_id']) && $filters['store_id'] !== ''
            ? (int) $filters['store_id']
            : null;

        $snapshot = $this->inventorySnapshot(
            $this->scope($user),
            $search !== '' ? $search : (is_string($itemCode) ? $itemCode : null)
        );

        if ($itemCode) {
            $snapshot = $snapshot->where('item_code', $itemCode)->values();
        }

        if ($storeId) {
            $snapshot = $snapshot->map(function (array $row) use ($storeId) {
                $stores = collect($row['stores'])->where('store_id', $storeId)->values();
                $batches = collect($row['batches'])->where('store_id', $storeId)->values();
                $totalQty = $row['is_batch']
                    ? (int) $batches->sum('qty_in_hand')
                    : (int) $stores->sum('qty_in_hand');
                $stockValue = $row['is_batch']
                    ? round((float) $batches->sum('stock_value'), 2)
                    : round($totalQty * (float) $row['standard_purchase_price'], 2);

                $row['stores'] = $stores->all();
                $row['batches'] = $batches->all();
                $row['total_qty'] = $totalQty;
                $row['stock_value'] = $stockValue;
                $row['is_below_reorder'] = $row['reorder_level'] > 0 && $totalQty <= $row['reorder_level'];

                return $row;
            })->values();
        }

        $serialRows = TItemSerialMovement::query()
            ->selectRaw('item_code, store_id, item_serial_no, SUM(qun_in) - SUM(qun_out) as qty_in_hand')
            ->whereIn('bc', $this->scope($user))
            ->when($itemCode, fn ($query, $code) => $query->where('item_code', $code))
            ->when($storeId, fn ($query, $id) => $query->where('store_id', $id))
            ->groupBy('item_code', 'store_id', 'item_serial_no')
            ->havingRaw('SUM(qun_in) - SUM(qun_out) > 0')
            ->get()
            ->groupBy('item_code');

        $rows = $snapshot
            ->map(function (array $row) use ($serialRows, $storeId) {
                $serialNumbers = $serialRows->get($row['item_code'], collect())
                    ->filter(fn ($serial) => !$storeId || (int) $serial->store_id === $storeId)
                    ->pluck('item_serial_no')
                    ->values()
                    ->all();

                return [
                    ...$row,
                    'average_cost' => $row['total_qty'] > 0
                        ? round((float) $row['stock_value'] / (int) $row['total_qty'], 2)
                        : 0,
                    'serial_numbers' => $serialNumbers,
                    'serial_count' => count($serialNumbers),
                ];
            })
            ->filter(fn (array $row) => $row['total_qty'] > 0 || $row['serial_count'] > 0)
            ->values();

        return [
            'filters' => [
                'search' => $search,
                'item_code' => $itemCode,
                'store_id' => $storeId,
            ],
            'summary' => [
                'items' => $rows->count(),
                'units' => (int) $rows->sum('total_qty'),
                'stock_value' => round((float) $rows->sum('stock_value'), 2),
                'serialized_items' => $rows->where('is_serialized', true)->count(),
            ],
            'rows' => $rows->all(),
        ];
    }

    /**
     * Stock snapshot of one or several branches. Items are shared, so each item appears once with
     * the branches' quantities and values added up; store and batch rows say which branch they are in.
     *
     * @param  array<int, string>  $branches
     */
    private function inventorySnapshot(array $branches, ?string $search): Collection
    {
        if (count($branches) === 1) {
            return collect($this->stockService->getInventorySnapshot($branches[0], $search));
        }

        $merged = [];
        foreach ($branches as $branch) {
            foreach ($this->stockService->getInventorySnapshot($branch, $search) as $row) {
                $tag = fn (array $entry) => [...$entry, 'BC' => $branch];
                $row['stores'] = array_map($tag, collect($row['stores'])->all());
                $row['batches'] = array_map($tag, collect($row['batches'])->all());
                $code = $row['item_code'];
                if (! isset($merged[$code])) {
                    $merged[$code] = $row;
                    continue;
                }
                $merged[$code]['total_qty'] += $row['total_qty'];
                $merged[$code]['stock_value'] = round($merged[$code]['stock_value'] + $row['stock_value'], 2);
                $merged[$code]['stores'] = [...$merged[$code]['stores'], ...$row['stores']];
                $merged[$code]['batches'] = [...$merged[$code]['batches'], ...$row['batches']];
                $merged[$code]['is_below_reorder'] = $merged[$code]['reorder_level'] > 0
                    && $merged[$code]['total_qty'] <= $merged[$code]['reorder_level'];
            }
        }

        return collect(array_values($merged));
    }

    public function binCard(User $user, array $filters): array
    {
        $itemCode = (string) $filters['item_code'];
        $storeId = isset($filters['store_id']) && $filters['store_id'] !== ''
            ? (int) $filters['store_id']
            : null;
        $from = $filters['from'] ?? null;
        $to = $filters['to'] ?? null;

        $item = Item::query()
            ->where('item_code', $itemCode)
            ->firstOrFail();

        $base = TItemMovement::query()
            ->whereIn('BC', $this->scope($user))
            ->where('item_code', $itemCode)
            ->when($storeId, fn ($query, $id) => $query->where('store_id', $id));

        $openingBalance = $from
            ? round((float) (clone $base)->whereDateIndexed('dDate', '<', $from)->sum(DB::raw('qun_in - qun_out')), 2)
            : 0;

        $movements = (clone $base)
            ->when($from, fn ($query, $date) => $query->whereDateIndexed('dDate', '>=', $date))
            ->when($to, fn ($query, $date) => $query->whereDateIndexed('dDate', '<=', $date))
            ->with('store')
            ->orderBy('dDate')
            ->orderBy('id')
            ->get();

        $serialIndex = TItemSerialMovement::query()
            ->whereIn('bc', $this->scope($user))
            ->where('item_code', $itemCode)
            ->when($storeId, fn ($query, $id) => $query->where('store_id', $id))
            ->when($movements->isNotEmpty(), fn ($query) => $query->whereIn('trans_no', $movements->pluck('trans_no')->unique()))
            ->get()
            ->groupBy(fn ($row) => "{$row->trans_no}|{$row->trans_code}|{$row->store_id}");

        $runningBalance = $openingBalance;
        $rows = $movements->map(function (TItemMovement $movement) use (&$runningBalance, $serialIndex) {
            $runningBalance += (int) $movement->qun_in - (int) $movement->qun_out;
            $serials = $serialIndex
                ->get("{$movement->trans_no}|{$movement->trans_code}|{$movement->store_id}", collect())
                ->pluck('item_serial_no')
                ->values()
                ->all();

            return [
                'date' => optional($movement->dDate)->format('Y-m-d'),
                'trans_no' => $movement->trans_no,
                'trans_code' => $movement->trans_code,
                'movement_type' => $this->movementLabel($movement->trans_code),
                'store_name' => $movement->store?->name ?? "Store {$movement->store_id}",
                'batch_no' => $movement->batch_no,
                'qty_in' => (int) $movement->qun_in,
                'qty_out' => (int) $movement->qun_out,
                'running_balance' => $runningBalance,
                'serial_numbers' => $serials,
                'serial_count' => count($serials),
            ];
        })->values();

        return [
            'item' => [
                'item_code' => $item->item_code,
                'item_description' => $item->item_description,
                'is_batch' => (bool) $item->is_batch,
                'is_serialized' => (bool) $item->is_serialized,
            ],
            'filters' => [
                'store_id' => $storeId,
                'from' => $from,
                'to' => $to,
            ],
            'summary' => [
                'opening_balance' => $openingBalance,
                'total_in' => (int) $rows->sum('qty_in'),
                'total_out' => (int) $rows->sum('qty_out'),
                'closing_balance' => $rows->isNotEmpty() ? $rows->last()['running_balance'] : $openingBalance,
            ],
            'rows' => $rows->all(),
        ];
    }

    public function purchases(User $user, array $filters): array
    {
        $mode = $filters['mode'] ?? 'summary';
        $from = $filters['from'] ?? null;
        $to = $filters['to'] ?? null;
        $storeId = isset($filters['store_id']) && $filters['store_id'] !== ''
            ? (int) $filters['store_id']
            : null;
        $supplierCode = $filters['supplier_code'] ?? null;
        $itemCode = $filters['item_code'] ?? null;
        $search = trim((string) ($filters['search'] ?? ''));

        if ($mode === 'detail') {
            $rows = DB::table('t_purchases_details as d')
                ->join('t_purchases_sums as s', fn ($join) => $join->on('s.Invoice_no', '=', 'd.Invoice_no')->on('s.BC', '=', 'd.BC'))
                ->leftJoin('suppliers as sup', 'sup.Code', '=', 's.supplier_code')
                ->leftJoin('stores as st', 'st.id', '=', 's.store_id')
                ->whereIn('s.BC', $this->scope($user))
                ->when($from, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '>=', $date))
                ->when($to, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '<=', $date))
                ->when($storeId, fn ($query, $id) => $query->where('s.store_id', $id))
                ->when($supplierCode, fn ($query, $code) => $query->where('s.supplier_code', $code))
                ->when($itemCode, fn ($query, $code) => $query->where('d.Item_code', $code))
                ->when($search !== '', function ($query) use ($search) {
                    $query->where(function ($nested) use ($search) {
                        $nested->where('s.Invoice_no', 'like', "%{$search}%")
                            ->orWhere('s.Ref_no', 'like', "%{$search}%")
                            ->orWhere('sup.name', 'like', "%{$search}%")
                            ->orWhere('d.Item_code', 'like', "%{$search}%")
                            ->orWhere('d.Item_description', 'like', "%{$search}%");
                    });
                })
                ->orderByDesc('s.Invoice_date')
                ->orderByDesc('d.id')
                ->get([
                    's.BC',
                    's.Invoice_no as invoice_no',
                    's.Ref_no as reference_no',
                    's.Invoice_date as invoice_date',
                    's.Customer_Name as supplier_name',
                    's.supplier_code',
                    'st.name as store_name',
                    'd.Item_code as item_code',
                    'd.Item_description as item_description',
                    'd.batch_no',
                    'd.QTY as qty',
                    'd.free_qty',
                    'd.Unit_price as unit_price',
                    'd.Sales_price as sales_price',
                    'd.Discount as discount',
                    'd.Net_value as net_value',
                    'd.serial_numbers',
                ])
                ->map(function ($row) {
                    $serials = $this->decodeJsonList($row->serial_numbers);

                    return [
                        'BC' => $row->BC,
                        'invoice_no' => $row->invoice_no,
                        'reference_no' => $row->reference_no,
                        'invoice_date' => $row->invoice_date,
                        'supplier_code' => $row->supplier_code,
                        'supplier_name' => $row->supplier_name,
                        'store_name' => $row->store_name ?? '—',
                        'item_code' => $row->item_code,
                        'item_description' => $row->item_description,
                        'batch_no' => $row->batch_no,
                        'qty' => (int) $row->qty,
                        'free_qty' => (int) ($row->free_qty ?? 0),
                        'received_qty' => (int) $row->qty + (int) ($row->free_qty ?? 0),
                        'unit_price' => round((float) $row->unit_price, 2),
                        'sales_price' => round((float) ($row->sales_price ?? 0), 2),
                        'discount' => round((float) $row->discount, 2),
                        'net_value' => round((float) $row->net_value, 2),
                        'serial_numbers' => $serials,
                    ];
                })
                ->values();
        } else {
            $rows = DB::table('t_purchases_sums as s')
                ->leftJoin('suppliers as sup', 'sup.Code', '=', 's.supplier_code')
                ->leftJoin('stores as st', 'st.id', '=', 's.store_id')
                ->leftJoin('t_purchases_details as d', fn ($join) => $join->on('d.Invoice_no', '=', 's.Invoice_no')->on('d.BC', '=', 's.BC'))
                ->whereIn('s.BC', $this->scope($user))
                ->when($from, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '>=', $date))
                ->when($to, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '<=', $date))
                ->when($storeId, fn ($query, $id) => $query->where('s.store_id', $id))
                ->when($supplierCode, fn ($query, $code) => $query->where('s.supplier_code', $code))
                ->when($itemCode, fn ($query, $code) => $query->where('d.Item_code', $code))
                ->when($search !== '', function ($query) use ($search) {
                    $query->where(function ($nested) use ($search) {
                        $nested->where('s.Invoice_no', 'like', "%{$search}%")
                            ->orWhere('s.Ref_no', 'like', "%{$search}%")
                            ->orWhere('sup.name', 'like', "%{$search}%");
                    });
                })
                ->groupBy(
                    's.BC',
                    's.Invoice_no',
                    's.Ref_no',
                    's.Invoice_date',
                    's.supplier_code',
                    's.Customer_Name',
                    'st.name',
                    's.Net_Amount',
                    's.Discount',
                    's.paid_amount',
                    's.returned_amount',
                    's.cash_payment',
                    's.cheque_payment',
                    's.credit_payment'
                )
                ->orderByDesc('s.Invoice_date')
                ->orderByDesc('s.id')
                ->get([
                    's.BC',
                    's.Invoice_no as invoice_no',
                    's.Ref_no as reference_no',
                    's.Invoice_date as invoice_date',
                    's.supplier_code',
                    's.Customer_Name as supplier_name',
                    'st.name as store_name',
                    's.Net_Amount as net_amount',
                    's.Discount as discount',
                    's.paid_amount',
                    's.returned_amount',
                    's.cash_payment',
                    's.cheque_payment',
                    's.credit_payment',
                    DB::raw('COALESCE(SUM(d.QTY), 0) as qty_total'),
                    DB::raw('COALESCE(SUM(d.free_qty), 0) as free_qty_total'),
                    DB::raw('COUNT(d.id) as line_count'),
                ])
                ->map(function ($row) {
                    $paid = round((float) $row->paid_amount, 2);
                    $net = round((float) $row->net_amount, 2);
                    $balance = round($net - $paid - (float) $row->returned_amount, 2);

                    return [
                        'BC' => $row->BC,
                        'invoice_no' => $row->invoice_no,
                        'reference_no' => $row->reference_no,
                        'invoice_date' => $row->invoice_date,
                        'supplier_code' => $row->supplier_code,
                        'supplier_name' => $row->supplier_name,
                        'store_name' => $row->store_name ?? '—',
                        'qty_total' => (int) $row->qty_total,
                        'free_qty_total' => (int) $row->free_qty_total,
                        'line_count' => (int) $row->line_count,
                        'discount' => round((float) $row->discount, 2),
                        'net_amount' => $net,
                        'paid_amount' => $paid,
                        'balance_amount' => $balance,
                        'payment_status' => $balance <= 0.009 ? 'paid' : ($paid > 0 ? 'partial' : 'unpaid'),
                    ];
                })
                ->values();
        }

        return [
            'mode' => $mode,
            'filters' => compact('from', 'to', 'storeId', 'supplierCode', 'itemCode', 'search'),
            'summary' => [
                'rows' => $rows->count(),
                'net_total' => round((float) $rows->sum($mode === 'detail' ? 'net_value' : 'net_amount'), 2),
            ],
            'rows' => $rows->all(),
        ];
    }

    public function sales(User $user, array $filters): array
    {
        $mode = $filters['mode'] ?? 'summary';
        $from = $filters['from'] ?? null;
        $to = $filters['to'] ?? null;
        $storeId = isset($filters['store_id']) && $filters['store_id'] !== ''
            ? (int) $filters['store_id']
            : null;
        $customerCode = $filters['customer_code'] ?? null;
        $itemCode = $filters['item_code'] ?? null;
        $search = trim((string) ($filters['search'] ?? ''));

        if ($mode === 'detail') {
            $rows = DB::table('t_invoice_deils as d')
                ->join('t_invoice_sums as s', fn ($join) => $join->on('s.Invoice_no', '=', 'd.Invoice_no')->on('s.BC', '=', 'd.BC'))
                ->leftJoin('customers as c', 'c.Code', '=', 's.customer_code')
                ->leftJoin('stores as st', 'st.id', '=', 's.store_id')
                ->whereIn('s.BC', $this->scope($user))
                ->when($from, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '>=', $date))
                ->when($to, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '<=', $date))
                ->when($storeId, fn ($query, $id) => $query->where('s.store_id', $id))
                ->when($customerCode, fn ($query, $code) => $query->where('s.customer_code', $code))
                ->when($itemCode, fn ($query, $code) => $query->where('d.Item_code', $code))
                ->when($search !== '', function ($query) use ($search) {
                    $query->where(function ($nested) use ($search) {
                        $nested->where('s.Invoice_no', 'like', "%{$search}%")
                            ->orWhere('s.reference_no', 'like', "%{$search}%")
                            ->orWhere('s.Customer_Name', 'like', "%{$search}%")
                            ->orWhere('d.Item_code', 'like', "%{$search}%")
                            ->orWhere('d.Item_description', 'like', "%{$search}%");
                    });
                })
                ->orderByDesc('s.Invoice_date')
                ->orderByDesc('d.id')
                ->get([
                    's.BC',
                    's.Invoice_no as invoice_no',
                    's.reference_no',
                    's.Invoice_date as invoice_date',
                    's.customer_code',
                    's.Customer_Name as customer_name',
                    's.payment_status',
                    'st.name as store_name',
                    'd.Item_code as item_code',
                    'd.Item_description as item_description',
                    'd.batch_no',
                    'd.QTY as qty',
                    'd.Unit_price as unit_price',
                    'd.Discount as discount',
                    'd.Net_value as net_value',
                    'd.serial_numbers',
                ])
                ->map(function ($row) {
                    return [
                        'BC' => $row->BC,
                        'invoice_no' => $row->invoice_no,
                        'reference_no' => $row->reference_no,
                        'invoice_date' => $row->invoice_date,
                        'customer_code' => $row->customer_code,
                        'customer_name' => $row->customer_name,
                        'payment_status' => $row->payment_status,
                        'store_name' => $row->store_name ?? '—',
                        'item_code' => $row->item_code,
                        'item_description' => $row->item_description,
                        'batch_no' => $row->batch_no,
                        'qty' => (int) $row->qty,
                        'unit_price' => round((float) $row->unit_price, 2),
                        'discount' => round((float) $row->discount, 2),
                        'net_value' => round((float) $row->net_value, 2),
                        'serial_numbers' => $this->decodeJsonList($row->serial_numbers),
                    ];
                })
                ->values();
        } else {
            $rows = DB::table('t_invoice_sums as s')
                ->leftJoin('customers as c', 'c.Code', '=', 's.customer_code')
                ->leftJoin('stores as st', 'st.id', '=', 's.store_id')
                ->leftJoin('t_invoice_deils as d', fn ($join) => $join->on('d.Invoice_no', '=', 's.Invoice_no')->on('d.BC', '=', 's.BC'))
                ->whereIn('s.BC', $this->scope($user))
                ->when($from, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '>=', $date))
                ->when($to, fn ($query, $date) => $query->whereDateIndexed('s.Invoice_date', '<=', $date))
                ->when($storeId, fn ($query, $id) => $query->where('s.store_id', $id))
                ->when($customerCode, fn ($query, $code) => $query->where('s.customer_code', $code))
                ->when($itemCode, fn ($query, $code) => $query->where('d.Item_code', $code))
                ->when($search !== '', function ($query) use ($search) {
                    $query->where(function ($nested) use ($search) {
                        $nested->where('s.Invoice_no', 'like', "%{$search}%")
                            ->orWhere('s.reference_no', 'like', "%{$search}%")
                            ->orWhere('s.Customer_Name', 'like', "%{$search}%")
                            ->orWhere('s.Customer_NIC', 'like', "%{$search}%");
                    });
                })
                ->groupBy(
                    's.BC',
                    's.Invoice_no',
                    's.reference_no',
                    's.Invoice_date',
                    's.customer_code',
                    's.Customer_Name',
                    's.Customer_NIC',
                    's.payment_status',
                    'st.name',
                    's.Net_Amount',
                    's.Discount',
                    's.paid_amount',
                    's.Cash_Pay',
                    's.card_payment',
                    's.Cheque',
                    's.bank_transfer',
                    's.Credite',
                    's.advance_applied'
                )
                ->orderByDesc('s.Invoice_date')
                ->orderByDesc('s.id')
                ->get([
                    's.BC',
                    's.Invoice_no as invoice_no',
                    's.reference_no',
                    's.Invoice_date as invoice_date',
                    's.customer_code',
                    's.Customer_Name as customer_name',
                    's.Customer_NIC as customer_nic',
                    's.payment_status',
                    'st.name as store_name',
                    's.Net_Amount as net_amount',
                    's.Discount as discount',
                    's.paid_amount',
                    's.Cash_Pay as cash_payment',
                    's.card_payment',
                    's.Cheque as cheque_payment',
                    's.bank_transfer',
                    's.Credite as credit_amount',
                    's.advance_applied',
                    DB::raw('COALESCE(SUM(d.QTY), 0) as qty_total'),
                    DB::raw('COUNT(d.id) as line_count'),
                ])
                ->map(function ($row) {
                    return [
                        'BC' => $row->BC,
                        'invoice_no' => $row->invoice_no,
                        'reference_no' => $row->reference_no,
                        'invoice_date' => $row->invoice_date,
                        'customer_code' => $row->customer_code,
                        'customer_name' => $row->customer_name,
                        'customer_nic' => $row->customer_nic,
                        'payment_status' => $row->payment_status,
                        'store_name' => $row->store_name ?? '—',
                        'qty_total' => (int) $row->qty_total,
                        'line_count' => (int) $row->line_count,
                        'discount' => round((float) $row->discount, 2),
                        'net_amount' => round((float) $row->net_amount, 2),
                        'paid_amount' => round((float) $row->paid_amount, 2),
                        'credit_amount' => round((float) $row->credit_amount, 2),
                        'advance_applied' => round((float) ($row->advance_applied ?? 0), 2),
                        'cash_payment' => round((float) $row->cash_payment, 2),
                        'card_payment' => round((float) ($row->card_payment ?? 0), 2),
                        'cheque_payment' => round((float) $row->cheque_payment, 2),
                        'bank_transfer' => round((float) $row->bank_transfer, 2),
                    ];
                })
                ->values();
        }

        return [
            'mode' => $mode,
            'filters' => compact('from', 'to', 'storeId', 'customerCode', 'itemCode', 'search'),
            'summary' => [
                'rows' => $rows->count(),
                'net_total' => round((float) $rows->sum($mode === 'detail' ? 'net_value' : 'net_amount'), 2),
            ],
            'rows' => $rows->all(),
        ];
    }

    public function hirePurchase(User $user, array $filters): array
    {
        $mode = $filters['mode'] ?? 'summary';
        $from = $filters['from'] ?? null;
        $to = $filters['to'] ?? null;
        $storeId = isset($filters['store_id']) && $filters['store_id'] !== ''
            ? (int) $filters['store_id']
            : null;
        $customerCode = $filters['customer_code'] ?? null;
        $itemCode = $filters['item_code'] ?? null;
        $status = $filters['status'] ?? null;
        $search = trim((string) ($filters['search'] ?? ''));

        if ($mode === 'detail') {
            $rows = DB::table('t_hire_purchase_details as d')
                ->join('t_hire_purchase_sums as h', fn ($join) => $join->on('h.invoice_no', '=', 'd.invoice_no')->on('h.BC', '=', 'd.BC'))
                ->leftJoin('stores as st', 'st.id', '=', 'h.store_id')
                ->whereIn('h.BC', $this->scope($user))
                ->when($from, fn ($query, $date) => $query->whereDateIndexed('h.invoice_date', '>=', $date))
                ->when($to, fn ($query, $date) => $query->whereDateIndexed('h.invoice_date', '<=', $date))
                ->when($storeId, fn ($query, $id) => $query->where('h.store_id', $id))
                ->when($customerCode, fn ($query, $code) => $query->where('h.customer_code', $code))
                ->when($itemCode, fn ($query, $code) => $query->where('d.item_code', $code))
                ->when($status, fn ($query, $value) => $query->where('h.status', $value))
                ->when($search !== '', function ($query) use ($search) {
                    $query->where(function ($nested) use ($search) {
                        $nested->where('h.invoice_no', 'like', "%{$search}%")
                            ->orWhere('h.agreement_no', 'like', "%{$search}%")
                            ->orWhere('h.customer_name', 'like', "%{$search}%")
                            ->orWhere('h.customer_nic', 'like', "%{$search}%")
                            ->orWhere('d.item_code', 'like', "%{$search}%")
                            ->orWhere('d.item_description', 'like', "%{$search}%");
                    });
                })
                ->orderByDesc('h.invoice_date')
                ->orderByDesc('d.id')
                ->get([
                    'h.BC',
                    'h.invoice_no',
                    'h.agreement_no',
                    'h.invoice_date',
                    'h.customer_code',
                    'h.customer_name',
                    'h.customer_nic',
                    'h.schema_type',
                    'h.status',
                    'st.name as store_name',
                    'd.item_code',
                    'd.item_description',
                    'd.batch_no',
                    'd.qty',
                    'd.returned_qty',
                    'd.unit_price',
                    'd.discount',
                    'd.net_value',
                    'd.serial_numbers',
                ])
                ->map(function ($row) {
                    return [
                        'BC' => $row->BC,
                        'invoice_no' => $row->invoice_no,
                        'agreement_no' => $row->agreement_no,
                        'invoice_date' => $row->invoice_date,
                        'customer_code' => $row->customer_code,
                        'customer_name' => $row->customer_name,
                        'customer_nic' => $row->customer_nic,
                        'schema_type' => $row->schema_type,
                        'status' => $row->status,
                        'store_name' => $row->store_name ?? '—',
                        'item_code' => $row->item_code,
                        'item_description' => $row->item_description,
                        'batch_no' => $row->batch_no,
                        'qty' => (int) $row->qty,
                        'returned_qty' => (int) ($row->returned_qty ?? 0),
                        'unit_price' => round((float) $row->unit_price, 2),
                        'discount' => round((float) $row->discount, 2),
                        'net_value' => round((float) $row->net_value, 2),
                        'serial_numbers' => $this->decodeJsonList($row->serial_numbers),
                    ];
                })
                ->values();
        } else {
            $rows = DB::table('t_hire_purchase_sums as h')
                ->leftJoin('stores as st', 'st.id', '=', 'h.store_id')
                ->leftJoin('t_hire_purchase_details as d', fn ($join) => $join->on('d.invoice_no', '=', 'h.invoice_no')->on('d.BC', '=', 'h.BC'))
                ->whereIn('h.BC', $this->scope($user))
                ->when($from, fn ($query, $date) => $query->whereDateIndexed('h.invoice_date', '>=', $date))
                ->when($to, fn ($query, $date) => $query->whereDateIndexed('h.invoice_date', '<=', $date))
                ->when($storeId, fn ($query, $id) => $query->where('h.store_id', $id))
                ->when($customerCode, fn ($query, $code) => $query->where('h.customer_code', $code))
                ->when($itemCode, fn ($query, $code) => $query->where('d.item_code', $code))
                ->when($status, fn ($query, $value) => $query->where('h.status', $value))
                ->when($search !== '', function ($query) use ($search) {
                    $query->where(function ($nested) use ($search) {
                        $nested->where('h.invoice_no', 'like', "%{$search}%")
                            ->orWhere('h.agreement_no', 'like', "%{$search}%")
                            ->orWhere('h.customer_name', 'like', "%{$search}%")
                            ->orWhere('h.customer_nic', 'like', "%{$search}%");
                    });
                })
                ->groupBy(
                    'h.BC',
                    'h.invoice_no',
                    'h.agreement_no',
                    'h.invoice_date',
                    'h.customer_code',
                    'h.customer_name',
                    'h.customer_nic',
                    'h.schema_type',
                    'h.status',
                    'st.name',
                    'h.net_amount',
                    'h.contract_amount',
                    'h.down_payment',
                    'h.advance_applied',
                    'h.paid_amount',
                    'h.outstanding_amount',
                    'h.returned_amount'
                )
                ->orderByDesc('h.invoice_date')
                ->orderByDesc('h.id')
                ->get([
                    'h.BC',
                    'h.invoice_no',
                    'h.agreement_no',
                    'h.invoice_date',
                    'h.customer_code',
                    'h.customer_name',
                    'h.customer_nic',
                    'h.schema_type',
                    'h.status',
                    'st.name as store_name',
                    'h.net_amount',
                    'h.contract_amount',
                    'h.down_payment',
                    'h.advance_applied',
                    'h.paid_amount',
                    'h.outstanding_amount',
                    'h.returned_amount',
                    DB::raw('COALESCE(SUM(d.qty), 0) as qty_total'),
                    DB::raw('COUNT(d.id) as line_count'),
                ])
                ->map(function ($row) {
                    return [
                        'BC' => $row->BC,
                        'invoice_no' => $row->invoice_no,
                        'agreement_no' => $row->agreement_no,
                        'invoice_date' => $row->invoice_date,
                        'customer_code' => $row->customer_code,
                        'customer_name' => $row->customer_name,
                        'customer_nic' => $row->customer_nic,
                        'schema_type' => $row->schema_type,
                        'status' => $row->status,
                        'store_name' => $row->store_name ?? '—',
                        'qty_total' => (int) $row->qty_total,
                        'line_count' => (int) $row->line_count,
                        'net_amount' => round((float) $row->net_amount, 2),
                        'contract_amount' => round((float) $row->contract_amount, 2),
                        'down_payment' => round((float) $row->down_payment, 2),
                        'advance_applied' => round((float) ($row->advance_applied ?? 0), 2),
                        'paid_amount' => round((float) $row->paid_amount, 2),
                        'outstanding_amount' => round((float) $row->outstanding_amount, 2),
                        'returned_amount' => round((float) $row->returned_amount, 2),
                    ];
                })
                ->values();
        }

        return [
            'mode' => $mode,
            'filters' => compact('from', 'to', 'storeId', 'customerCode', 'itemCode', 'status', 'search'),
            'summary' => [
                'rows' => $rows->count(),
                'net_total' => round((float) $rows->sum($mode === 'detail' ? 'net_value' : 'net_amount'), 2),
            ],
            'rows' => $rows->all(),
        ];
    }

    public function cashFlow(User $user, array $filters): array
    {
        $from = $filters['from'] ?? null;
        $to = $filters['to'] ?? null;
        $accountCode = (string) ($filters['account_code'] ?? AccountingService::CASH);

        $account = MChartofAccount::query()
            ->where('code', $accountCode)
            ->firstOrFail();

        $base = TAccountTran::query()
            ->whereIn('BC', $this->scope($user))
            ->where('AccCode', $accountCode);

        $openingBalance = $from
            ? round((float) (clone $base)->whereDateIndexed('Ddate', '<', $from)->sum(DB::raw('dr_amount - cr_amount')), 2)
            : 0;

        $rows = (clone $base)
            ->with('account')
            ->when($from, fn ($query, $date) => $query->whereDateIndexed('Ddate', '>=', $date))
            ->when($to, fn ($query, $date) => $query->whereDateIndexed('Ddate', '<=', $date))
            ->orderBy('Ddate')
            ->orderBy('id')
            ->get();

        $counterparts = TAccountTran::query()
            ->join('m_chartof_accounts as coa', 'coa.code', '=', 't_account_trans.AccCode')
            ->whereIn('t_account_trans.BC', $this->scope($user))
            ->whereIn('t_account_trans.trance_no', $rows->pluck('trance_no')->unique())
            ->whereIn('t_account_trans.trance_type', $rows->pluck('trance_type')->unique())
            ->where('t_account_trans.AccCode', '!=', $accountCode)
            ->get([
                't_account_trans.BC',
                't_account_trans.trance_no',
                't_account_trans.trance_type',
                'coa.code',
                'coa.description',
            ])
            ->groupBy(fn ($row) => "{$row->BC}|{$row->trance_type}|{$row->trance_no}");

        $runningBalance = $openingBalance;
        $mappedRows = $rows->map(function (TAccountTran $row) use (&$runningBalance, $counterparts) {
            $runningBalance += round((float) $row->dr_amount - (float) $row->cr_amount, 2);
            $relatedAccounts = $counterparts
                ->get("{$row->BC}|{$row->trance_type}|{$row->trance_no}", collect())
                ->map(fn ($account) => "{$account->code} {$account->description}")
                ->unique()
                ->values()
                ->all();

            return [
                'date' => Carbon::parse($row->Ddate)->format('Y-m-d'),
                'trance_type' => $row->trance_type,
                'trance_no' => $row->trance_no,
                'BC' => $row->BC,
                'reference_no' => $row->no,
                'cash_in' => round((float) $row->dr_amount, 2),
                'cash_out' => round((float) $row->cr_amount, 2),
                'running_balance' => $runningBalance,
                'counterpart_accounts' => $relatedAccounts,
                'uid' => $row->UID,
            ];
        })->values();

        return [
            'account' => [
                'code' => $account->code,
                'description' => $account->description,
            ],
            'filters' => compact('from', 'to'),
            'summary' => [
                'opening_balance' => $openingBalance,
                'cash_in' => round((float) $mappedRows->sum('cash_in'), 2),
                'cash_out' => round((float) $mappedRows->sum('cash_out'), 2),
                'closing_balance' => $mappedRows->isNotEmpty() ? $mappedRows->last()['running_balance'] : $openingBalance,
            ],
            'rows' => $mappedRows->all(),
        ];
    }

    public function dayEndPreview(User $user, string $date): array
    {
        $previous = DayEndBalance::query()
            ->where('BC', $user->BC)
            ->whereDateIndexed('close_date', '<', $date)
            ->orderByDesc('close_date')
            ->first();
        // First close of the branch: start from the cash ledger as it stood the day before, so an
        // opening cash balance brought in from the old system (Chart of Accounts → 1001) counts.
        $opening = $previous
            ? round((float) $previous->closing_balance, 2)
            : round((float) TAccountTran::query()
                ->where('BC', $user->BC)
                ->where('AccCode', AccountingService::CASH)
                ->whereDateIndexed('Ddate', '<', $date)
                ->sum(DB::raw('dr_amount - cr_amount')), 2);
        $cashTransactions = TAccountTran::query()
            ->where('BC', $user->BC)
            ->where('AccCode', AccountingService::CASH)
            ->whereDateIndexed('Ddate', $date);
        $cashIn = round((float) (clone $cashTransactions)->sum('dr_amount'), 2);
        $cashOut = round((float) (clone $cashTransactions)->sum('cr_amount'), 2);
        $allTransactions = TAccountTran::query()
            ->where('BC', $user->BC)
            ->whereDateIndexed('Ddate', $date);
        $totalDebits = round((float) (clone $allTransactions)->sum('dr_amount'), 2);
        $totalCredits = round((float) (clone $allTransactions)->sum('cr_amount'), 2);

        return [
            'date' => $date,
            'opening_balance' => $opening,
            'cash_in' => $cashIn,
            'cash_out' => $cashOut,
            'expected_closing' => round($opening + $cashIn - $cashOut, 2),
            'total_debits' => $totalDebits,
            'total_credits' => $totalCredits,
            'trial_balance_difference' => round($totalDebits - $totalCredits, 2),
            'already_closed' => DayEndBalance::query()
                ->where('BC', $user->BC)
                ->whereDateIndexed('close_date', $date)
                ->exists(),
        ];
    }

    /**
     * Everything recorded on one business day, for the day-close screen: the cash
     * position from dayEndPreview() plus the day's documents grouped into sections.
     */
    public function dayEndSummary(User $user, string $date): array
    {
        $date = Carbon::parse($date)->format('Y-m-d');
        $branch = $user->BC;
        $onDate = fn (string $table, string $column) => DB::table($table)
            ->where('BC', $branch)
            ->whereBetween($column, [$date, $date])
            ->orderBy('id')
            ->get();
        $row = fn ($reference, $party, $detail, $amount) => [
            'reference' => (string) $reference,
            'party' => $party,
            'detail' => $detail,
            'amount' => round((float) $amount, 2),
        ];
        $section = fn (string $key, string $title, $rows) => [
            'key' => $key,
            'title' => $title,
            'count' => count($rows),
            'total' => round((float) collect($rows)->sum('amount'), 2),
            'rows' => collect($rows)->values()->all(),
        ];
        $fromReportRows = fn (array $rows) => array_map(
            fn (array $item) => $row($item['id'], $item['customer'], $item['paymentMethod'], $item['amount']),
            $rows
        );

        $sections = [
            $section('sales', 'Sales invoices', $fromReportRows($this->salesReportRows($user, $date, $date))),
            $section('hp_sales', 'Hire purchase agreements', $onDate('t_hire_purchase_sums', 'invoice_date')
                ->map(fn ($r) => $row($r->invoice_no, $r->customer_name, $r->agreement_no, $r->net_amount))),
            $section('customer_collections', 'Customer payments', $fromReportRows($this->customerPaymentRows($user, $date, $date))),
            $section('hp_collections', 'HP installment payments', $fromReportRows($this->hpInstallmentPaymentRows($user, $date, $date))),
            $section('service_collections', 'Service payments', $fromReportRows($this->servicePaymentRows($user, $date, $date))),
            $section('sales_returns', 'Sales returns', $onDate('t_sales_return_sums', 'return_date')
                ->where('status', 'posted')
                ->map(fn ($r) => $row($r->return_no, null, "Invoice {$r->invoice_no}", $r->net_amount))),
            $section('purchases', 'Purchases', $fromReportRows($this->purchasesReportRows($user, $date, $date))),
            $section('supplier_payments', 'Supplier payments', $onDate('t_supplier_payments', 'Payment_date')
                ->where('status', 'posted')
                ->map(fn ($r) => $row($r->Payment_no, $r->Supplier_Name, $r->Payment_note, $r->Payment_Amount))),
            $section('expenses', 'Expenses', $onDate('t_expenses', 'Expense_date')
                ->where('status', 'posted')
                ->map(fn ($r) => $row($r->Expense_no, $r->ExpenseType, $r->Expense_note, $r->Expense_Amount))),
            $section('vouchers', 'Payment vouchers', $onDate('t_payment_vouchers', 'date')
                ->where('status', 'posted')
                ->map(fn ($r) => $row($r->invoice_no, null, $r->description, $r->amount))),
            $section('bank_entries', 'Bank entries', $onDate('t_bank_entries', 'date')
                ->where('status', 'posted')
                ->map(fn ($r) => $row($r->invoice_no, ucfirst(str_replace('_', ' ', $r->entry_type)), $r->description, $r->amount))),
        ];

        $cashLedger = TAccountTran::query()
            ->where('BC', $branch)
            ->where('AccCode', AccountingService::CASH);
        $cashEntries = (clone $cashLedger)
            ->whereDateIndexed('Ddate', $date)
            ->orderBy('id')
            ->get()
            ->map(fn (TAccountTran $r) => [
                'type' => $r->trance_type,
                'reference' => $r->trance_no,
                'cash_in' => round((float) $r->dr_amount, 2),
                'cash_out' => round((float) $r->cr_amount, 2),
                'user' => $r->UID,
            ])
            ->values()
            ->all();

        $closed = DayEndBalance::query()
            ->where('BC', $branch)
            ->whereDateIndexed('close_date', $date)
            ->with('closedBy:id,username')
            ->first();
        $latest = DayEndBalance::query()->where('BC', $branch)->orderByDesc('close_date')->first();
        $previous = DayEndBalance::query()
            ->where('BC', $branch)
            ->whereDateIndexed('close_date', '<', $date)
            ->orderByDesc('close_date')
            ->first();
        // The opening balance is the previous closing balance, so cash moved on
        // days in between that were never closed is not part of it.
        // With no earlier close, everything before the date is already in the opening balance.
        $skippedCash = $previous ? (clone $cashLedger)
            ->whereDateIndexed('Ddate', '<', $date)
            ->whereDateIndexed('Ddate', '>', $previous->close_date->format('Y-m-d'))
            ->sum(DB::raw('dr_amount - cr_amount')) : 0;

        return [
            ...$this->dayEndPreview($user, $date),
            'last_closed_date' => $latest?->close_date->format('Y-m-d'),
            'unclosed_cash_before' => round((float) $skippedCash, 2),
            'closed_record' => $closed,
            'sections' => $sections,
            'cash_entries' => $cashEntries,
            ...$this->cashierSessionSummary($user, $date),
        ];
    }

    /** Cashier sessions of the day and any still-open sessions that block the close. */
    private function cashierSessionSummary(User $user, string $date): array
    {
        $sessions = app(CashierSessionService::class);
        $open = $sessions->openSessionsUpTo($user->BC, $date);
        $handover = $sessions->pendingHandover($user->BC);

        return [
            'cashier_sessions' => $sessions->sessionsForDate($user->BC, $date),
            'open_sessions' => $open->map(fn ($s) => [
                'id' => $s->id,
                'session_no' => $s->session_no,
                'username' => $s->user?->username,
                'business_date' => $s->business_date?->format('Y-m-d'),
                'opened_at' => $s->opened_at?->toIso8601String(),
            ])->values()->all(),
            'drawer_cash' => $handover ? round((float) $handover->counted_cash, 2) : null,
        ];
    }

    public function closeDay(User $user, array $data): DayEndBalance
    {
        return DB::transaction(function () use ($user, $data) {
            $date = Carbon::parse($data['close_date'])->format('Y-m-d');
            if (Carbon::parse($date)->isFuture()) {
                throw ValidationException::withMessages(['close_date' => 'A future business day cannot be closed.']);
            }
            if (DayEndBalance::query()->where('BC', $user->BC)->whereDateIndexed('close_date', $date)->exists()) {
                throw ValidationException::withMessages(['close_date' => 'This business day is already closed.']);
            }
            $latest = DayEndBalance::query()->where('BC', $user->BC)->orderByDesc('close_date')->first();
            if ($latest && Carbon::parse($date)->lte($latest->close_date)) {
                throw ValidationException::withMessages(['close_date' => 'Close days in chronological order.']);
            }

            $preview = $this->dayEndPreview($user, $date);
            if (abs((float) $preview['trial_balance_difference']) > 0.009) {
                throw ValidationException::withMessages(['ledger' => 'The ledger is not balanced for this date.']);
            }
            $counted = round((float) $data['counted_cash'], 2);

            $cashierSessions = app(CashierSessionService::class);
            $cashierSessions->assertCanCloseDay($user->BC, $date);
            $cashierSessions->settleHandovers($user->BC);

            return DayEndBalance::create([
                'BC' => $user->BC,
                'close_date' => $date,
                'opening_balance' => $preview['opening_balance'],
                'closing_balance' => $preview['expected_closing'],
                'counted_cash' => $counted,
                'variance' => round($counted - (float) $preview['expected_closing'], 2),
                'total_dr' => $preview['total_debits'],
                'total_cr' => $preview['total_credits'],
                'notes' => $data['notes'] ?? null,
                'closed_by' => $user->id,
            ]);
        });
    }

    private function dailyTotals(
        string $table,
        string $dateColumn,
        string $amountColumn,
        string|array $branch,
        string $from,
        string $to,
        bool $postedOnly = false
    ): Collection {
        return DB::table($table)
            ->selectRaw("{$dateColumn} as report_date, SUM({$amountColumn}) as total, COUNT(*) as record_count")
            ->whereIn('BC', (array) $branch)
            ->when($postedOnly, fn ($query) => $query->where('status', 'posted'))
            ->whereBetween($dateColumn, [$from, $to])
            ->groupBy($dateColumn)
            ->get()
            ->map(fn ($row) => ['date' => $row->report_date, 'total' => (float) $row->total, 'count' => (int) $row->record_count]);
    }

    /**
     * Totals keyed by month number (1-12). Grouped in PHP so it works the same
     * on MySQL and SQLite.
     *
     * @return array<int, float>
     */
    private function monthlyTotals(
        string $table,
        string $dateColumn,
        string $amountColumn,
        string|array $branch,
        string $from,
        string $to
    ): array {
        $totals = [];
        foreach ($this->dailyTotals($table, $dateColumn, $amountColumn, $branch, $from, $to) as $row) {
            $month = (int) substr((string) $row['date'], 5, 2);
            $totals[$month] = ($totals[$month] ?? 0) + $row['total'];
        }

        return $totals;
    }

    private function movementLabel(string $transCode): string
    {
        return match ($transCode) {
            'OPS' => 'Opening stock',
            'GRN' => 'Goods received',
            'TRF-IN' => 'Transfer in',
            'TRF-OUT' => 'Transfer out',
            'INV' => 'Sales invoice',
            'SAL-RET' => 'Sales return',
            'PUR-RET' => 'Purchase return',
            'HP-SALE' => 'Hire purchase issue',
            'HP-RET' => 'Hire purchase return',
            'ADJ' => 'Stock adjustment',
            default => $transCode,
        };
    }

    private function decodeJsonList(mixed $value): array
    {
        if (is_array($value)) {
            return array_values(array_filter($value, fn ($item) => filled($item)));
        }

        if (! is_string($value) || trim($value) === '') {
            return [];
        }

        $decoded = json_decode($value, true);

        return is_array($decoded)
            ? array_values(array_filter($decoded, fn ($item) => filled($item)))
            : [];
    }
}
