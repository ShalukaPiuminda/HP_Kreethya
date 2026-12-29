<?php

namespace App\Support;

/**
 * Sri Lankan phone numbers. Mirrors frontend/src/components/mobile-input.tsx.
 *
 * Every number is stored in the local 10-digit form 0XXXXXXXXX.
 * Accepted spellings: 0771234567, 771234567, 94771234567, +94 77 123 4567, 0094771234567.
 * Mobile numbers start with 07; landlines start with 0 followed by an area code (011, 081, ...).
 */
final class Phone
{
    /** Local 0XXXXXXXXX form, or null when the value is not a 10-digit Sri Lankan number. */
    public static function toLocal(?string $value): ?string
    {
        $digits = preg_replace('/\D+/', '', (string) $value) ?? '';

        if (str_starts_with($digits, '0094')) {
            $digits = substr($digits, 2);
        }
        if (strlen($digits) === 11 && str_starts_with($digits, '94')) {
            $digits = '0'.substr($digits, 2);
        }
        if (strlen($digits) === 9 && $digits[0] !== '0') {
            $digits = '0'.$digits;
        }

        return preg_match('/^0[1-9]\d{8}$/', $digits) ? $digits : null;
    }

    /** Mobile or landline. */
    public static function isValid(?string $value): bool
    {
        return self::toLocal($value) !== null;
    }

    /** Mobile only (07XXXXXXXX), the kind that can receive SMS. */
    public static function isMobile(?string $value): bool
    {
        return str_starts_with((string) self::toLocal($value), '07');
    }

    /** Local form when valid, otherwise the trimmed value unchanged (so old data is never lost). */
    public static function normalise(?string $value): ?string
    {
        if ($value === null || trim($value) === '') {
            return null;
        }

        return self::toLocal($value) ?? trim($value);
    }
}
