<?php

namespace App\Services;

use App\Models\DocumentNumberFormat;
use App\Models\DocumentNumberSequence;
use App\Support\Features;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\DB;

/**
 * Numbers agreements and invoices with the format the user set up (Number Formats page).
 * A document with no active format keeps its standard number, produced by the caller's legacy generator.
 */
class DocumentNumberService
{
    /** Documents whose number can be customised: key => [label, standard prefix]. */
    public const DOCUMENTS = [
        'hp_agreement' => ['label' => 'HP Agreement No', 'prefix' => 'AGR'],
        'hp_invoice' => ['label' => 'HP Invoice No', 'prefix' => 'HP'],
        'hp_opening_invoice' => ['label' => 'HP Opening Agreement Invoice No', 'prefix' => 'OHP'],
        // Opening (migrated) agreements have their own series, separate from new agreements.
        'hp_opening_agreement' => ['label' => 'HP Opening Agreement No', 'prefix' => 'OAGR'],
        'hp_reschedule_invoice' => ['label' => 'HP Reschedule Invoice No', 'prefix' => 'RHP'],
        'sales_invoice' => ['label' => 'Sales Invoice No', 'prefix' => 'INV'],
    ];

    public const RESET_PERIODS = ['never', 'yearly', 'monthly', 'daily'];

    public const TOKENS = ['{BRANCH}', '{YYYY}', '{YY}', '{MM}', '{DD}', '{SEQ}'];

    /** The number columns are string(50). */
    public const MAX_LENGTH = 50;

    /**
     * The next number for $document. Falls back to $legacy() when the user has not set up
     * an active format, so unconfigured documents keep exactly today's numbering.
     *
     * @param  class-string<\Illuminate\Database\Eloquent\Model>  $modelClass
     * @param  callable(): string  $legacy
     */
    public function next(string $document, string $branchCode, string $modelClass, string $column, callable $legacy): string
    {
        // Feature switched off by the developer: standard numbers, saved formats are kept for later.
        $format = Features::enabled(Features::NUMBER_FORMATS) ? $this->activeFormat($document) : null;

        if (! $format) {
            return $legacy();
        }

        return DB::transaction(function () use ($format, $document, $branchCode, $modelClass, $column) {
            $date = now();
            $scope = $this->scopeKey($format->pattern, $format->reset_period, $branchCode, $date);

            DocumentNumberSequence::query()->firstOrCreate(
                ['document_key' => $document, 'scope_key' => $scope],
                ['last_number' => 0]
            );
            $sequence = DocumentNumberSequence::query()
                ->where('document_key', $document)
                ->where('scope_key', $scope)
                ->lockForUpdate()
                ->firstOrFail();

            $seq = max($sequence->last_number + 1, $format->start_number);

            // Skip numbers that already exist (entered before the format, or by another format).
            do {
                $number = $this->render($format->pattern, $seq, $format->seq_padding, $branchCode, $date);
                $seq++;
            } while ($modelClass::query()->where($column, $number)->exists());

            $sequence->update(['last_number' => $seq - 1]);

            return $number;
        });
    }

    public function activeFormat(string $document): ?DocumentNumberFormat
    {
        return DocumentNumberFormat::query()
            ->where('document_key', $document)
            ->where('active', true)
            ->first();
    }

    public function render(string $pattern, int $seq, int $padding, string $branchCode, CarbonInterface $date): string
    {
        return strtr($pattern, [
            '{BRANCH}' => $branchCode,
            '{YYYY}' => $date->format('Y'),
            '{YY}' => $date->format('y'),
            '{MM}' => $date->format('m'),
            '{DD}' => $date->format('d'),
            '{SEQ}' => str_pad((string) $seq, $padding, '0', STR_PAD_LEFT),
        ]);
    }

    /** What the standard number looks like today (used when no format is set). */
    public function legacyExample(string $document, string $branchCode): string
    {
        return self::DOCUMENTS[$document]['prefix'].'-'.$branchCode.'-'.now()->format('Ymd').'-0001';
    }

    /**
     * Problems with a format, keyed by field. Empty when the format is valid.
     *
     * @return array<string, string>
     */
    public function validationErrors(string $pattern, int $padding, string $resetPeriod, string $branchCode): array
    {
        $errors = [];

        if (! str_contains($pattern, '{SEQ}')) {
            $errors['pattern'] = 'The format must contain {SEQ} (the running number).';
        } elseif (substr_count($pattern, '{SEQ}') > 1) {
            $errors['pattern'] = '{SEQ} can only be used once.';
        }

        $literal = str_replace(self::TOKENS, '', $pattern);
        if (! isset($errors['pattern']) && preg_match('/\{[^}]*\}?/', $literal, $match)) {
            $errors['pattern'] = "Unknown token {$match[0]}. Use only ".implode(', ', self::TOKENS).'.';
        }
        if (! isset($errors['pattern']) && ! preg_match('/^[A-Za-z0-9\-\/_.]*$/', $literal)) {
            $errors['pattern'] = 'Only letters, numbers and - / _ . can be used outside tokens.';
        }

        if (! isset($errors['pattern'])) {
            $hasYear = str_contains($pattern, '{YYYY}') || str_contains($pattern, '{YY}');
            $hasMonth = str_contains($pattern, '{MM}');
            $hasDay = str_contains($pattern, '{DD}');

            $missing = match ($resetPeriod) {
                'yearly' => $hasYear ? null : 'a year token ({YYYY} or {YY})',
                'monthly' => $hasYear && $hasMonth ? null : 'year and month tokens ({YYYY} or {YY}, and {MM})',
                'daily' => $hasYear && $hasMonth && $hasDay ? null : 'year, month and day tokens ({YYYY} or {YY}, {MM} and {DD})',
                default => null,
            };
            if ($missing) {
                $errors['reset_period'] = "A {$resetPeriod} reset needs {$missing} in the format, otherwise numbers would repeat.";
            }
        }

        if (! isset($errors['pattern'])) {
            $sample = $this->render($pattern, 1, $padding, $branchCode, now());
            if (strlen($sample) > self::MAX_LENGTH) {
                $errors['pattern'] = 'The number would be '.strlen($sample).' characters long. The maximum is '.self::MAX_LENGTH.'.';
            }
        }

        return $errors;
    }

    /**
     * Branch part: the branch when the pattern shows it, otherwise one shared counter for all
     * branches (numbers are unique across the whole system). Period part: from the reset period.
     */
    public function scopeKey(string $pattern, string $resetPeriod, string $branchCode, CarbonInterface $date): string
    {
        $branch = str_contains($pattern, '{BRANCH}') ? $branchCode : '*';
        $period = match ($resetPeriod) {
            'yearly' => $date->format('Y'),
            'monthly' => $date->format('Y-m'),
            'daily' => $date->format('Y-m-d'),
            default => '*',
        };

        return "{$branch}|{$period}";
    }
}
