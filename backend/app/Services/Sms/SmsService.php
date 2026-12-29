<?php

namespace App\Services\Sms;

use App\Models\Company;
use App\Models\Customer;
use App\Models\SmsLog;
use App\Models\SystemFeature;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use App\Models\TInvoiceSum;
use App\Models\User;
use App\Support\Features;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Customer SMS notifications (paid "sms" feature). Every public notify* method
 * swallows errors so a failed SMS never breaks a payment.
 */
class SmsService
{
    public const DEFAULT_SETTINGS = [
        'company_name' => '',
        'send_payment' => true,
        'send_arrears' => true,
        'send_reminder' => true,
        'send_sale' => true,
        'send_credit_sale' => true,
        'send_down_payment' => true,
        'reminder_days_before' => 3,
        'arrears_repeat_days' => 7,
        'templates' => [
            'sale' => 'Dear {customer_name}, thank you for your purchase. Invoice {invoice_no} amount Rs.{amount} paid. - {company_name}',
            'credit_sale' => 'Dear {customer_name}, invoice {invoice_no} Rs.{amount}. Paid Rs.{paid_amount}, credit balance Rs.{balance}. - {company_name}',
            'down_payment' => 'Dear {customer_name}, down payment Rs.{paid_amount} received for agreement {invoice_no}. Balance Rs.{balance}. - {company_name}',
            'payment' => 'Dear {customer_name}, we received Rs.{paid_amount} for {invoice_no}. Balance: Rs.{balance}. Thank you - {company_name}',
            'invoice_payment' => 'Dear {customer_name}, we received Rs.{paid_amount} for {invoice_no}. Outstanding balance: Rs.{balance}. Thank you - {company_name}',
            'advance' => 'Dear {customer_name}, we received an advance payment of Rs.{paid_amount} (Ref {invoice_no}). Thank you - {company_name}',
            'arrears' => 'Dear {customer_name}, your installment for {invoice_no} of Rs.{arrears_amount} is overdue since {due_date}. Please settle soon - {company_name}',
            'reminder' => 'Dear {customer_name}, your installment of Rs.{amount} for {invoice_no} is due on {due_date} - {company_name}',
            'recovery_payment' => 'Dear {customer_name}, your payment of Rs.{paid_amount} for {invoice_no} is done. Outstanding balance: Rs.{balance}. Thank you - {company_name}',
        ],
    ];

    public const PLACEHOLDERS = [
        '{customer_name}', '{invoice_no}', '{amount}', '{paid_amount}', '{balance}',
        '{due_date}', '{arrears_amount}', '{company_name}',
    ];

    public function __construct(private readonly NotifyLkClient $client)
    {
    }

    public function settings(): array
    {
        $stored = Features::settings(Features::SMS);
        $settings = array_replace(self::DEFAULT_SETTINGS, $stored);
        $settings['templates'] = array_replace(self::DEFAULT_SETTINGS['templates'], $stored['templates'] ?? []);

        // Access flag managed by the developer, not an SMS setting.
        unset($settings[Features::SMS_CLIENT_SETUP]);

        return $settings;
    }

    /** Validation rules shared by the developer and client SMS setup pages. */
    public static function validationRules(): array
    {
        return [
            'company_name' => ['nullable', 'string', 'max:60'],
            'send_payment' => ['required', 'boolean'],
            'send_arrears' => ['required', 'boolean'],
            'send_reminder' => ['required', 'boolean'],
            'send_sale' => ['sometimes', 'boolean'],
            'send_credit_sale' => ['sometimes', 'boolean'],
            'send_down_payment' => ['sometimes', 'boolean'],
            'reminder_days_before' => ['required', 'integer', 'between:1,30'],
            'arrears_repeat_days' => ['required', 'integer', 'between:1,60'],
            'templates' => ['required', 'array'],
            'templates.*' => ['required', 'string', 'max:480'],
        ];
    }

    /** Clean validated input from validationRules() before saving. */
    public static function normaliseInput(array $validated): array
    {
        $validated['company_name'] = (string) ($validated['company_name'] ?? '');
        $validated['templates'] = collect($validated['templates'])
            ->only(array_keys(self::DEFAULT_SETTINGS['templates']))
            ->all();

        return $validated;
    }

    public function saveSettings(array $settings): array
    {
        $current = $this->settings();
        $settings['templates'] = array_replace($current['templates'], $settings['templates'] ?? []);
        unset($settings[Features::SMS_CLIENT_SETUP]);

        $merged = array_replace($current, $settings);
        $stored = Features::settings(Features::SMS);
        if (array_key_exists(Features::SMS_CLIENT_SETUP, $stored)) {
            $merged[Features::SMS_CLIENT_SETUP] = (bool) $stored[Features::SMS_CLIENT_SETUP];
        }

        $feature = SystemFeature::firstOrCreate(['key' => Features::SMS]);
        $feature->settings = $merged;
        $feature->save();

        return $this->settings();
    }

