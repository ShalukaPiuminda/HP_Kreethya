<?php

namespace App\Services;

use App\Models\MChartofAccount;
use App\Models\TAccountTran;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * Statement of financial position built from the general ledger (t_account_trans).
 *
 * Assets = Liabilities + Equity, where Equity also carries the profit that has not been closed
 * into a capital account: income and expense accounts are never closed in this system, so
 *  - "Retained earnings" = net profit posted before the start of the financial year;
 *  - "Current year profit / (loss)" = net profit from the start of the financial year to the date.
 *
 * Assets and liabilities are split into current / non-current from the account type name
 * (see NON_CURRENT_*). Anything that does not match is treated as current.
 *
 * The same structure is returned for an optional comparison date, so the frontend can render
 * report form, account form, net-assets, comparative and common-size layouts from one payload.
 */
class BalanceSheetService
{
    /** Account-type name fragments that make an asset non-current (lower case). */
    private const NON_CURRENT_ASSET_HINTS = [
        'non-current', 'non current', 'noncurrent', 'fixed', 'property', 'plant', 'equipment', 'machinery',
        'vehicle', 'motor', 'furniture', 'fitting', 'building', 'land', 'intangible', 'goodwill',
        'long-term', 'long term', 'investment', 'depreciation', 'capital work',
    ];

    /** Account-type name fragments that make a liability non-current (lower case). */
    private const NON_CURRENT_LIABILITY_HINTS = [
        'non-current', 'non current', 'noncurrent', 'long-term', 'long term', 'term loan', 'debenture',
        'mortgage', 'lease liabilit', 'deferred tax',
    ];

    private const BALANCE_SHEET_CATEGORIES = ['Assets', 'Liabilities', 'Equity'];
    private const PROFIT_CATEGORIES = ['Income', 'Expenses'];

    /** Branches the statement combines (set per build). */
    private array $branches = [];

    /**
     * @param  array<int, string>|null  $branches  branches to combine; the user's active branch when null
     */
    public function build(User $user, string $asOf, ?string $compareTo, int $yearStartMonth, ?array $branches = null): array
    {
        // The chart is shared, so several branches add up account by account.
        $this->branches = $branches ?: [$user->BC];
        $accounts = MChartofAccount::query()
            ->with('type.category')
            ->orderBy('code')
            ->get();

        $current = $this->position($user, $accounts, $asOf, $yearStartMonth);
        $compare = $compareTo ? $this->position($user, $accounts, $compareTo, $yearStartMonth) : null;

        $sections = [
            'assets' => $this->section('assets', 'Assets', [
                ['key' => 'non_current', 'label' => 'Non-Current Assets'],
                ['key' => 'current', 'label' => 'Current Assets'],
            ], $accounts, 'Assets', $current, $compare),
            'liabilities' => $this->section('liabilities', 'Liabilities', [
                ['key' => 'non_current', 'label' => 'Non-Current Liabilities'],
                ['key' => 'current', 'label' => 'Current Liabilities'],
            ], $accounts, 'Liabilities', $current, $compare),
            'equity' => $this->equitySection($accounts, $current, $compare),
        ];

        return [
            'as_of' => $asOf,
            'compare_to' => $compareTo,
            'year_start_month' => $yearStartMonth,
            'financial_year_start' => $current['year_start'],
            'compare_financial_year_start' => $compare['year_start'] ?? null,
            'sections' => $sections,
            'totals' => $this->totals($sections, 'total'),
            'compare_totals' => $compare ? $this->totals($sections, 'compare_total') : null,
            'unclassified' => $current['unclassified'],
            'branches' => $this->branches,
        ];
    }

    /** First day of the financial year that contains $date. */
    public function financialYearStart(string $date, int $yearStartMonth): string
    {
        $day = Carbon::parse($date)->startOfDay();
        $start = $day->copy()->setDate($day->year, $yearStartMonth, 1);

        return ($start->greaterThan($day) ? $start->subYear() : $start)->toDateString();
    }

