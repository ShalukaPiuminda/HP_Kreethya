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
    public const PRINT_DESIGNER = 'print_designer';
    public const SMS = 'sms';
    public const WHOLESALE_PRICING = 'wholesale_pricing';
    public const CUSTOM_HP_SCHEME = 'custom_hp_scheme';
    public const SPLIT_DOWN_PAYMENT = 'split_down_payment';
    public const OPTIONAL_GUARANTORS = 'optional_guarantors';
    public const PAID_INTEREST_ON_PAY_AT_ONCE = 'paid_interest_on_pay_at_once';
    public const CUSTOMERS_AS_GUARANTORS = 'customers_as_guarantors';
    public const INSTALLMENT_RECEIPTS = 'installment_receipts';
    public const INSTALLMENT_CORRECTIONS = 'installment_corrections';
    public const HP_MONTHLY_INTEREST = 'hp_monthly_interest';
    public const HP_INTEREST_ON_DOCUMENT_CHARGE = 'hp_interest_on_document_charge';
    public const SELL_ABOVE_MAX_PRICE = 'sell_above_max_price';
    public const PURCHASE_RETURN = 'purchase_return';
    public const SALES_INVOICE_EDIT = 'sales_invoice_edit';
    public const HP_AGREEMENT_EDIT = 'hp_agreement_edit';
    public const NUMBER_FORMATS = 'number_formats';

    /** Legacy combined switch for the four HP extra features above. */
    public const HP_EXTRAS = 'hp_extras';

    public const ALL = [
        self::PRINT_DESIGNER => 'Print Designer',
        self::SMS => 'SMS Notifications',
        self::WHOLESALE_PRICING => 'Wholesale Pricing',
        self::CUSTOM_HP_SCHEME => 'Custom HP Scheme',
        self::SPLIT_DOWN_PAYMENT => 'Split Down Payment',
        self::OPTIONAL_GUARANTORS => 'Optional Guarantors',
        self::PAID_INTEREST_ON_PAY_AT_ONCE => 'Paid Interest on Pay-at-Once',
        self::CUSTOMERS_AS_GUARANTORS => 'Customers Available as Guarantors',
        self::INSTALLMENT_RECEIPTS => 'Printable Installment Receipts',
        self::INSTALLMENT_CORRECTIONS => 'Receipt Corrections',
        self::HP_MONTHLY_INTEREST => 'Monthly HP Interest Rate',
        self::HP_INTEREST_ON_DOCUMENT_CHARGE => 'Interest on Document Charge',
        self::SELL_ABOVE_MAX_PRICE => 'Sell Above Maximum Price',
        self::PURCHASE_RETURN => 'Purchase Returns',
        self::SALES_INVOICE_EDIT => 'Sales Invoice Editing',
        self::HP_AGREEMENT_EDIT => 'HP Agreement Editing',
        self::NUMBER_FORMATS => 'Number Formats',
    ];

    public const DESCRIPTIONS = [
        self::PRINT_DESIGNER => 'Let users with Print Designer edit permission customize document layouts.',
        self::SMS => 'Text customers on payments, due-date reminders and arrears.',
        self::WHOLESALE_PRICING => 'Wholesale and retail prices per item and batch, wholesale ranges on GRN, price-type toggle on sales and hire purchase, discount range hints.',
        self::CUSTOM_HP_SCHEME => 'Enter custom scheme terms on a hire purchase agreement instead of only picking a saved scheme.',
        self::SPLIT_DOWN_PAYMENT => 'Accept partial down payments on hire purchase agreements, leaving the balance to collect later.',
        self::OPTIONAL_GUARANTORS => 'Allow creating hire purchase agreements without requiring a primary guarantor.',
        self::PAID_INTEREST_ON_PAY_AT_ONCE => 'Show total interest and paid interest breakdown when paying off an agreement at once.',
        self::CUSTOMERS_AS_GUARANTORS => 'Allow customers with a valid NIC to automatically be available and registered as guarantors.',
        self::HP_EXTRAS => 'Split down payment, optional guarantors, paid interest on pay-at-once, and customers available as guarantors.',
        self::INSTALLMENT_RECEIPTS => 'Printable installment receipts on payment collection and reprint from the agreement statement.',
        self::INSTALLMENT_CORRECTIONS => 'Correct or cancel recorded installment receipts with reason and audit log (granted per role).',
        self::HP_MONTHLY_INTEREST => 'ON: scheme rate is monthly (interest = principal x rate x installments). OFF: rate is a flat total (interest = principal x rate).',
        self::HP_INTEREST_ON_DOCUMENT_CHARGE => 'Show a toggle on schemes and Custom agreements that adds the document charge to the balance after down payment before interest is calculated.',
        self::SELL_ABOVE_MAX_PRICE => 'Allow sales invoices and hire purchase agreements to sell items at unit prices above their configured maximum price.',
        self::PURCHASE_RETURN => 'Return received GRN items to the supplier, reducing stock and the supplier payable.',
        self::SALES_INVOICE_EDIT => 'Edit posted sales invoices: stock and books are reversed and re-posted under the same number (granted per role; closed days need Super Admin).',
        self::HP_AGREEMENT_EDIT => 'Edit hire purchase agreements before any collection: stock, schedule and books are reversed and re-posted (granted per role; closed days need Super Admin).',
        self::NUMBER_FORMATS => 'Let users with Number Formats permission define how HP agreement, HP invoice and sales invoice numbers are built. OFF: the standard numbers are used.',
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

        $legacyHpExtras = (bool) ($stored[self::HP_EXTRAS] ?? false);

        $result = collect(self::ALL)
            ->map(fn ($label, $key) => (bool) ($stored[$key] ?? false))
            ->all();

        // If legacy hp_extras was switched on, all 4 sub-features are treated as on.
        if ($legacyHpExtras) {
            $result[self::SPLIT_DOWN_PAYMENT] = true;
            $result[self::OPTIONAL_GUARANTORS] = true;
            $result[self::PAID_INTEREST_ON_PAY_AT_ONCE] = true;
            $result[self::CUSTOMERS_AS_GUARANTORS] = true;
        }

        // Expose hp_extras in the enabled map for any existing/legacy consumer.
        $result[self::HP_EXTRAS] = $legacyHpExtras
            || (! empty($result[self::SPLIT_DOWN_PAYMENT])
                && ! empty($result[self::OPTIONAL_GUARANTORS])
                && ! empty($result[self::PAID_INTEREST_ON_PAY_AT_ONCE])
                && ! empty($result[self::CUSTOMERS_AS_GUARANTORS]));

        return $result;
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
