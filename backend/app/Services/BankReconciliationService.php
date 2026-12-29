<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\BankReconciliation;
use App\Models\BankReconciliationItem;
use App\Models\TBankEntry;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Bank reconciliation: agree the bank book of one account with the bank statement.
 *
 *   Book balance at statement date
 *   - deposits in the book not yet on the statement (uncleared money in)
 *   + payments in the book not yet on the statement (uncleared money out, e.g. unpresented cheques)
 *   = balance the statement should show
 *
 * The user ticks the rows that appear on the statement. Finalizing (difference 0) locks the
 * ticked rows: they are shown as cleared and bank entries among them can no longer be changed.
 */
class BankReconciliationService
{
    public function __construct(private readonly BankBookService $bankBookService) {}

    public function list(?int $bankId, User $user)
    {
        return BankReconciliation::query()
            ->where('BC', $user->BC)
            ->when($bankId, fn ($q) => $q->where('bank_detail_id', $bankId))
            ->with('bankAccount:id,bank_name,account_no')
            ->orderByDesc('statement_date')
            ->orderByDesc('id')
            ->get();
    }

    public function start(array $data, User $user): array
    {
        return DB::transaction(function () use ($data, $user) {
            $bank = BankDetail::query()->where('BC', $user->BC)->findOrFail($data['bank_detail_id']);

            $draft = BankReconciliation::query()
                ->where('BC', $user->BC)
                ->where('bank_detail_id', $bank->id)
                ->where('status', 'draft')
                ->first();
            if ($draft) {
                throw ValidationException::withMessages([
                    'bank_detail_id' => "A reconciliation for this account (statement {$draft->statement_date->format('Y-m-d')}) is still open. Finish or discard it first.",
                ]);
            }

            $last = BankReconciliation::query()
                ->where('BC', $user->BC)
                ->where('bank_detail_id', $bank->id)
                ->where('status', 'finalized')
                ->max('statement_date');
            if ($last && substr((string) $last, 0, 10) >= $data['statement_date']) {
                throw ValidationException::withMessages([
                    'statement_date' => 'The statement date must be after the last reconciled statement ('.substr((string) $last, 0, 10).').',
                ]);
            }

            $reconciliation = BankReconciliation::create([
                'bank_detail_id' => $bank->id,
                'statement_date' => $data['statement_date'],
                'statement_balance' => round((float) $data['statement_balance'], 2),
                'notes' => $data['notes'] ?? null,
                'status' => 'draft',
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);

            return $this->show($reconciliation->id, $user);
        });
    }

    public function update(int $id, array $data, User $user): array
    {
        $reconciliation = $this->draft($id, $user);
        $reconciliation->fill([
            'statement_date' => $data['statement_date'] ?? $reconciliation->statement_date,
            'statement_balance' => isset($data['statement_balance']) ? round((float) $data['statement_balance'], 2) : $reconciliation->statement_balance,
            'notes' => array_key_exists('notes', $data) ? $data['notes'] : $reconciliation->notes,
        ])->save();

        return $this->show($id, $user);
    }

    /** Tick (cleared=true) or untick rows. Each item: key ("source:ref"), cleared, cleared_date. */
    public function setItems(int $id, array $items, User $user): array
    {
        return DB::transaction(function () use ($id, $items, $user) {
            $reconciliation = $this->draft($id, $user);
            $rows = $this->candidateRows($reconciliation, $user)->keyBy('key');

            foreach ($items as $item) {
                $row = $rows->get($item['key']);
                if (! $row) {
                    throw ValidationException::withMessages(['items' => "Row {$item['key']} is not available in this reconciliation."]);
                }
                [$sourceType, $sourceRef] = explode(':', $item['key'], 2);
                $query = BankReconciliationItem::query()
                    ->where('reconciliation_id', $reconciliation->id)
                    ->where('source_type', $sourceType)
                    ->where('source_ref', $sourceRef);

                if (! ($item['cleared'] ?? false)) {
                    $query->delete();
                    continue;
                }

                $values = [
                    'amount' => round($row['money_in'] - $row['money_out'], 2),
                    'cleared_date' => $item['cleared_date'] ?? $reconciliation->statement_date->format('Y-m-d'),
                ];
                $existing = $query->first();
                if ($existing) {
                    $existing->fill($values)->save();
                } else {
                    BankReconciliationItem::create($values + [
                        'reconciliation_id' => $reconciliation->id,
                        'bank_detail_id' => $reconciliation->bank_detail_id,
                        'source_type' => $sourceType,
                        'source_ref' => $sourceRef,
                        'BC' => $user->BC,
                        'created_at' => now(),
                    ]);
                }
            }

            return $this->show($id, $user);
        });
    }

    public function show(int $id, User $user): array
    {
        $reconciliation = BankReconciliation::query()
            ->where('BC', $user->BC)
            ->with('bankAccount:id,bank_name,account_no')
            ->findOrFail($id);

        $ticked = BankReconciliationItem::query()
            ->where('reconciliation_id', $reconciliation->id)
            ->get()
            ->mapWithKeys(fn (BankReconciliationItem $item) => [
                "{$item->source_type}:{$item->source_ref}" => $item->cleared_date?->format('Y-m-d'),
            ]);

        $rows = $this->candidateRows($reconciliation, $user)->map(fn (array $row) => $row + [
            'ticked' => $ticked->has($row['key']),
            'cleared_date' => $ticked->get($row['key']),
        ])->values();

        return [
            'reconciliation' => $reconciliation,
            'rows' => $rows,
            'totals' => $this->totals($reconciliation, $rows->all(), $user),
        ];
    }

    public function finalize(int $id, User $user): array
    {
        return DB::transaction(function () use ($id, $user) {
            $reconciliation = $this->draft($id, $user);
            $view = $this->show($id, $user);
            $totals = $view['totals'];

            if (abs($totals['difference']) >= 0.01) {
                throw ValidationException::withMessages([
                    'difference' => 'The reconciliation does not balance yet. Difference: '.number_format($totals['difference'], 2),
                ]);
            }

            $reconciliation->fill([
                'status' => 'finalized',
                'book_balance' => $totals['book_balance'],
                'difference' => 0,
                'finalized_by' => $user->username,
                'finalized_at' => now(),
            ])->save();

            // Lock the bank entries that were cleared.
            BankReconciliationItem::query()
                ->where('reconciliation_id', $reconciliation->id)
                ->whereIn('source_type', ['bank_entry', 'bank_entry_in', 'bank_charge'])
                ->get()
                ->each(function (BankReconciliationItem $item) use ($reconciliation, $user) {
                    TBankEntry::query()
                        ->where('BC', $user->BC)
                        ->where('invoice_no', $item->source_ref)
                        ->whereNull('reconciliation_id')
                        ->update([
                            'reconciliation_id' => $reconciliation->id,
                            'cleared_date' => $item->cleared_date?->format('Y-m-d'),
                        ]);
                });

            return $this->show($id, $user);
        });
    }

    public function discard(int $id, User $user): void
    {
        DB::transaction(function () use ($id, $user) {
            $reconciliation = $this->draft($id, $user);
            BankReconciliationItem::query()->where('reconciliation_id', $reconciliation->id)->delete();
            $reconciliation->delete();
        });
    }

    /** Book rows up to the statement date that no earlier finalized reconciliation has cleared. */
    private function candidateRows(BankReconciliation $reconciliation, User $user)
    {
        $statementDate = $reconciliation->statement_date->format('Y-m-d');
        $alreadyCleared = $this->bankBookService->clearedKeys($user->BC, $reconciliation->bank_detail_id, $reconciliation->id);

        return $this->bankBookService
            ->movements($user->BC, $reconciliation->bank_detail_id, null, $statementDate)
            ->reject(fn (array $row) => array_key_exists($row['key'], $alreadyCleared))
            ->values();
    }

    private function totals(BankReconciliation $reconciliation, array $rows, User $user): array
    {
        $statementDate = $reconciliation->statement_date->format('Y-m-d');
        $bank = BankDetail::query()->where('BC', $user->BC)->find($reconciliation->bank_detail_id);
        $book = $bank ? $this->bankBookService->balanceAsOf($user->BC, $bank, $statementDate) : 0.0;

        $unclearedIn = 0.0;
        $unclearedOut = 0.0;
        $clearedIn = 0.0;
        $clearedOut = 0.0;
        foreach ($rows as $row) {
            if ($row['ticked']) {
                $clearedIn += $row['money_in'];
                $clearedOut += $row['money_out'];
            } else {
                $unclearedIn += $row['money_in'];
                $unclearedOut += $row['money_out'];
            }
        }

        $expected = round($book - $unclearedIn + $unclearedOut, 2);
        $statement = round((float) $reconciliation->statement_balance, 2);

        return [
            'book_balance' => round($book, 2),
            'uncleared_in' => round($unclearedIn, 2),
            'uncleared_out' => round($unclearedOut, 2),
            'cleared_in' => round($clearedIn, 2),
            'cleared_out' => round($clearedOut, 2),
            'expected_statement_balance' => $expected,
            'statement_balance' => $statement,
            'difference' => round($statement - $expected, 2),
        ];
    }

    private function draft(int $id, User $user): BankReconciliation
    {
        $reconciliation = BankReconciliation::query()
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->findOrFail($id);
        if ($reconciliation->status !== 'draft') {
            throw ValidationException::withMessages(['reconciliation' => 'This reconciliation is finalized and cannot be changed.']);
        }

        return $reconciliation;
    }
}
