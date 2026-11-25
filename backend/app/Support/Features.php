<?php

namespace App\Support;

use App\Models\SystemFeature;
use Illuminate\Support\Facades\Cache;

/**
 * Per-installation feature switches. Only the developer account can switch these on or off.
 *
 * - Paid add-ons (PREMIUM) stay visible to client users with a "premium" lock badge.
 * - Optional modules are simply hidden until the developer enables them, so one codebase
 *   can serve every client (e.g. Stylo keeps the original HP flow while others get the new one).
 *
 * Every flag defaults to OFF. Reads are one cached query (see all()), so checks are cheap.
 */
class Features
{
    public const SMS = 'sms';
    public const WHOLESALE_PRICING = 'wholesale_pricing';
    public const CUSTOM_HP_SCHEME = 'custom_hp_scheme';
    public const HP_EXTRAS = 'hp_extras';
    public const INSTALLMENT_RECEIPTS = 'installment_receipts';
    public const HP_MONTHLY_INTEREST = 'hp_monthly_interest';

    public const ALL = [
        self::SMS => 'SMS Notifications',
        self::WHOLESALE_PRICING => 'Wholesale Pricing',
        self::CUSTOM_HP_SCHEME => 'Custom HP Scheme',
        self::HP_EXTRAS => 'Hire Purchase Extras',
        self::INSTALLMENT_RECEIPTS => 'Installment Receipts & Corrections',
        self::HP_MONTHLY_INTEREST => 'Monthly HP Interest Rate',
    ];

    public const DESCRIPTIONS = [
        self::SMS => 'Text customers on payments, due-date reminders and arrears.',
        self::WHOLESALE_PRICING => 'Wholesale and retail prices per item and batch, wholesale ranges on GRN, price-type toggle on sales and hire purchase, discount range hints.',
        self::CUSTOM_HP_SCHEME => 'Enter custom scheme terms on a hire purchase agreement instead of only picking a saved scheme.',
        self::HP_EXTRAS => 'Split down payment, optional guarantors, paid interest on pay-at-once, and customers available as guarantors.',
        self::INSTALLMENT_RECEIPTS => 'Printable installment receipts and Receipt Corrections (edit / cancel receipts, granted per role).',
        self::HP_MONTHLY_INTEREST => 'ON: scheme rate is monthly (interest = principal x rate x installments). OFF: rate is a flat total (interest = principal x rate).',
    ];

    /** Paid add-ons: shown locked to client users. All other features are hidden while off. */
    public const PREMIUM = [self::SMS];

    private const CACHE_KEY = 'system_features.enabled';

    public static function enabled(string $key): bool
    {
        return (bool) (self::all()[$key] ?? false);
    }

    /** @return array<string, bool> */
    public static function all(): array
    {
        $stored = Cache::rememberForever(self::CACHE_KEY, fn () => SystemFeature::query()
            ->pluck('enabled', 'key')
            ->map(fn ($enabled) => (bool) $enabled)
            ->all());

        return collect(self::ALL)
            ->map(fn ($label, $key) => (bool) ($stored[$key] ?? false))
            ->all();
    }

    public static function settings(string $key): array
    {
        $settings = SystemFeature::query()->where('key', $key)->value('settings');

        if (is_string($settings)) {
            $settings = json_decode($settings, true);
        }

        return is_array($settings) ? $settings : [];
    }

    /** Settings key on the SMS feature: lets client users open the SMS setup page. */
    public const SMS_CLIENT_SETUP = 'client_setup';

    public static function smsSetupVisible(): bool
    {
        return self::enabled(self::SMS)
            && (bool) (self::settings(self::SMS)[self::SMS_CLIENT_SETUP] ?? false);
    }

    public static function forget(): void
    {
        Cache::forget(self::CACHE_KEY);
    }
}
