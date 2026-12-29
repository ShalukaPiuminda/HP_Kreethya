<?php

namespace App\Services;

use App\Models\MChartofAccount;
use App\Models\TAccountTran;
use App\Models\User;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Read-only views over the general ledger (t_account_trans):
 *  - the GL register: every journal (rows sharing trance_type + trance_no) with its lines and source;
 *  - the account ledger: one account's postings with opening, running and closing balance.
 */
class LedgerService
{
    /** trance_type prefix => [module label, frontend path]. First match wins. */
    private const SOURCES = [
        'JOURNAL' => ['Journal Entry', '/dashboard/journals'],
        'OPENING_BALANCE' => ['Opening Balance', '/dashboard/chart-of-accounts'],
        'OPENING_STOCK' => ['Opening Stock', '/dashboard/stock'],
        'STOCK_ADJUSTMENT' => ['Stock Adjustment', '/dashboard/stock-adjustments'],
        'WARRANTY_' => ['Warranty Claim', '/dashboard/warranty-claims'],
        'PAYMENT_VOUCHER' => ['Payment Voucher', '/dashboard/vouchers'],
        'EXPENSE' => ['Expense', '/dashboard/expenses'],
        'BANK_ENTRY' => ['Banking', '/dashboard/banking'],
        'CUSTOMER_CHEQUE' => ['Cheques', '/dashboard/cheques'],
        'SUPPLIER_CHEQUE' => ['Cheques', '/dashboard/cheques'],
        'HP_INSTALLMENT' => ['HP Installment', '/dashboard/installments'],
        'HP_PENALTY' => ['HP Installment', '/dashboard/installments'],
        'HP_PAYMENT' => ['HP Installment', '/dashboard/installments'],
        'HP_SEIZURE' => ['HP Seizure', '/dashboard/hp-seizures'],
        'HP_CONVERSION' => ['HP Conversion', '/dashboard/hp-conversion'],
        'HP_' => ['Hire Purchase', '/dashboard/hire-purchase'],
        'SERVICE_' => ['Service', '/dashboard/service'],
        'SALE_RETURN' => ['Sales Return', '/dashboard/sales-returns'],
        'SALES_' => ['Sales', '/dashboard/sales'],
        'SALE_' => ['Sales', '/dashboard/sales'],
        'CUSTOMER_ADVANCE' => ['Customer Payment', '/dashboard/customer-payments'],
        'ADVANCE_' => ['Customer Payment', '/dashboard/customer-payments'],
        'SUPPLIER_PAYMENT' => ['Supplier Payment', '/dashboard/supplier-payments'],
        'PURCHASE_PAYMENT' => ['Supplier Payment', '/dashboard/supplier-payments'],
        'PURCHASE_RETURN' => ['Purchase Return', '/dashboard/purchase-returns'],
        'PUR_RETURN' => ['Purchase Return', '/dashboard/purchase-returns'],
        'PURCHASE' => ['Purchase', '/dashboard/purchases'],
    ];

    public function register(User $user, array $filters): LengthAwarePaginator
    {
        $perPage = min(max((int) ($filters['per_page'] ?? 50), 10), 200);
        $bc = $user->BC;

        $groups = TAccountTran::query()
            ->where('BC', $bc)
            ->when($filters['from'] ?? null, fn ($q, $d) => $q->whereDateIndexed('Ddate', '>=', $d))
            ->when($filters['to'] ?? null, fn ($q, $d) => $q->whereDateIndexed('Ddate', '<=', $d))
            ->when($filters['type'] ?? null, fn ($q, $t) => $q->where('trance_type', $t))
            ->when(($filters['kind'] ?? null) === 'manual', fn ($q) => $q->whereIn('trance_type', [JournalService::GL_TYPE, JournalService::GL_TYPE.DocumentReversalService::TYPE_SUFFIX]))
            ->when(($filters['kind'] ?? null) === 'system', fn ($q) => $q->whereNotIn('trance_type', [JournalService::GL_TYPE, JournalService::GL_TYPE.DocumentReversalService::TYPE_SUFFIX]))
            ->when(($filters['kind'] ?? null) === 'reversal', fn ($q) => $q->where('trance_type', 'like', '%'.DocumentReversalService::TYPE_SUFFIX))
            ->when(trim((string) ($filters['search'] ?? '')), fn ($q, $s) => $q->where(fn ($w) => $w
                ->where('trance_no', 'like', "%{$s}%")
                ->orWhere('no', 'like', "%{$s}%")))
            ->when($filters['account'] ?? null, fn ($q, $code) => $q->whereExists(fn ($sub) => $sub
                ->from('t_account_trans as t2')
                ->whereColumn('t2.trance_type', 't_account_trans.trance_type')
                ->whereColumn('t2.trance_no', 't_account_trans.trance_no')
                ->where('t2.BC', $bc)
                ->where('t2.AccCode', $code)))
            ->groupBy('trance_type', 'trance_no')
            ->selectRaw('trance_type, trance_no, MIN(Ddate) as date, SUM(dr_amount) as total_debit, SUM(cr_amount) as total_credit, MIN(id) as first_id, MAX(UID) as uid')
            ->orderByDesc('date')
            ->orderByDesc('first_id')
            ->paginate($perPage);

        $keys = collect($groups->items());
        $lines = $keys->isEmpty() ? collect() : TAccountTran::query()
            ->with('account:code,description')
            ->where('BC', $bc)
            ->whereIn('trance_no', $keys->pluck('trance_no')->unique())
            ->whereIn('trance_type', $keys->pluck('trance_type')->unique())
            ->orderBy('id')
            ->get()
            ->groupBy(fn (TAccountTran $row) => "{$row->trance_type}|{$row->trance_no}");

        $groups->setCollection($keys->map(function ($group) use ($lines) {
            $type = (string) $group->trance_type;
            $isReversal = str_ends_with($type, DocumentReversalService::TYPE_SUFFIX);
            $baseType = $isReversal ? substr($type, 0, -strlen(DocumentReversalService::TYPE_SUFFIX)) : $type;
            [$label, $path] = $this->source($baseType);
            $debit = round((float) $group->total_debit, 2);
            $credit = round((float) $group->total_credit, 2);

            return [
                'key' => "{$type}|{$group->trance_no}",
                'date' => Carbon::parse($group->date)->format('Y-m-d'),
                'trance_type' => $type,
                'trance_no' => $group->trance_no,
                'source' => $label,
                'source_path' => $path,
                'is_manual' => $baseType === JournalService::GL_TYPE,
                'is_reversal' => $isReversal,
                'total_debit' => $debit,
                'total_credit' => $credit,
                'balanced' => abs($debit - $credit) <= 0.009,
                'uid' => $group->uid,
                'lines' => $lines->get("{$type}|{$group->trance_no}", collect())->map(fn (TAccountTran $row) => [
                    'account_code' => $row->AccCode,
                    'account_name' => $row->account?->description,
                    'debit' => round((float) $row->dr_amount, 2),
                    'credit' => round((float) $row->cr_amount, 2),
                    'reference' => $row->no,
                ])->values()->all(),
            ];
        }));

        return $groups;
    }