    /**
     * Debit-minus-credit balance of every account on $date, plus the profit split around the
     * financial-year start.
     */
    private function position(User $user, Collection $accounts, string $date, int $yearStartMonth): array
    {
        $yearStart = $this->financialYearStart($date, $yearStartMonth);

        $balances = $this->netByAccount($user, $date);
        $beforeYear = $this->netByAccount($user, Carbon::parse($yearStart)->subDay()->toDateString());

        $retained = 0.0;
        $currentProfit = 0.0;
        $unclassified = [];

        foreach ($accounts as $account) {
            $category = $account->type?->category?->name;
            if (in_array($category, self::PROFIT_CATEGORIES, true)) {
                $before = $beforeYear[$account->code] ?? 0.0;
                $total = $balances[$account->code] ?? 0.0;
                // Profit is credit-positive: income credits raise it, expense debits lower it.
                $retained -= $before;
                $currentProfit -= ($total - $before);
            } elseif (! in_array($category, self::BALANCE_SHEET_CATEGORIES, true)) {
                $balance = $balances[$account->code] ?? 0.0;
                if (abs($balance) > 0.009) {
                    $unclassified[] = [
                        'code' => $account->code,
                        'description' => $account->description,
                        'category' => $category,
                        'balance' => round($balance, 2),
                    ];
                }
            }
        }

        return [
            'date' => $date,
            'year_start' => $yearStart,
            'balances' => $balances,
            'retained_earnings' => round($retained, 2),
            'current_profit' => round($currentProfit, 2),
            'unclassified' => $unclassified,
        ];
    }

    /** @return array<string, float> account code => dr - cr up to and including $date */
    private function netByAccount(User $user, string $date): array
    {
        return TAccountTran::query()
            ->whereIn('BC', $this->branches)
            ->whereDateIndexed('Ddate', '<=', $date)
            ->selectRaw('AccCode, SUM(dr_amount) - SUM(cr_amount) as net')
            ->groupBy('AccCode')
            ->pluck('net', 'AccCode')
            ->map(fn ($net) => round((float) $net, 2))
            ->all();
    }

    private function section(string $key, string $label, array $groupDefs, Collection $accounts, string $category, array $current, ?array $compare): array
    {
        $sign = $category === 'Assets' ? 1 : -1;
        $hints = $category === 'Assets' ? self::NON_CURRENT_ASSET_HINTS : self::NON_CURRENT_LIABILITY_HINTS;

        $inCategory = $accounts->filter(fn (MChartofAccount $a) => $a->type?->category?->name === $category);
        $byGroup = $inCategory->groupBy(fn (MChartofAccount $a) => $this->isNonCurrent($a->type?->name, $hints) ? 'non_current' : 'current');

        $groups = collect($groupDefs)->map(fn (array $def) => $this->group(
            $def['key'],
            $def['label'],
            $byGroup->get($def['key'], collect()),
            $sign,
            $current,
            $compare
        ))->values()->all();

        return $this->wrapSection($key, $label, $groups, $compare !== null);
    }

    private function equitySection(Collection $accounts, array $current, ?array $compare): array
    {
        $capital = $this->group(
            'capital',
            'Capital & Reserves',
            $accounts->filter(fn (MChartofAccount $a) => $a->type?->category?->name === 'Equity'),
            -1,
            $current,
            $compare
        );

        $earningsLines = [
            [
                'code' => null,
                'description' => 'Retained earnings (prior years)',
                'amount' => $current['retained_earnings'],
                'compare_amount' => $compare['retained_earnings'] ?? null,
            ],
            [
                'code' => null,
                'description' => 'Current year profit / (loss)',
                'amount' => $current['current_profit'],
                'compare_amount' => $compare['current_profit'] ?? null,
            ],
        ];
        $earnings = [
            'key' => 'earnings',
            'label' => 'Retained Earnings',
            'total' => round($current['retained_earnings'] + $current['current_profit'], 2),
            'compare_total' => $compare ? round($compare['retained_earnings'] + $compare['current_profit'], 2) : null,
            'types' => [[
                'name' => 'Profit & Loss',
                'total' => round($current['retained_earnings'] + $current['current_profit'], 2),
                'compare_total' => $compare ? round($compare['retained_earnings'] + $compare['current_profit'], 2) : null,
                'accounts' => $earningsLines,
            ]],
        ];

        return $this->wrapSection('equity', "Owner's Equity", [$capital, $earnings], $compare !== null);
    }

