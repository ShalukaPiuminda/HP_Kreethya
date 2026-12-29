<?php

namespace App\Rules;

use App\Support\Phone;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * Sri Lankan phone number (see App\Support\Phone).
 *
 * $mobileOnly: must be a mobile (07XXXXXXXX). Otherwise landlines are allowed too.
 * $current:    the value already stored. An unchanged value is not re-checked, so
 *              records saved before this rule can still have other details edited.
 */
class SriLankanPhone implements ValidationRule
{
    public function __construct(
        private readonly bool $mobileOnly = true,
        private readonly ?string $current = null,
    ) {}

    public static function mobile(?string $current = null): self
    {
        return new self(true, $current);
    }

    public static function any(?string $current = null): self
    {
        return new self(false, $current);
    }

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if ($value === null || trim((string) $value) === '') {
            return;
        }

        if ($this->current !== null && trim((string) $value) === trim($this->current)) {
            return;
        }

        if ($this->mobileOnly && ! Phone::isMobile((string) $value)) {
            $fail('Enter a valid Sri Lankan mobile number: 10 digits starting with 07 (e.g. 0771234567).');
        } elseif (! $this->mobileOnly && ! Phone::isValid((string) $value)) {
            $fail('Enter a valid Sri Lankan phone number: 10 digits starting with 0 (e.g. 0771234567 or 0112345678).');
        }
    }
}
