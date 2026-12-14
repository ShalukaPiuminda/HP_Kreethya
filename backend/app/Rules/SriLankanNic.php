<?php

namespace App\Rules;

use App\Support\Nic;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * Sri Lankan NIC: 9 digits + V/X, or 12 digits (see App\Support\Nic).
 *
 * $current: the NIC already stored. An unchanged NIC is not re-checked, so
 *           records saved before this rule can still have other details edited.
 */
class SriLankanNic implements ValidationRule
{
    public const MESSAGE = 'Enter a valid NIC: 9 digits followed by V or X (e.g. 901234567V), or 12 digits (e.g. 199012304567).';

    public function __construct(private readonly ?string $current = null) {}

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if ($value === null || trim((string) $value) === '') {
            return;
        }

        if ($this->current !== null && Nic::normalise((string) $value) === Nic::normalise($this->current)) {
            return;
        }

        if (! Nic::isValid((string) $value)) {
            $fail(self::MESSAGE);
        }
    }
}
