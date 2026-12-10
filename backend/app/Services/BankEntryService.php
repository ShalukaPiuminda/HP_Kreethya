<?php

namespace App\Services;

use App\Models\BankDetail;
use App\Models\MChartofAccount;
use App\Models\TBankEntry;
use App\Models\TBankEntryRevision;
use App\Models\User;
use App\Support\DayEnd;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Bank entries (t_bank_entries): manual deposits, withdrawals and transfers between our own
 * bank accounts, plus the rows written automatically for cheques.
 *
 * Nothing is ever deleted from the books. Editing reverses the entry's current GL posting and
 * posts the new figures under "{no}-E{n}"; voiding reverses it and keeps the row as "void".
 * Each change stores a full snapshot in t_bank_entry_revisions.
 *
 * Row layout (drcode / crcode / dramount / cramount):
 *   deposit    Dr 1002 (amount - charges) / Cr offset (amount)
 *   withdrawal Dr offset (amount)         / Cr 1002 (amount + charges)
 *   transfer   Dr 1002 (amount)           / Cr 1002 (amount + charges)   bank_detail_id -> to_bank_detail_id
 */
class BankEntryService
{
    public const GL_TYPE = 'BANK_ENTRY';

    public function __construct(
        private readonly AccountingService $accountingService,
        private readonly DocumentReversalService $documentReversalService,
    ) {}

    public function list(array $filters, User $user)
    {
        return TBankEntry::query()
            ->where('BC', $user->BC)
            ->with(['bankAccount', 'toBankAccount', 'debitAccount', 'creditAccount'])
            ->when($filters['bank_detail_id'] ?? null, fn ($q, $id) => $q->where(
                fn ($w) => $w->where('bank_detail_id', $id)->orWhere('to_bank_detail_id', $id)
            ))
            ->when($filters['entry_type'] ?? null, fn ($q, $type) => $q->where('entry_type', $type))
            ->when($filters['status'] ?? null, fn ($q, $status) => $status === 'posted'
                ? $q->where(fn ($w) => $w->whereNull('status')->orWhere('status', 'posted'))
                : $q->where('status', $status))
            ->when($filters['source_type'] ?? null, fn ($q, $source) => $q->where('source_type', $source))
            ->when($filters['date_from'] ?? null, fn ($q, $date) => $q->whereDateIndexed('date', '>=', $date))
            ->when($filters['date_to'] ?? null, fn ($q, $date) => $q->whereDateIndexed('date', '<=', $date))
            ->when($filters['search'] ?? null, fn ($q, $search) => $q->where(
                fn ($w) => $w->where('invoice_no', 'like', "%{$search}%")->orWhere('description', 'like', "%{$search}%")
            ))
            ->orderByDesc('date')
            ->orderByDesc('id')
            ->paginate($filters['per_page'] ?? 50)
            ->through(fn (TBankEntry $entry) => $this->present($entry));
    }

    public function find(int $id, User $user): array
    {
        $entry = TBankEntry::query()
            ->where('BC', $user->BC)
            ->with(['bankAccount', 'toBankAccount', 'debitAccount', 'creditAccount'])
            ->findOrFail($id);

        return $this->present($entry);
    }

