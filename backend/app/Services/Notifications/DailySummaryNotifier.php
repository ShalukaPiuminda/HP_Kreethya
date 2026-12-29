<?php

namespace App\Services\Notifications;

use App\Models\AppNotification;
use App\Models\DeviceToken;
use App\Models\StockAdjustment;
use App\Models\TExpense;
use App\Models\TInvoiceSum;
use App\Models\TPurchasesSum;

/**
 * Builds and sends a branch's sales/purchases/expenses/stock summary for a
 * given business day — fired from ReportingController::closeDay once a day
 * is actually closed, rather than on a fixed clock time.
 */
class DailySummaryNotifier
{
    public function __construct(private readonly ExpoPushService $push)
    {
    }

    public function notifyBranch(string $bc, string $date): void
    {
        $tokens = DeviceToken::query()
            ->join('users', 'users.id', '=', 'device_tokens.user_id')
            ->where('users.BC', $bc)
            ->where('device_tokens.app', 'admin')
            ->select('device_tokens.*')
            ->get();

        if ($tokens->isEmpty()) {
            return;
        }

        $sales = (float) TInvoiceSum::query()->where('BC', $bc)->where('is_opening', false)->where('Invoice_date', $date)->sum('Net_Amount');
        $salesCount = TInvoiceSum::query()->where('BC', $bc)->where('is_opening', false)->where('Invoice_date', $date)->count();
        $purchases = (float) TPurchasesSum::query()->where('BC', $bc)->where('is_opening', false)->where('Invoice_date', $date)->sum('Net_Amount');
        $expenses = (float) TExpense::query()->where('BC', $bc)->where('status', 'posted')->where('Expense_date', $date)->sum('Expense_Amount');
        $stockAlerts = StockAdjustment::query()->where('BC', $bc)->whereDateIndexed('created_at', $date)->count();

        $body = sprintf(
            'Sales Rs %s (%d) | Purchases Rs %s | Expenses Rs %s%s',
            number_format($sales, 2),
            $salesCount,
            number_format($purchases, 2),
            number_format($expenses, 2),
            $stockAlerts > 0 ? " | Stock alerts: {$stockAlerts}" : ''
        );

        $data = [
            'screen' => 'reports',
            'category' => 'summary',
            'period' => 'custom',
            'from' => $date,
            'to' => $date,
        ];

        $this->push->sendToTokens($tokens, 'Day Closed — Summary', $body, $data);

        foreach ($tokens->pluck('user_id')->unique() as $userId) {
            AppNotification::create([
                'user_id' => $userId,
                'title' => 'Day Closed — Summary',
                'body' => $body,
                'data' => $data,
            ]);
        }
    }
}
