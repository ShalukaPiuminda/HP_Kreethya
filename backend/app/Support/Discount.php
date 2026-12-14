<?php

namespace App\Support;

use Illuminate\Validation\ValidationException;

/**
 * Discount rules shared by sales invoices, hire-purchase agreements and purchases.
 */
final class Discount
{
    /**
     * Turn a discount entry into an amount off $baseAmount.
     *
     * @param  string  $discountType  'percent' or a fixed amount
     * @param  string  $field  validation field named in the error message
     *
     * @throws ValidationException when the discount is over 100% or larger than the amount
     */
    public static function resolve(
        float $baseAmount,
        float $discountValue,
        string $discountType,
        string $field
    ): float {
        if ($discountValue <= 0) {
            return 0.0;
        }

        if ($discountType === 'percent') {
            if ($discountValue > 100) {
                throw ValidationException::withMessages([
                    $field => 'Percentage discount cannot exceed 100%.',
                ]);
            }

            return round($baseAmount * $discountValue / 100, 2);
        }

        if ($discountValue > $baseAmount + 0.009) {
            throw ValidationException::withMessages([
                $field => 'Discount cannot exceed the applicable amount.',
            ]);
        }

        return round($discountValue, 2);
    }
}
