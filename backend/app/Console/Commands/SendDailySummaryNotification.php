<?php

namespace App\Console\Commands;

use App\Models\AppNotification;
use App\Models\DeviceToken;
use App\Models\StockAdjustment;
use App\Models\TExpense;
use App\Models\TInvoiceSum;
use App\Models\TPurchasesSum;
use App\Services\Notifications\ExpoPushService;
use Illuminate\Console\Command;

/**
 * Pushes each branch's daily sales/purchases/expenses/stock snapshot to
 * every registered device on that branch. Scheduled for 19:00 in routes/console.php.
 */
class SendDailySummaryNotification extends Command
{
    protected $signature = 'notify:daily-summary';
    protected $description = "Send today's sales/purchases/expenses/stock summary push notification to each branch.";

    public function __construct(private readonly ExpoPushService $push)
    {
        parent::__construct();
    }

    public function handle(): int
    {
        $today = today()->toDateString();

        $branches = DeviceToken::query()
            ->join('users', 'users.id', '=', 'device_tokens.user_id')
            ->distinct()
            ->pluck('users.BC');

        foreach ($branches as $bc) {
            $tokens = DeviceToken::query()
                ->join('users', 'users.id', '=', 'device_tokens.user_id')
                ->where('users.BC', $bc)
                ->select('device_tokens.*')
                ->get();

            if ($tokens->isEmpty()) {
                continue;
            }

            $sales = (float) TInvoiceSum::query()->where('BC', $bc)->where('Invoice_date', $today)->sum('Net_Amount');
            $salesCount = TInvoiceSum::query()->where('BC', $bc)->where('Invoice_date', $today)->count();
            $purchases = (float) TPurchasesSum::query()->where('BC', $bc)->where('Invoice_date', $today)->sum('Net_Amount');
            $expenses = (float) TExpense::query()->where('BC', $bc)->where('status', 'posted')->where('Expense_date', $today)->sum('Expense_Amount');
            $stockAlerts = StockAdjustment::query()->where('BC', $bc)->whereDate('created_at', $today)->count();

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
                'period' => 'today',
            ];

            $this->push->sendToTokens($tokens, "Today's Summary", $body, $data);

            foreach ($tokens->pluck('user_id')->unique() as $userId) {
                AppNotification::create([
                    'user_id' => $userId,
                    'title' => "Today's Summary",
                    'body' => $body,
                    'data' => $data,
                ]);
            }

            $this->line("Branch {$bc}: sent to {$tokens->count()} device(s).");
        }

        return self::SUCCESS;
    }
}