    /** Turn the client-facing SMS setup page on or off. */
    public function setClientSetup(bool $enabled): void
    {
        $feature = SystemFeature::firstOrCreate(['key' => Features::SMS]);
        $settings = is_array($feature->settings) ? $feature->settings : [];
        $settings[Features::SMS_CLIENT_SETUP] = $enabled;
        $feature->settings = $settings;
        $feature->save();
    }

    public function isConfigured(): bool
    {
        return $this->client->isConfigured();
    }

    public function render(string $template, array $vars): string
    {
        $vars['company_name'] ??= $this->companyName();
        $replace = [];
        foreach ($vars as $key => $value) {
            $replace['{'.$key.'}'] = is_float($value) || is_int($value)
                ? number_format((float) $value, 2)
                : (string) $value;
        }

        return trim(strtr($template, $replace));
    }

    /**
     * Send one SMS and log it. Never throws.
     *
     * @return string sent|failed|skipped|disabled
     */
    public function send(string $type, ?string $phone, string $message, array $refs = [], ?User $user = null, bool $force = false): string
    {
        return $this->dispatch($type, $phone, $message, $refs, $user, $force, false);
    }

    /**
     * Like send(), but during a web request the gateway call happens after the
     * response has gone out (PHP-FPM), so a payment save never waits up to the
     * gateway timeout. The feature and phone checks still run now. Outside a
     * routed request (cron, artisan) the SMS is sent at once, as before.
     *
     * @return string queued|sent|failed|skipped|disabled
     */
    public function sendAfterResponse(string $type, ?string $phone, string $message, array $refs = [], ?User $user = null): string
    {
        $inHttpRequest = app()->resolved('request') && request()->route() !== null;

        return $this->dispatch($type, $phone, $message, $refs, $user, false, $inHttpRequest);
    }

    private function dispatch(string $type, ?string $phone, string $message, array $refs, ?User $user, bool $force, bool $defer): string
    {
        if (!$force && !Features::enabled(Features::SMS)) {
            return 'disabled';
        }

        try {
            $to = NotifyLkClient::normalisePhone($phone);
            if (!$to) {
                $this->log($type, $phone, $message, 'skipped', 'Invalid or missing phone number.', $refs, $user);

                return 'skipped';
            }

            if ($defer) {
                app()->terminating(fn () => $this->deliver($type, $to, $message, $refs, $user));

                return 'queued';
            }

            return $this->deliver($type, $to, $message, $refs, $user);
        } catch (Throwable $e) {
            Log::warning('SMS send failed', ['type' => $type, 'error' => $e->getMessage()]);

            return 'failed';
        }
    }

    /** Call the gateway and log the result. Never throws. */
    private function deliver(string $type, string $to, string $message, array $refs, ?User $user): string
    {
        try {
            $result = $this->client->send($to, $message);
            $status = $result['ok'] ? 'sent' : 'failed';
            $this->log($type, $to, $message, $status, $result['response'], $refs, $user);

            return $status;
        } catch (Throwable $e) {
            Log::warning('SMS send failed', ['type' => $type, 'error' => $e->getMessage()]);

            return 'failed';
        }
    }

