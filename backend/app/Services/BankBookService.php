<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\BankReconciliation;
use App\Models\TCusCheque;
use App\Models\TSupCheque;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Bank book: every movement in or out of each internal bank account, from all modules.
 *
 * The general ledger has a single Bank account (1002), so per-account figures are rebuilt from
 * the documents that carry a bank_detail_id. This class is the one place that knows those
 * sources; BankBalanceService and the reconciliation use it too, so the numbers always agree.
 *
 * A movement row:
 *   key, bank_detail_id, date, ref, source, source_label, description, party,
 *   money_in, money_out, link
 */
class BankBookService
{
    /**
     * Documents that move money through a bank account. amount is SQL, positive = money in.
     */
    private function documentSources(): array
    {
        $notCancelled = fn (Builder $q) => $q->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'cancelled'));
        $posted = fn (Builder $q) => $q->where('status', 'posted');

        return [
            [
                'source' => 'sales_invoice', 'label' => 'Sales invoice', 'table' => 't_invoice_sums',
                'date' => 'Invoice_date', 'ref' => 'Invoice_no', 'party' => 'Customer_Name', 'note' => null,
                'amount' => 'COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0)', 'scope' => $notCancelled,
                'link' => '/dashboard/sales',
            ],
            [
                'source' => 'customer_payment', 'label' => 'Customer receipt', 'table' => 't_customer_payments',
                'date' => 'Payment_date', 'ref' => 'Payment_no', 'party' => 'Customer_Name', 'note' => 'Payment_note',
                'amount' => 'COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0)', 'scope' => null,
                'link' => '/dashboard/customer-payments',
            ],
            [
                'source' => 'customer_advance', 'label' => 'Customer advance', 'table' => 't_advanc_cus_payments',
                'date' => 'payment_date', 'ref' => 'payment_no', 'party' => 'customer_name', 'note' => 'payment_note',
                'amount' => 'COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0)', 'scope' => null,
                'link' => '/dashboard/customer-payments',
            ],
            [
                'source' => 'hp_installment', 'label' => 'HP installment', 'table' => 't_hp_installment_payments',
                'date' => 'payment_date', 'ref' => 'payment_no', 'party' => 'invoice_no', 'note' => 'note',
                'amount' => 'COALESCE(principal_amount, 0) + COALESCE(penalty_amount, 0)',
                'scope' => fn (Builder $q) => $q->where('status', 'posted')->whereIn('payment_method', ['bank_transfer', 'card']),
                'link' => '/dashboard/installments',
            ],
            [
                // Same amount HPService::postReceipt debits to 1002 for card / transfer down payments.
                'source' => 'hp_down_payment', 'label' => 'HP down payment', 'table' => 't_hp_down_payments',
                'date' => 'payment_date', 'ref' => 'receipt_no', 'party' => 'invoice_no', 'note' => null,
                'amount' => 'COALESCE(amount, 0)',
                'scope' => fn (Builder $q) => $q->where('status', 'posted')->whereIn('payment_method', ['bank_transfer', 'card']),
                'link' => '/dashboard/hire-purchase',
            ],
            [
                'source' => 'supplier_payment', 'label' => 'Supplier payment', 'table' => 't_supplier_payments',
                'date' => 'Payment_date', 'ref' => 'Payment_no', 'party' => 'Supplier_Name', 'note' => 'Payment_note',
                'amount' => '-(COALESCE(card_payment, 0) + COALESCE(bank_transfer, 0))', 'scope' => $posted,
                'link' => '/dashboard/supplier-payments',
            ],
            [
                'source' => 'expense', 'label' => 'Expense', 'table' => 't_expenses',
                'date' => 'Expense_date', 'ref' => 'Expense_no', 'party' => 'ExpenseType', 'note' => 'Expense_note',
                'amount' => '-COALESCE(Expense_Amount, 0)',
                'scope' => fn (Builder $q) => $q->where('payment_method', 'bank')->where('status', 'posted'),
                'link' => '/dashboard/expenses',
            ],
            [
                'source' => 'voucher', 'label' => 'Payment voucher', 'table' => 't_payment_vouchers',
                'date' => 'date', 'ref' => 'invoice_no', 'party' => null, 'note' => 'description',
                'amount' => '-COALESCE(amount, 0)',
                'scope' => fn (Builder $q) => $q->where('payment_method', 'bank')->where('status', 'posted'),
                'link' => '/dashboard/vouchers',
            ],
        ];
    }

    /**
     * Movement rows for one account (or all accounts) between two dates, oldest first.
     *
     * @return Collection<int, array<string, mixed>>
     */
    public function movements(string $bc, ?int $bankId, ?string $from, string $to): Collection
    {
        $rows = collect();

        foreach ($this->documentSources() as $source) {
            $query = DB::table($source['table'])
                ->where('BC', $bc)
                ->whereNotNull('bank_detail_id')
                ->when($bankId, fn (Builder $q) => $q->where('bank_detail_id', $bankId))
                ->when($from, fn (Builder $q) => $q->whereDateIndexed($source['date'], '>=', $from))
                ->whereDateIndexed($source['date'], '<=', $to)
                ->when($source['scope'], fn (Builder $q) => $source['scope']($q))
                ->selectRaw(implode(', ', [
                    'id as row_id',
                    'bank_detail_id',
                    "{$source['date']} as row_date",
                    "{$source['ref']} as row_ref",
                    ($source['party'] ? "{$source['party']}" : 'NULL').' as row_party',
                    ($source['note'] ? "{$source['note']}" : 'NULL').' as row_note',
                    "({$source['amount']}) as row_amount",
                ]));

            foreach ($query->get() as $row) {
                $amount = round((float) $row->row_amount, 2);
                if (abs($amount) < 0.005) {
                    continue;
                }
                $rows->push($this->row(
                    (int) $row->bank_detail_id,
                    (string) $row->row_date,
                    (string) $row->row_ref,
                    $source['source'],
                    $source['label'],
                    $row->row_note,
                    $row->row_party,
                    $amount,
                    $source['link'],
                    (int) $row->row_id
                ));
            }
        }

        foreach ($this->bankEntryRows($bc, $bankId, $from, $to) as $row) {
            $rows->push($row);
        }

        return $rows->sortBy([
            ['date', 'asc'],
            ['sort', 'asc'],
            ['ref', 'asc'],
        ])->values();
    }

    /**
     * Card / transfer documents up to $asOf saved without a bank account. They reach
     * GL 1002 but no bank book, so they explain part of the "unallocated" gap.
     *
     * @return list<array{source: string, source_label: string, ref: string, date: string, party: ?string, amount: float, link: string}>
     */
    public function unassigned(string $bc, string $asOf): array
    {
        $rows = [];
        foreach ($this->documentSources() as $source) {
            DB::table($source['table'])
                ->where('BC', $bc)
                ->whereNull('bank_detail_id')
                ->whereDateIndexed($source['date'], '<=', $asOf)
                ->when($source['scope'], fn (Builder $q) => $source['scope']($q))
                ->whereRaw("ABS({$source['amount']}) >= 0.005")
                ->selectRaw(implode(', ', [
                    "{$source['date']} as row_date",
                    "{$source['ref']} as row_ref",
                    ($source['party'] ? "{$source['party']}" : 'NULL').' as row_party',
                    "({$source['amount']}) as row_amount",
                ]))
                ->get()
                ->each(function ($row) use (&$rows, $source) {
                    $rows[] = [
                        'source' => $source['source'],
                        'source_label' => $source['label'],
                        'ref' => (string) $row->row_ref,
                        'date' => substr((string) $row->row_date, 0, 10),
                        'party' => $row->row_party !== null ? (string) $row->row_party : null,
                        'amount' => round((float) $row->row_amount, 2),
                        'link' => $source['link'],
                    ];
                });
        }

        usort($rows, fn (array $a, array $b) => [$a['date'], $a['ref']] <=> [$b['date'], $b['ref']]);

        return $rows;
    }

    /** Net movement (in - out) per bank account up to and including $asOf. */
    public function netByAccount(string $bc, string $asOf): array
    {
        $net = [];
        $add = function (int $id, float $amount) use (&$net) {
            $net[$id] = round(($net[$id] ?? 0) + $amount, 2);
        };

        foreach ($this->documentSources() as $source) {
            DB::table($source['table'])
                ->where('BC', $bc)
                ->whereNotNull('bank_detail_id')
                ->whereDateIndexed($source['date'], '<=', $asOf)
                ->when($source['scope'], fn (Builder $q) => $source['scope']($q))
                ->groupBy('bank_detail_id')
                ->selectRaw("bank_detail_id, SUM({$source['amount']}) as amount")
                ->get()
                ->each(fn ($row) => $add((int) $row->bank_detail_id, (float) $row->amount));
        }

        $bank = AccountingService::BANK;
        $this->postedBankEntries($bc)
            ->whereDateIndexed('date', '<=', $asOf)
            ->whereNotNull('bank_detail_id')
            ->groupBy('bank_detail_id')
            ->selectRaw("bank_detail_id, SUM(CASE WHEN entry_type = 'transfer' THEN -(COALESCE(amount, 0) + COALESCE(bank_charges, 0))"
                ." ELSE (CASE WHEN drcode = '{$bank}' THEN COALESCE(dramount, 0) ELSE 0 END)"
                ." - (CASE WHEN crcode = '{$bank}' THEN COALESCE(cramount, 0) ELSE 0 END) END) as amount")
            ->get()
            ->each(fn ($row) => $add((int) $row->bank_detail_id, (float) $row->amount));

        $this->postedBankEntries($bc)
            ->whereDateIndexed('date', '<=', $asOf)
            ->where('entry_type', 'transfer')
            ->whereNotNull('to_bank_detail_id')
            ->groupBy('to_bank_detail_id')
            ->selectRaw('to_bank_detail_id as bank_detail_id, SUM(COALESCE(amount, 0)) as amount')
            ->get()
            ->each(fn ($row) => $add((int) $row->bank_detail_id, (float) $row->amount));

        return $net;
    }

    /** Book balance of every account as of a date: opening balance + all movements. */
    public function balancesAsOf(string $bc, string $asOf): Collection
    {
        $net = $this->netByAccount($bc, $asOf);

        return BankDetail::query()
            ->where('BC', $bc)
            ->orderBy('bank_name')
            ->orderBy('account_no')
            ->get()
            ->map(fn (BankDetail $bank) => [
                'id' => $bank->id,
                'bank_name' => $bank->bank_name,
                'account_no' => $bank->account_no,
                'opening_balance' => round((float) $bank->opening_balance, 2),
                'balance' => round((float) $bank->opening_balance + (float) ($net[$bank->id] ?? 0), 2),
            ]);
    }

    /** Bank book for one account: opening, rows with running balance, totals, closing. */
    public function book(string $bc, int $bankId, string $from, string $to): array
    {
        $bank = BankDetail::query()->where('BC', $bc)->findOrFail($bankId);
        $dayBefore = date('Y-m-d', strtotime($from.' -1 day'));
        $opening = round((float) $bank->opening_balance + (float) ($this->netByAccount($bc, $dayBefore)[$bank->id] ?? 0), 2);
        $cleared = $this->clearedKeys($bc, $bank->id);

        $balance = $opening;
        $totalIn = 0.0;
        $totalOut = 0.0;
        $rows = $this->movements($bc, $bank->id, $from, $to)->map(function (array $row) use (&$balance, &$totalIn, &$totalOut, $cleared) {
            $balance = round($balance + $row['money_in'] - $row['money_out'], 2);
            $totalIn += $row['money_in'];
            $totalOut += $row['money_out'];
            $row['balance'] = $balance;
            $row['cleared_date'] = $cleared[$row['key']] ?? null;
            $row['cleared'] = isset($cleared[$row['key']]);

            return $row;
        })->values();

        return [
            'bank_account' => [
                'id' => $bank->id,
                'bank_name' => $bank->bank_name,
                'account_no' => $bank->account_no,
            ],
            'from' => $from,
            'to' => $to,
            'opening_balance' => $opening,
            'total_in' => round($totalIn, 2),
            'total_out' => round($totalOut, 2),
            'closing_balance' => $balance,
            'rows' => $rows,
        ];
    }

    /** Account cards for the Banking overview. */
    public function summary(string $bc, string $from, string $to): array
    {
        $today = date('Y-m-d');
        $balances = $this->balancesAsOf($bc, $today);
        $period = $this->movements($bc, null, $from, $to)->groupBy('bank_detail_id');

        $chequesOut = TSupCheque::query()
            ->where('BC', $bc)
            ->where('status', 'pending')
            ->whereNotNull('source_bank_detail_id')
            ->get(['source_bank_detail_id', 'amount', 'release_date']);

        $lastReconciled = BankReconciliation::query()
            ->where('BC', $bc)
            ->where('status', 'finalized')
            ->groupBy('bank_detail_id')
            ->selectRaw('bank_detail_id, MAX(statement_date) as statement_date')
            ->pluck('statement_date', 'bank_detail_id');

        $accounts = $balances->map(function (array $account) use ($period, $chequesOut, $lastReconciled, $today) {
            $rows = $period->get($account['id'], collect());
            $own = $chequesOut->where('source_bank_detail_id', $account['id']);
            $postDated = $own->filter(fn ($cheque) => $cheque->release_date && $cheque->release_date->format('Y-m-d') > $today);

            return $account + [
                'period_in' => round((float) $rows->sum('money_in'), 2),
                'period_out' => round((float) $rows->sum('money_out'), 2),
                'unpresented_cheques_count' => $own->count(),
                'unpresented_cheques_amount' => round((float) $own->sum('amount'), 2),
                'post_dated_cheques_count' => $postDated->count(),
                'post_dated_cheques_amount' => round((float) $postDated->sum('amount'), 2),
                'last_reconciled' => isset($lastReconciled[$account['id']])
                    ? substr((string) $lastReconciled[$account['id']], 0, 10)
                    : null,
            ];
        })->values();

        $allocated = round((float) $accounts->sum('balance'), 2);
        $glTotal = app(BankBalanceService::class)->glBalance($bc, AccountingService::BANK, $today);
        $chequesIn = TCusCheque::query()->where('BC', $bc)->where('status', 'pending');

        return [
            'from' => $from,
            'to' => $to,
            'accounts' => $accounts,
            'total_balance' => $allocated,
            'total_in' => round((float) $accounts->sum('period_in'), 2),
            'total_out' => round((float) $accounts->sum('period_out'), 2),
            'gl_balance' => $glTotal,
            'unallocated' => round($glTotal - $allocated, 2),
            'unassigned' => $this->unassigned($bc, $today),
            'cheques_in_hand_count' => (clone $chequesIn)->count(),
            'cheques_in_hand_amount' => round((float) (clone $chequesIn)->sum('amount'), 2),
        ];
    }

    /** Row keys cleared by a finalized reconciliation, with their cleared dates. */
    public function clearedKeys(string $bc, int $bankId, ?int $excludeReconciliationId = null, bool $finalizedOnly = true): array
    {
        return DB::table('bank_reconciliation_items as i')
            ->join('bank_reconciliations as r', 'r.id', '=', 'i.reconciliation_id')
            ->where('i.BC', $bc)
            ->where('i.bank_detail_id', $bankId)
            ->when($finalizedOnly, fn (Builder $q) => $q->where('r.status', 'finalized'))
            ->when($excludeReconciliationId, fn (Builder $q) => $q->where('r.id', '!=', $excludeReconciliationId))
            ->get(['i.source_type', 'i.source_ref', 'i.cleared_date'])
            ->mapWithKeys(fn ($item) => [
                "{$item->source_type}:{$item->source_ref}" => $item->cleared_date ? substr((string) $item->cleared_date, 0, 10) : null,
            ])
            ->all();
    }

    private function postedBankEntries(string $bc): Builder
    {
        return DB::table('t_bank_entries')
            ->where('BC', $bc)
            ->where(fn ($w) => $w->whereNull('status')->orWhere('status', 'posted'));
    }

    /** t_bank_entries expanded to rows: charges are a separate line, transfers show on both accounts. */
    private function bankEntryRows(string $bc, ?int $bankId, ?string $from, string $to): Collection
    {
        $bank = AccountingService::BANK;
        $entries = $this->postedBankEntries($bc)
            ->when($bankId, fn (Builder $q) => $q->where(fn ($w) => $w->where('bank_detail_id', $bankId)->orWhere('to_bank_detail_id', $bankId)))
            ->when($from, fn (Builder $q) => $q->whereDateIndexed('date', '>=', $from))
            ->whereDateIndexed('date', '<=', $to)
            ->orderBy('date')
            ->orderBy('id')
            ->get();

        $rows = collect();
        foreach ($entries as $entry) {
            $date = (string) $entry->date;
            $amount = round((float) $entry->amount, 2);
            $charges = round((float) $entry->bank_charges, 2);
            [$source, $label] = $this->bankEntrySource($entry);
            $link = str_starts_with((string) $entry->source_type, 'customer_cheque') || str_starts_with((string) $entry->source_type, 'supplier_cheque')
                ? '/dashboard/cheques'
                : '/dashboard/banking';

            if ($entry->entry_type === 'transfer') {
                if (! $bankId || (int) $entry->bank_detail_id === $bankId) {
                    $rows->push($this->row((int) $entry->bank_detail_id, $date, $entry->invoice_no, 'bank_entry', 'Transfer out', $entry->description, $this->bankLabel($entry->to_bank_detail_id), -$amount, $link, (int) $entry->id));
                    if ($charges > 0) {
                        $rows->push($this->row((int) $entry->bank_detail_id, $date, $entry->invoice_no, 'bank_charge', 'Bank charges', 'Transfer charges', null, -$charges, $link, (int) $entry->id));
                    }
                }
                if ($entry->to_bank_detail_id && (! $bankId || (int) $entry->to_bank_detail_id === $bankId)) {
                    $rows->push($this->row((int) $entry->to_bank_detail_id, $date, $entry->invoice_no, 'bank_entry_in', 'Transfer in', $entry->description, $this->bankLabel($entry->bank_detail_id), $amount, $link, (int) $entry->id));
                }

                continue;
            }

            if ($bankId && (int) $entry->bank_detail_id !== $bankId) {
                continue;
            }

            $in = $entry->drcode === $bank;
            $out = ! $in && $entry->crcode === $bank;
            if (! $in && ! $out) {
                continue;
            }

            $rows->push($this->row((int) $entry->bank_detail_id, $date, $entry->invoice_no, $source, $label, $entry->description, null, $in ? $amount : -$amount, $link, (int) $entry->id));
            if ($charges > 0) {
                $rows->push($this->row((int) $entry->bank_detail_id, $date, $entry->invoice_no, 'bank_charge', 'Bank charges', 'Bank charges', null, -$charges, $link, (int) $entry->id));
            }
        }

        return $rows;
    }

    /** @return array{0: string, 1: string} */
    private function bankEntrySource(object $entry): array
    {
        return match ($entry->source_type ?? 'manual') {
            'supplier_cheque' => ['bank_entry', 'Cheque issued'],
            'customer_cheque' => ['bank_entry', 'Cheque deposited'],
            default => ['bank_entry', $entry->drcode === AccountingService::BANK ? 'Deposit' : 'Withdrawal'],
        };
    }

    private array $bankLabels = [];

    private function bankLabel(?int $id): ?string
    {
        if (! $id) {
            return null;
        }
        if (! array_key_exists($id, $this->bankLabels)) {
            $bank = BankDetail::query()->find($id, ['bank_name', 'account_no']);
            $this->bankLabels[$id] = $bank ? trim("{$bank->bank_name} {$bank->account_no}") : null;
        }

        return $this->bankLabels[$id];
    }

    private function row(
        int $bankId,
        string $date,
        string $ref,
        string $source,
        string $label,
        ?string $description,
        ?string $party,
        float $amount,
        string $link,
        int $id
    ): array {
        // Within a day: money in first, then money out, so the running balance reads naturally.
        return [
            'key' => "{$source}:{$ref}",
            'id' => $id,
            'bank_detail_id' => $bankId,
            'date' => substr($date, 0, 10),
            'ref' => $ref,
            'source' => $source,
            'source_label' => $label,
            'description' => $description,
            'party' => $party,
            'money_in' => $amount > 0 ? round($amount, 2) : 0.0,
            'money_out' => $amount < 0 ? round(-$amount, 2) : 0.0,
            'link' => $link,
            'sort' => $amount > 0 ? 0 : 1,
        ];
    }
}
