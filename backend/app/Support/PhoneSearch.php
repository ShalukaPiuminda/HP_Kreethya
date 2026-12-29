<?php

namespace App\Support;

/**
 * Alternative spellings of a phone number typed into a search box.
 * "+94 77 123 4567" or "0094771234567" also find the stored 0771234567.
 */
final class PhoneSearch
{
    /** @return array<int, string> */
    public static function terms(string $search): array
    {
        $digits = preg_replace('/\D+/', '', $search) ?? '';
        if (strlen($digits) < 6 || preg_match('/[A-Za-z]/', $search)) {
            return [$search];
        }
        if (str_starts_with($digits, '0094')) {
            $digits = substr($digits, 2);
        }
        if (strlen($digits) === 11 && str_starts_with($digits, '94')) {
            $digits = '0'.substr($digits, 2);
        }

        return array_values(array_unique([$search, $digits]));
    }
}