    /**
     * Payment receipt for an HP agreement (installment, down payment or settlement).
     */
    public function notifyHpPayment(THirePurchaseSum $agreement, float $paidAmount, User $user): string
    {
        return $this->guard(function () use ($agreement, $paidAmount, $user) {
            $settings = $this->settings();
            if (!$settings['send_payment'] || $paidAmount <= 0) {
                return 'disabled';
            }

            $message = $this->render($settings['templates']['payment'], [
                'customer_name' => $agreement->customer_name,
                'invoice_no' => $agreement->agreement_no ?: $agreement->invoice_no,
                'paid_amount' => $paidAmount,
                'amount' => $paidAmount,
                'balance' => (float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding,
            ]);

            return $this->sendAfterResponse('payment', $this->hpPhone($agreement), $message, [
                'invoice_no' => $agreement->invoice_no,
                'customer_code' => $agreement->customer_code,
                'customer_name' => $agreement->customer_name,
                'BC' => $agreement->BC,
            ], $user);
        });
    }

    /**
     * Payment-done confirmation for a field cash collection (hp-recovering app).
     */
    public function notifyRecoveryPayment(THirePurchaseSum $agreement, float $paidAmount, User $user): string
    {
        return $this->guard(function () use ($agreement, $paidAmount, $user) {
            $settings = $this->settings();
            if (!$settings['send_payment'] || $paidAmount <= 0) {
                return 'disabled';
            }

            $message = $this->render($settings['templates']['recovery_payment'], [
                'customer_name' => $agreement->customer_name,
                'invoice_no' => $agreement->agreement_no ?: $agreement->invoice_no,
                'paid_amount' => $paidAmount,
                'amount' => $paidAmount,
                'balance' => (float) $agreement->outstanding_amount,
            ]);

            return $this->send('recovery_payment', $this->hpPhone($agreement), $message, [
                'invoice_no' => $agreement->invoice_no,
                'customer_code' => $agreement->customer_code,
                'customer_name' => $agreement->customer_name,
                'BC' => $agreement->BC,
            ], $user);
        });
    }

    /**
     * Down payment receipt when an HP agreement is created.
     */
    public function notifyDownPayment(THirePurchaseSum $agreement, float $paidAmount, User $user): string
    {
        return $this->guard(function () use ($agreement, $paidAmount, $user) {
            $settings = $this->settings();
            if (!$settings['send_down_payment'] || $paidAmount <= 0) {
                return 'disabled';
            }

            $message = $this->render($settings['templates']['down_payment'], [
                'customer_name' => $agreement->customer_name,
                'invoice_no' => $agreement->agreement_no ?: $agreement->invoice_no,
                'paid_amount' => $paidAmount,
                'amount' => $paidAmount,
                // A split down payment's unpaid part is still owed on top of the installments.
                'balance' => (float) $agreement->outstanding_amount + (float) $agreement->down_payment_outstanding,
            ]);

            return $this->sendAfterResponse('down_payment', $this->hpPhone($agreement), $message, [
                'invoice_no' => $agreement->invoice_no,
                'customer_code' => $agreement->customer_code,
                'customer_name' => $agreement->customer_name,
                'BC' => $agreement->BC,
            ], $user);
        });
    }

    /**
     * New sales invoice: "sale" when fully paid, "credit_sale" when a credit balance remains.
     */
    public function notifySalesInvoice(TInvoiceSum $invoice, User $user): string
    {
        return $this->guard(function () use ($invoice, $user) {
            $settings = $this->settings();
            $credit = round((float) $invoice->Credite, 2);
            $template = $credit > 0.009 ? 'credit_sale' : 'sale';
            if (!$settings['send_'.$template]) {
                return 'disabled';
            }

            $phone = $invoice->Customer_Phone;
            if (!NotifyLkClient::normalisePhone($phone) && $invoice->customer_code) {
                $phone = Customer::query()
                    ->where('Code', $invoice->customer_code)
                    ->value('phone');
            }

            $message = $this->render($settings['templates'][$template], [
                'customer_name' => (string) $invoice->Customer_Name,
                'invoice_no' => (string) $invoice->Invoice_no,
                'amount' => (float) $invoice->Net_Amount,
                'paid_amount' => (float) $invoice->paid_amount,
                'balance' => $credit,
            ]);

            return $this->sendAfterResponse($template, $phone, $message, [
                'invoice_no' => $invoice->Invoice_no,
                'customer_code' => $invoice->customer_code,
                'customer_name' => $invoice->Customer_Name,
                'BC' => $invoice->BC,
            ], $user);
        });
    }

    /**
     * Payment receipt for sales invoice payments ("invoice_payment") and customer advances ("advance").
     */
    public function notifyCustomerPayment(string $template, string $customerCode, string $reference, float $paidAmount, float $balance, User $user): string
    {
        return $this->guard(function () use ($template, $customerCode, $reference, $paidAmount, $balance, $user) {
            $settings = $this->settings();
            if (!$settings['send_payment'] || $paidAmount <= 0) {
                return 'disabled';
            }

            $customer = Customer::query()->where('Code', $customerCode)->first();
            $message = $this->render($settings['templates'][$template], [
                'customer_name' => $customer?->name ?? '',
                'invoice_no' => $reference,
                'paid_amount' => $paidAmount,
                'amount' => $paidAmount,
                'balance' => $balance,
            ]);

            return $this->sendAfterResponse($template === 'advance' ? 'advance' : 'payment', $customer?->phone, $message, [
                'invoice_no' => $reference,
                'customer_code' => $customerCode,
                'customer_name' => $customer?->name,
                'BC' => $user->BC,
            ], $user);
        });
    }

    /**
     * Arrears SMS for one agreement: total overdue balance and the oldest overdue date.
     */
    public function notifyArrears(THirePurchaseSum $agreement, ?User $user = null, bool $manual = false, bool $afterResponse = false): string
    {
        return $this->guard(function () use ($agreement, $user, $manual, $afterResponse) {
            $settings = $this->settings();
            if (!$manual && !$settings['send_arrears']) {
                return 'disabled';
            }

            $overdue = TInstalment::query()
                ->where('invoice_no', $agreement->invoice_no)
                ->where('BC', $agreement->BC)
                ->whereIn('status', ['pending', 'partial'])
                ->whereDateIndexed('instalment_date', '<', today())
                ->orderBy('instalment_date')
                ->get(['id', 'instalment_date', 'balance_amount']);
            if ($overdue->isEmpty()) {
                return 'skipped';
            }

            $arrears = round((float) $overdue->sum('balance_amount'), 2);
            $message = $this->render($settings['templates']['arrears'], [
                'customer_name' => $agreement->customer_name,
                'invoice_no' => $agreement->agreement_no ?: $agreement->invoice_no,
                'arrears_amount' => $arrears,
                'amount' => $arrears,
                'balance' => (float) $agreement->outstanding_amount,
                'due_date' => Carbon::parse($overdue->first()->instalment_date)->format('Y-m-d'),
            ]);

            $send = $afterResponse ? $this->sendAfterResponse(...) : $this->send(...);

            return $send($manual ? 'manual' : 'arrears', $this->hpPhone($agreement), $message, [
                'invoice_no' => $agreement->invoice_no,
                'instalment_id' => $overdue->first()->id,
                'customer_code' => $agreement->customer_code,
                'customer_name' => $agreement->customer_name,
                'BC' => $agreement->BC,
            ], $user);
        });
    }

    public function notifyDueReminder(TInstalment $instalment, THirePurchaseSum $agreement): string
    {
        return $this->guard(function () use ($instalment, $agreement) {
            $settings = $this->settings();
            if (!$settings['send_reminder']) {
                return 'disabled';
            }

            $message = $this->render($settings['templates']['reminder'], [
                'customer_name' => $agreement->customer_name,
                'invoice_no' => $agreement->agreement_no ?: $agreement->invoice_no,
                'amount' => (float) $instalment->balance_amount,
                'balance' => (float) $agreement->outstanding_amount,
                'due_date' => Carbon::parse($instalment->instalment_date)->format('Y-m-d'),
            ]);

            return $this->send('reminder', $this->hpPhone($agreement), $message, [
                'invoice_no' => $agreement->invoice_no,
                'instalment_id' => $instalment->id,
                'customer_code' => $agreement->customer_code,
                'customer_name' => $agreement->customer_name,
                'BC' => $agreement->BC,
            ]);
        });
    }

    /**
     * Suffix appended to a payment response message so the cashier sees the SMS result.
     */
    public static function statusLabel(string $status): string
    {
        return match ($status) {
            'sent' => ' SMS sent to customer.',
            'queued' => ' SMS is being sent to the customer.',
            'failed' => ' SMS could not be sent (see SMS log).',
            'skipped' => ' SMS not sent: customer has no valid phone number.',
            default => '',
        };
    }

    private function hpPhone(THirePurchaseSum $agreement): ?string
    {
        if (NotifyLkClient::normalisePhone($agreement->customer_phone)) {
            return $agreement->customer_phone;
        }

        return Customer::query()
            ->where('Code', $agreement->customer_code)
            ->value('phone');
    }

    private function companyName(): string
    {
        $configured = trim((string) ($this->settings()['company_name'] ?? ''));

        return $configured !== '' ? $configured : (string) (Company::query()->value('name') ?? config('app.name'));
    }

    private function guard(callable $callback): string
    {
        if (!Features::enabled(Features::SMS)) {
            return 'disabled';
        }

        try {
            return $callback();
        } catch (Throwable $e) {
            Log::warning('SMS notification failed', ['error' => $e->getMessage()]);

            return 'failed';
        }
    }

    private function log(string $type, ?string $phone, string $message, string $status, ?string $response, array $refs, ?User $user): void
    {
        SmsLog::create([
            'type' => $type,
            'phone' => $phone ? mb_substr($phone, 0, 20) : null,
            'message' => $message,
            'status' => $status,
            'response' => $response,
            'invoice_no' => $refs['invoice_no'] ?? null,
            'instalment_id' => $refs['instalment_id'] ?? null,
            'customer_code' => $refs['customer_code'] ?? null,
            'customer_name' => $refs['customer_name'] ?? null,
            'BC' => $refs['BC'] ?? $user?->BC,
            'sent_by' => $user?->username ?? 'system',
        ]);
    }
}