    public function create(array $data, User $user): array
    {
        return DB::transaction(function () use ($data, $user) {
            DayEnd::assertOpenOrOverride($data['date'], $user, (bool) ($data['override_day_end'] ?? false));
            $values = $this->buildValues($data, $user);
            $number = $this->nextNumber($user->BC);

            $entry = TBankEntry::create($values + [
                'invoice_no' => $number,
                'source_type' => TBankEntry::SOURCE_MANUAL,
                'status' => 'posted',
                'edit_count' => 0,
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $this->post($entry, $number, $user);

            return $this->find($entry->id, $user);
        });
    }

    public function update(int $id, array $data, string $reason, User $user): array
    {
        return DB::transaction(function () use ($id, $data, $reason, $user) {
            $entry = $this->lock($id, $user);
            $this->assertEditable($entry);
            $override = (bool) ($data['override_day_end'] ?? false);
            DayEnd::assertOpenOrOverride($entry->date->format('Y-m-d'), $user, $override);
            DayEnd::assertOpenOrOverride($data['date'], $user, $override);

            $values = $this->buildValues($data, $user);
            $edit = (int) $entry->edit_count + 1;

            $this->documentReversalService->reverseGl(
                [$this->activeNumber($entry)],
                $edit,
                $entry->date->format('Y-m-d'),
                $user
            );

            $entry->fill($values + ['edit_count' => $edit, 'UID' => $user->username])->save();
            $this->post($entry, "{$entry->invoice_no}-E{$edit}", $user);
            $this->recordRevision($entry->fresh(), 'edited', $reason, $user);

            return $this->find($entry->id, $user);
        });
    }

    public function void(int $id, string $reason, bool $override, User $user): array
    {
        return DB::transaction(function () use ($id, $reason, $override, $user) {
            $entry = $this->lock($id, $user);
            $this->assertEditable($entry);
            DayEnd::assertOpenOrOverride($entry->date->format('Y-m-d'), $user, $override);

            $this->voidEntry($entry, $reason, $user);

            return $this->find($entry->id, $user);
        });
    }

    /** @return array{entry: array, revisions: \Illuminate\Support\Collection} */
    public function history(int $id, User $user): array
    {
        $entry = $this->find($id, $user);

        return [
            'entry' => $entry,
            'revisions' => TBankEntryRevision::query()
                ->where('BC', $user->BC)
                ->where('invoice_no', $entry['invoice_no'])
                ->orderBy('id')
                ->get(),
        ];
    }

    /**
     * Bank row written by another module (cheques). Its GL posting is made by the caller under
     * the same number. Returns the existing row when it was already recorded.
     */
    public function recordSystemEntry(
        string $number,
        string $date,
        int $bankDetailId,
        string $entryType,
        string $debitCode,
        string $creditCode,
        float $amount,
        string $description,
        string $sourceType,
        ?string $sourceRef,
        User $user
    ): TBankEntry {
        $existing = TBankEntry::query()->where('invoice_no', $number)->first();
        if ($existing) {
            return $existing;
        }

        return TBankEntry::create([
            'invoice_no' => $number,
            'bank_detail_id' => $bankDetailId,
            'entry_type' => $entryType,
            'source_type' => $sourceType,
            'source_ref' => $sourceRef,
            'date' => $date,
            'cramount' => $amount,
            'crcode' => $creditCode,
            'dramount' => $amount,
            'drcode' => $debitCode,
            'description' => $description,
            'amount' => $amount,
            'bank_charges' => 0,
            'status' => 'posted',
            'edit_count' => 0,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);
    }

    /** The posted system row recorded under this number, if any. */
    public function postedSystemEntry(string $number, User $user): ?TBankEntry
    {
        return TBankEntry::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $number)
            ->where(fn ($w) => $w->whereNull('status')->orWhere('status', 'posted'))
            ->first();
    }

    /**
     * Undo a system row (e.g. the withdrawal of a returned or cancelled cheque): its GL posting
     * is mirrored on the row's own date, so the bank book and GL 1002 stay in step, and the row
     * is kept as void. Returns false when there was nothing posted to undo.
     */
    public function reverseSystemEntry(string $number, string $reason, User $user): bool
    {
        $entry = TBankEntry::query()
            ->where('BC', $user->BC)
            ->where('invoice_no', $number)
            ->lockForUpdate()
            ->first();
        if (! $entry || $entry->status === 'void') {
            return false;
        }

        $this->voidEntry($entry, $reason, $user);

        return true;
    }

    /** Why this entry cannot be edited or voided (empty when it can). */
    public function blockers(TBankEntry $entry): array
    {
        $blockers = [];
        if ($entry->status === 'void') {
            $blockers[] = 'This entry is already void.';
        }
        if (($entry->source_type ?? TBankEntry::SOURCE_MANUAL) !== TBankEntry::SOURCE_MANUAL) {
            $blockers[] = 'This entry was created by a cheque. Change it from the Cheques page (return the cheque) or the original payment.';
        }
        if ($entry->reconciliation_id) {
            $blockers[] = 'This entry is part of a finalized bank reconciliation.';
        }

        return $blockers;
    }

    private function voidEntry(TBankEntry $entry, string $reason, User $user): void
    {
        $this->documentReversalService->reverseGl(
            [$this->activeNumber($entry)],
            (int) $entry->edit_count + 1,
            $entry->date->format('Y-m-d'),
            $user
        );
        $entry->fill([
            'status' => 'void',
            'void_reason' => $reason,
            'voided_by' => $user->username,
            'voided_at' => now(),
        ])->save();
        $this->recordRevision($entry->fresh(), 'voided', $reason, $user);
    }

    private function assertEditable(TBankEntry $entry): void
    {
        $blockers = $this->blockers($entry);
        if ($blockers !== []) {
            throw ValidationException::withMessages(['entry' => $blockers]);
        }
    }

    /** GL number holding the entry's current figures. */
    private function activeNumber(TBankEntry $entry): string
    {
        return (int) $entry->edit_count > 0
            ? "{$entry->invoice_no}-E{$entry->edit_count}"
            : $entry->invoice_no;
    }

    /** Column values for a deposit / withdrawal / transfer (validated against the branch). */
    private function buildValues(array $data, User $user): array
    {
        $type = $data['entry_type'];
        $bank = $this->findBank((int) $data['bank_detail_id'], $user);
        $amount = round((float) $data['amount'], 2);
        $charges = round((float) ($data['bank_charges'] ?? 0), 2);

        if ($amount <= 0) {
            throw ValidationException::withMessages(['amount' => 'Amount must be greater than zero.']);
        }
        if ($charges < 0) {
            throw ValidationException::withMessages(['bank_charges' => 'Bank charges cannot be negative.']);
        }

        $common = [
            'bank_detail_id' => $bank->id,
            'entry_type' => $type,
            'date' => $data['date'],
            'description' => $data['description'] ?? null,
            'amount' => $amount,
            'bank_charges' => $charges,
        ];

        if ($type === TBankEntry::TYPE_TRANSFER) {
            $to = $this->findBank((int) ($data['to_bank_detail_id'] ?? 0), $user, 'to_bank_detail_id');
            if ($to->id === $bank->id) {
                throw ValidationException::withMessages(['to_bank_detail_id' => 'Choose a different bank account to transfer into.']);
            }

            return $common + [
                'to_bank_detail_id' => $to->id,
                'drcode' => AccountingService::BANK,
                'dramount' => $amount,
                'crcode' => AccountingService::BANK,
                'cramount' => $amount + $charges,
            ];
        }

        $offset = $this->findOffset((string) ($data['offset_account_code'] ?? ''), $user);
        $isDeposit = $type === TBankEntry::TYPE_DEPOSIT;
        if ($isDeposit && $charges >= $amount) {
            throw ValidationException::withMessages(['bank_charges' => 'Bank charges must be less than the deposit amount.']);
        }

        return $common + [
            'to_bank_detail_id' => null,
            'drcode' => $isDeposit ? AccountingService::BANK : $offset->code,
            'dramount' => $isDeposit ? $amount - $charges : $amount,
            'crcode' => $isDeposit ? $offset->code : AccountingService::BANK,
            'cramount' => $isDeposit ? $amount : $amount + $charges,
        ];
    }

    /** Post the entry's GL journal under $number. */
    private function post(TBankEntry $entry, string $number, User $user): void
    {
        $amount = (float) $entry->amount;
        $charges = (float) $entry->bank_charges;

        $lines = match ($entry->entry_type) {
            TBankEntry::TYPE_DEPOSIT => [
                ['account' => AccountingService::BANK, 'debit' => $amount - $charges],
                ['account' => AccountingService::BANK_CHARGES, 'debit' => $charges],
                ['account' => $entry->crcode, 'credit' => $amount],
            ],
            TBankEntry::TYPE_WITHDRAWAL => [
                ['account' => $entry->drcode, 'debit' => $amount],
                ['account' => AccountingService::BANK_CHARGES, 'debit' => $charges],
                ['account' => AccountingService::BANK, 'credit' => $amount + $charges],
            ],
            // Both sides are GL 1002, so only the charges change the ledger balance.
            TBankEntry::TYPE_TRANSFER => [
                ['account' => AccountingService::BANK, 'debit' => $amount],
                ['account' => AccountingService::BANK_CHARGES, 'debit' => $charges],
                ['account' => AccountingService::BANK, 'credit' => $amount + $charges],
            ],
        };

        $this->accountingService->postJournal(self::GL_TYPE, $number, $entry->date->format('Y-m-d'), $lines, $user);
    }

    private function recordRevision(TBankEntry $entry, string $action, ?string $reason, User $user): void
    {
        TBankEntryRevision::create([
            'invoice_no' => $entry->invoice_no,
            'revision_no' => (int) $entry->edit_count,
            'action' => $action,
            'reason' => $reason,
            'snapshot' => [
                'date' => $entry->date?->format('Y-m-d'),
                'entry_type' => $entry->entry_type,
                'bank_detail_id' => $entry->bank_detail_id,
                'bank' => $entry->bankAccount?->bank_name,
                'to_bank_detail_id' => $entry->to_bank_detail_id,
                'to_bank' => $entry->toBankAccount?->bank_name,
                'offset_account_code' => $this->offsetCode($entry),
                'amount' => (float) $entry->amount,
                'bank_charges' => (float) $entry->bank_charges,
                'description' => $entry->description,
                'status' => $entry->status,
            ],
            'BC' => $user->BC,
            'UID' => $user->username,
            'created_at' => now(),
        ]);
    }

    /** API shape: adds the direction, the offset account and what the user may do. */
    public function present(TBankEntry $entry): array
    {
        $blockers = $this->blockers($entry);

        return $entry->toArray() + [
            'direction' => $this->direction($entry),
            'offset_account_code' => $this->offsetCode($entry),
            'offset_account' => $this->offsetAccount($entry),
            'can_change' => $blockers === [],
            'change_blockers' => $blockers,
        ];
    }

    /** in / out / transfer, worked out from the accounts so older rows are always right. */
    public function direction(TBankEntry $entry): string
    {
        if ($entry->entry_type === TBankEntry::TYPE_TRANSFER) {
            return 'transfer';
        }
        if ($entry->drcode === AccountingService::BANK) {
            return 'in';
        }

        return $entry->crcode === AccountingService::BANK ? 'out' : ($entry->entry_type === 'withdrawal' ? 'out' : 'in');
    }

    private function offsetCode(TBankEntry $entry): ?string
    {
        return match ($this->direction($entry)) {
            'in' => $entry->crcode,
            'out' => $entry->drcode,
            default => null,
        };
    }

    private function offsetAccount(TBankEntry $entry): ?array
    {
        $account = match ($this->direction($entry)) {
            'in' => $entry->creditAccount,
            'out' => $entry->debitAccount,
            default => null,
        };

        return $account ? ['code' => $account->code, 'description' => $account->description] : null;
    }

    private function lock(int $id, User $user): TBankEntry
    {
        return TBankEntry::query()
            ->where('BC', $user->BC)
            ->whereKey($id)
            ->lockForUpdate()
            ->firstOrFail();
    }

    private function findBank(int $id, User $user, string $field = 'bank_detail_id'): BankDetail
    {
        $bank = BankDetail::query()->whereKey($id)->where('BC', $user->BC)->first();
        if (! $bank) {
            throw ValidationException::withMessages([$field => 'Select a valid bank account.']);
        }

        return $bank;
    }

    private function findOffset(string $code, User $user): MChartofAccount
    {
        if ($code === '' || $code === AccountingService::BANK) {
            throw ValidationException::withMessages([
                'offset_account_code' => 'Select the account the money comes from or goes to (not the Bank account itself).',
            ]);
        }
        $this->accountingService->ensureSystemAccounts($user);
        $account = MChartofAccount::query()
            ->where('code', $code)
            ->where('BC', $user->BC)
            ->where('is_active', true)
            ->first();
        if (! $account) {
            throw ValidationException::withMessages(['offset_account_code' => 'Select an active ledger account.']);
        }

        return $account;
    }

    private function nextNumber(string $branch): string
    {
        $prefix = "BNK-{$branch}-".now()->format('Ymd').'-';
        $last = TBankEntry::query()
            ->where('invoice_no', 'like', $prefix.'%')
            ->orderByDesc('invoice_no')
            ->value('invoice_no');
        $sequence = $last ? ((int) substr($last, strlen($prefix))) + 1 : 1;

        return $prefix.str_pad((string) $sequence, 4, '0', STR_PAD_LEFT);
    }
}