    /** One classification group (e.g. Current Assets) with its account types and accounts. */
    private function group(string $key, string $label, Collection $accounts, int $sign, array $current, ?array $compare): array
    {
        $types = $accounts
            ->groupBy(fn (MChartofAccount $a) => $a->type?->name ?? 'Other')
            ->map(function (Collection $typeAccounts, string $typeName) use ($sign, $current, $compare) {
                $lines = $typeAccounts->map(fn (MChartofAccount $a) => [
                    'code' => $a->code,
                    'description' => $a->description,
                    'amount' => round(($current['balances'][$a->code] ?? 0.0) * $sign, 2),
                    'compare_amount' => $compare ? round(($compare['balances'][$a->code] ?? 0.0) * $sign, 2) : null,
                ])->values();

                return [
                    'name' => $typeName,
                    'total' => round((float) $lines->sum('amount'), 2),
                    'compare_total' => $compare ? round((float) $lines->sum('compare_amount'), 2) : null,
                    'accounts' => $lines->all(),
                ];
            })
            ->sortBy('name')
            ->values();

        return [
            'key' => $key,
            'label' => $label,
            'total' => round((float) $types->sum('total'), 2),
            'compare_total' => $compare ? round((float) $types->sum('compare_total'), 2) : null,
            'types' => $types->all(),
        ];
    }

    private function wrapSection(string $key, string $label, array $groups, bool $hasCompare): array
    {
        $groups = collect($groups);

        return [
            'key' => $key,
            'label' => $label,
            'total' => round((float) $groups->sum('total'), 2),
            'compare_total' => $hasCompare ? round((float) $groups->sum('compare_total'), 2) : null,
            'groups' => $groups->all(),
        ];
    }

    private function totals(array $sections, string $field): array
    {
        $group = fn (string $section, string $key) => (float) (collect($sections[$section]['groups'])->firstWhere('key', $key)[$field] ?? 0);

        $assets = (float) $sections['assets'][$field];
        $liabilities = (float) $sections['liabilities'][$field];
        $equity = (float) $sections['equity'][$field];
        $currentAssets = $group('assets', 'current');
        $currentLiabilities = $group('liabilities', 'current');

        return [
            'assets' => round($assets, 2),
            'non_current_assets' => round($group('assets', 'non_current'), 2),
            'current_assets' => round($currentAssets, 2),
            'liabilities' => round($liabilities, 2),
            'non_current_liabilities' => round($group('liabilities', 'non_current'), 2),
            'current_liabilities' => round($currentLiabilities, 2),
            'equity' => round($equity, 2),
            'liabilities_and_equity' => round($liabilities + $equity, 2),
            'net_assets' => round($assets - $liabilities, 2),
            'working_capital' => round($currentAssets - $currentLiabilities, 2),
            // Ratios over a zero or negative base are meaningless; the UI shows them as n/a.
            'current_ratio' => $currentLiabilities > 0.009 ? round($currentAssets / $currentLiabilities, 2) : null,
            'debt_to_equity' => $equity > 0.009 ? round($liabilities / $equity, 2) : null,
            // Non-zero only when the ledger itself is out of balance or holds unclassified accounts.
            'difference' => round($assets - $liabilities - $equity, 2),
        ];
    }

    private function isNonCurrent(?string $typeName, array $hints): bool
    {
        $name = strtolower((string) $typeName);
        if ($name === '' || str_contains($name, 'current') && ! str_contains($name, 'non')) {
            return false;
        }

        foreach ($hints as $hint) {
            if (str_contains($name, $hint)) {
                return true;
            }
        }

        return false;
    }
}
