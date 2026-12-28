<?php

namespace App\Services;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

class MobileDashboardService
{
    public const METRICS = ['sales', 'advances', 'credit_receipts', 'hp_collections', 'purchases', 'expenses', 'net_cash_flow'];

    // Details and charts aggregate the same branch-scoped source rows.
    private function rows(string $metric, string|array $branch, string $from, string $to): Builder
    {
        $settled = 'COALESCE(Cash_Pay,0) + COALESCE(card_payment,0) + COALESCE(Cheque,0) + COALESCE(bank_transfer,0) + COALESCE(advance_applied,0)';
        [$table, $date, $ref, $label, $amount] = match ($metric) {
            'sales' => ['t_invoice_sums', 'Invoice_date', 'Invoice_no', 'Customer_Name', 'Net_Amount'],
            'purchases' => ['t_purchases_sums', 'Invoice_date', 'Invoice_no', 'Customer_Name', 'Net_Amount'],
            'advances' => ['t_advanc_cus_payments', 'payment_date', 'payment_no', 'customer_name', 'amount'],
            'credit_receipts' => ['t_customer_payments', 'Payment_date', 'Payment_no', 'Customer_Name', 'Payment_Amount'],
            'hp_collections' => ['t_hp_installment_payments', 'payment_date', 'COALESCE(collection_no, payment_no)', 'h.customer_name', 'total_amount'],
            'expenses' => ['t_expenses', 'Expense_date', 'Expense_no', 'COALESCE(Expense_note, ExpenseType)', 'Expense_Amount'],
            'net_cash_flow' => ['t_account_trans', 'Ddate', 'trance_no', 'AccCode', 'dr_amount - cr_amount'],
        };
        $query = DB::table($table)->whereIn("$table.BC", (array) $branch)->whereBetween($date, [$from, $to])
            ->selectRaw("$table.id as id, $date as day, $ref as reference, $label as label, $amount as amount");
        if ($metric === 'expenses') {
            $query->where("$table.status", 'posted');
        }
        if ($metric === 'sales' || $metric === 'purchases') {
            // Opening balances from the old system are not sales or purchases of this period.
            $query->where("$table.is_opening", false);
        }
        if ($metric === 'sales') {
            $query->selectRaw("CASE WHEN ($settled) > Net_Amount THEN Net_Amount ELSE ($settled) END as settled");
        }
        if ($metric === 'hp_collections') {
            $query->leftJoin('t_hire_purchase_sums as h', function ($join) use ($table) {
                $join->on('h.invoice_no', '=', "$table.invoice_no")->on('h.BC', '=', "$table.BC");
            })->where("$table.status", 'posted')->addSelect("$table.invoice_no as invoice", 'h.agreement_no', 'h.customer_code');
            return DB::query()->fromSub($query, 'allocations')
                ->selectRaw('MIN(id) as id, day, reference, label, SUM(amount) as amount, invoice, agreement_no, customer_code')
                ->groupBy('day', 'reference', 'label', 'invoice', 'agreement_no', 'customer_code');
        }
        if ($metric === 'advances') {
            $query->where("$table.is_opening", false);
            // Historic advances predate tender columns. Store-credit refunds have
            // zero tender and a system-generated refund note from SalesService.
            $query->where(function ($receipts) {
                $receipts->whereNull('payment_note')
                    ->orWhere('payment_note', 'not like', 'Store credit from sales return %')
                    ->orWhereRaw('COALESCE(cash_payment,0)+COALESCE(card_payment,0)+COALESCE(cheque_payment,0)+COALESCE(bank_transfer,0) > 0');
            });
        }
        if ($metric === 'expenses') {
            $query->where('status', 'posted');
        }
        if ($metric === 'net_cash_flow') {
            $query->whereIn('AccCode', [AccountingService::CASH, AccountingService::BANK]);
        }
        return $query;
    }

    public function details(string $metric, string|array $branch, string $from, string $to)
    {
        $rows = $this->rows($metric, $branch, $from, $to);
        $page = (clone $rows)->orderByDesc('day')->orderByDesc('id')->simplePaginate(50);
        if ($metric === 'hp_collections' && $page->isNotEmpty()) {
            $customerTotals = DB::query()->fromSub($rows, 'receipts')
                ->whereIn('customer_code', $page->getCollection()->pluck('customer_code')->unique())
                ->groupBy('customer_code')->selectRaw('customer_code, SUM(amount) as total')->pluck('total', 'customer_code');
            foreach ($page as $receipt) {
                $receipt->customer_total = $customerTotals->get($receipt->customer_code);
            }
        }
        return $page;
    }

    public function overview(string|array $branch, string $from, string $to): array
    {
        $result = [];
        foreach (self::METRICS as $metric) {
            $daily = DB::query()->fromSub($this->rows($metric, $branch, $from, $to), 'records')
                ->selectRaw('day as date, SUM(amount) as total, COUNT(*) as count')->groupBy('day')->orderBy('day');
            if ($metric === 'sales') {
                $daily->selectRaw('SUM(settled) as cash');
            }
            $rows = $daily->get();
            $result[$metric] = round($rows->sum('total'), 2);
            $result['daily_'.$metric] = $rows;
            if ($metric === 'sales') {
                $result['cash_sales'] = round($rows->sum('cash'), 2);
                $result['credit_sales'] = round($result['sales'] - $result['cash_sales'], 2);
            }
            if ($metric === 'hp_collections') {
                $result['payment_count'] = $rows->sum('count');
            }
        }
        $result['collections'] = round($result['advances'] + $result['credit_receipts'], 2);
        $result['daily_collections'] = $result['daily_advances']->concat($result['daily_credit_receipts'])
            ->groupBy('date')->sortKeys()->map(fn ($rows, $date) => ['date' => $date, 'total' => round($rows->sum('total'), 2), 'count' => $rows->sum('count')])->values();
        return $result;
    }
}
