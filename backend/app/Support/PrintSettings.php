<?php

namespace App\Support;

use App\Models\SystemFeature;
use Illuminate\Support\Facades\Cache;

/**
 * Paper size per printed document, set per installation by the developer
 * (clients use different printers / continuous forms).
 *
 * Stored as JSON on the system_features row "print_settings". Missing documents
 * fall back to DEFAULTS, which match the sizes the print pages used before.
 * height_mm = 0 means a continuous roll (height follows the content).
 */
class PrintSettings
{
    public const ROW_KEY = 'print_settings';

    private const CACHE_KEY = 'system_features.print_settings';

    /** @var array<string, array{label: string, width_mm: float, height_mm: float, margin_y_mm: float, margin_x_mm: float}> */
    public const DEFAULTS = [
        'sales_invoice' => ['label' => 'Sales invoice', 'width_mm' => 140, 'height_mm' => 245, 'margin_y_mm' => 8, 'margin_x_mm' => 8],
        'sales_delivery_order' => ['label' => 'Sales delivery order', 'width_mm' => 210, 'height_mm' => 297, 'margin_y_mm' => 12, 'margin_x_mm' => 12],
        'hp_document' => ['label' => 'HP agreement / invoice / statement', 'width_mm' => 210, 'height_mm' => 297, 'margin_y_mm' => 10, 'margin_x_mm' => 10],
        'hp_downpayment_receipt' => ['label' => 'HP down payment receipt', 'width_mm' => 210, 'height_mm' => 148.5, 'margin_y_mm' => 8, 'margin_x_mm' => 8],
        'hp_delivery_order' => ['label' => 'HP delivery order', 'width_mm' => 210, 'height_mm' => 297, 'margin_y_mm' => 12, 'margin_x_mm' => 12],
        'installment_receipt' => ['label' => 'Installment receipt', 'width_mm' => 140, 'height_mm' => 0, 'margin_y_mm' => 18, 'margin_x_mm' => 18],
        'after_sales_receipt' => ['label' => 'Service / warranty receipt', 'width_mm' => 245, 'height_mm' => 140, 'margin_y_mm' => 8, 'margin_x_mm' => 8],
        'reminder_letter' => ['label' => 'Reminder letter', 'width_mm' => 210, 'height_mm' => 297, 'margin_y_mm' => 15, 'margin_x_mm' => 15],
        'purchase_grn' => ['label' => 'Purchase GRN', 'width_mm' => 210, 'height_mm' => 297, 'margin_y_mm' => 10, 'margin_x_mm' => 10],
        'purchase_return' => ['label' => 'Purchase return', 'width_mm' => 210, 'height_mm' => 297, 'margin_y_mm' => 10, 'margin_x_mm' => 10],
        'cheque' => ['label' => 'Cheque', 'width_mm' => 178, 'height_mm' => 89, 'margin_y_mm' => 0, 'margin_x_mm' => 0],
    ];

    public const FIELDS = ['width_mm', 'height_mm', 'margin_y_mm', 'margin_x_mm'];

    /** @return array<string, array<string, mixed>> every document with its effective size */
    public static function all(): array
    {
        $stored = Cache::rememberForever(self::CACHE_KEY, function () {
            $settings = SystemFeature::query()->where('key', self::ROW_KEY)->value('settings');
            if (is_string($settings)) {
                $settings = json_decode($settings, true);
            }

            return is_array($settings) ? $settings : [];
        });

        $result = [];
        foreach (self::DEFAULTS as $doc => $default) {
            $row = ['key' => $doc] + $default + ['customised' => false];
            foreach (self::FIELDS as $field) {
                if (isset($stored[$doc][$field]) && is_numeric($stored[$doc][$field])) {
                    $row[$field] = (float) $stored[$doc][$field];
                    $row['customised'] = true;
                }
            }
            $result[$doc] = $row;
        }

        return $result;
    }

    /**
     * @param array<string, array<string, float|int|null>> $documents  doc => fields; null fields reset to the default
     */
    public static function save(array $documents, ?string $by): array
    {
        $row = SystemFeature::firstOrCreate(['key' => self::ROW_KEY], ['enabled' => true]);
        $stored = is_array($row->settings) ? $row->settings : [];

        foreach ($documents as $doc => $fields) {
            if (! array_key_exists($doc, self::DEFAULTS)) {
                continue;
            }
            foreach (self::FIELDS as $field) {
                if (! array_key_exists($field, $fields)) {
                    continue;
                }
                if ($fields[$field] === null) {
                    unset($stored[$doc][$field]);
                } else {
                    $stored[$doc][$field] = round((float) $fields[$field], 1);
                }
            }
            if (($stored[$doc] ?? null) === []) {
                unset($stored[$doc]);
            }
        }

        $row->settings = $stored;
        $row->enabled = true;
        $row->enabled_by = $by;
        $row->save();
        self::forget();

        return self::all();
    }

    public static function forget(): void
    {
        Cache::forget(self::CACHE_KEY);
    }
}