    /** Distinct transaction types in this branch, for the register filter. */
    public function types(User $user): array
    {
        return TAccountTran::query()
            ->where('BC', $user->BC)
            ->distinct()
            ->orderBy('trance_type')
            ->pluck('trance_type')
            ->all();
    }

    public function accountLedger(User $user, string $code, ?string $from, ?string $to, ?array $branches = null): array
    {
        // Several branches: one ledger over all of them (the chart is shared), each line naming its branch.
        $branches = $branches ?: [$user->BC];
        $account = MChartofAccount::query()
            ->with('type.category')
            ->where('code', $code)
            ->firstOrFail();
        $nature = $account->nature();
        $sign = $nature === 'credit' ? -1 : 1;

        $base = TAccountTran::query()->whereIn('BC', $branches)->where('AccCode', $code);
        $opening = $from
            ? round((float) (clone $base)->whereDateIndexed('Ddate', '<', $from)->sum(DB::raw('dr_amount - cr_amount')), 2)
            : 0.0;

        $rows = (clone $base)
            ->when($from, fn ($q, $d) => $q->whereDateIndexed('Ddate', '>=', $d))
            ->when($to, fn ($q, $d) => $q->whereDateIndexed('Ddate', '<=', $d))
            ->orderBy('Ddate')
            ->orderBy('id')
            ->get();

        $counterparts = $rows->isEmpty() ? collect() : TAccountTran::query()
            ->join('m_chartof_accounts as coa', 'coa.code', '=', 't_account_trans.AccCode')
            ->whereIn('t_account_trans.BC', $branches)
            ->whereIn('t_account_trans.trance_no', $rows->pluck('trance_no')->unique())
            ->whereIn('t_account_trans.trance_type', $rows->pluck('trance_type')->unique())
            ->where('t_account_trans.AccCode', '!=', $code)
            ->get(['t_account_trans.BC', 't_account_trans.trance_no', 't_account_trans.trance_type', 'coa.code', 'coa.description'])
            ->groupBy(fn ($row) => "{$row->BC}|{$row->trance_type}|{$row->trance_no}");

        $running = $opening;
        $lines = $rows->map(function (TAccountTran $row) use (&$running, $counterparts, $sign) {
            $running = round($running + (float) $row->dr_amount - (float) $row->cr_amount, 2);
            $type = (string) $row->trance_type;
            $baseType = str_ends_with($type, DocumentReversalService::TYPE_SUFFIX)
                ? substr($type, 0, -strlen(DocumentReversalService::TYPE_SUFFIX))
                : $type;

            return [
                'id' => $row->id,
                'date' => Carbon::parse($row->Ddate)->format('Y-m-d'),
                'trance_type' => $type,
                'trance_no' => $row->trance_no,
                'BC' => $row->BC,
                'reference' => $row->no,
                'source' => $this->source($baseType)[0],
                'debit' => round((float) $row->dr_amount, 2),
                'credit' => round((float) $row->cr_amount, 2),
                'balance' => $running,
                'display_balance' => round($running * $sign, 2),
                'counterparts' => $counterparts->get("{$row->BC}|{$type}|{$row->trance_no}", collect())
                    ->map(fn ($a) => "{$a->code} {$a->description}")
                    ->unique()->values()->all(),
                'uid' => $row->UID,
            ];
        })->values();

        $closing = $lines->isNotEmpty() ? $lines->last()['balance'] : $opening;

        return [
            'account' => [
                'code' => $account->code,
                'description' => $account->description,
                'type' => $account->type?->name,
                'category' => $account->type?->category?->name,
                'nature' => $nature,
                'is_active' => $account->is_active,
            ],
            'filters' => compact('from', 'to'),
            'summary' => [
                'opening_balance' => $opening,
                'opening_display' => round($opening * $sign, 2),
                'total_debit' => round((float) $lines->sum('debit'), 2),
                'total_credit' => round((float) $lines->sum('credit'), 2),
                'closing_balance' => $closing,
                'closing_display' => round($closing * $sign, 2),
            ],
            'rows' => $lines->all(),
        ];
    }

    /** @return array{0: string, 1: string|null} */
    private function source(string $type): array
    {
        foreach (self::SOURCES as $prefix => $source) {
            if (str_starts_with($type, $prefix)) {
                return $source;
            }
        }

        return ['System', null];
    }
}
