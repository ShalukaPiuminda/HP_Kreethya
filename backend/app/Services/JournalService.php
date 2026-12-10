<?php

namespace App\Services;

use App\Models\MChartofAccount;
use App\Models\TJournalEntry;
use App\Models\User;
use App\Support\DayEnd;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Manual journal vouchers (JV).
 *
 * A posted entry is never removed from the books. Editing it reverses the current GL posting
 * ("JOURNAL_EDIT_REV" / "{no}-R{n}") and re-posts the new lines under "{no}-E{n}"; deleting it
 * reverses the posting and keeps the entry as "void" with its reason. Drafts never reached the
 * ledger, so they are edited in place and deleted outright.
 */
class JournalService
{
    public const GL_TYPE = 'JOURNAL';

    public function __construct(
        private readonly AccountingService $accountingService,
        private readonly DocumentReversalService $documentReversalService,
        private readonly FinancialService $financialService,
    ) {}

    public function create(array $data, User $user): TJournalEntry
    {
        return DB::transaction(function () use ($data, $user) {
            $lines = $this->validatedLines($data, $user);

            $entry = TJournalEntry::create([
                'jv_no' => $this->financialService->nextNumber('JV', $user->BC, TJournalEntry::class, 'jv_no'),
                'date' => $data['date'],
                'narration' => $data['narration'],
                'reference' => $data['reference'] ?? null,
                'status' => 'draft',
                'total' => $this->total($lines),
                'BC' => $user->BC,
                'UID' => $user->username,
            ]);
            $entry->lines()->createMany($lines);

            if (! empty($data['post_now'])) {
                return $this->postLocked($entry, (bool) ($data['override_day_end'] ?? false), $user);
            }

            return $this->fresh($entry);
        });
    }

    public function post(TJournalEntry $entry, bool $override, User $user): TJournalEntry
    {
        return DB::transaction(function () use ($entry, $override, $user) {
            return $this->postLocked($this->lock($entry->id, $user), $override, $user);
        });
    }

    public function update(TJournalEntry $entry, array $data, User $user): TJournalEntry
    {
        return DB::transaction(function () use ($entry, $data, $user) {
            $entry = $this->lock($entry->id, $user);
            $this->assertChangeable($entry);
            $lines = $this->validatedLines($data, $user);

            $values = [
                'date' => $data['date'],
                'narration' => $data['narration'],
                'reference' => $data['reference'] ?? null,
                'total' => $this->total($lines),
                'UID' => $user->username,
            ];

            if ($entry->status === 'posted') {
                $reason = trim((string) ($data['reason'] ?? ''));
                if ($reason === '') {
                    throw ValidationException::withMessages(['reason' => 'Give a reason for editing a posted journal entry.']);
                }
                $override = (bool) ($data['override_day_end'] ?? false);
                DayEnd::assertOpenOrOverride($entry->date->format('Y-m-d'), $user, $override);
                DayEnd::assertOpenOrOverride($data['date'], $user, $override);

                $edit = (int) $entry->edit_count + 1;
                $this->documentReversalService->reverseGl(
                    [$entry->activeGlNumber()],
                    $edit,
                    $entry->date->format('Y-m-d'),
                    $user
                );
                $values += ['edit_count' => $edit, 'last_edit_reason' => $reason];
            }

            $entry->update($values);
            $entry->lines()->delete();
            $entry->lines()->createMany($lines);

            if ($entry->status === 'posted') {
                $this->postToLedger($entry->fresh(), $user);
            }

            return $this->fresh($entry);
        });
    }

    /** @return string 'deleted' (draft removed) or 'voided' (posted entry reversed and kept) */
    public function delete(TJournalEntry $entry, ?string $reason, bool $override, User $user): string
    {
        return DB::transaction(function () use ($entry, $reason, $override, $user) {
            $entry = $this->lock($entry->id, $user);

            if ($entry->status === 'draft') {
                $entry->lines()->delete();
                $entry->delete();

                return 'deleted';
            }

            $this->assertChangeable($entry);
            if (! $reason || trim($reason) === '') {
                throw ValidationException::withMessages(['reason' => 'Give a reason for deleting a posted journal entry.']);
            }
            DayEnd::assertOpenOrOverride($entry->date->format('Y-m-d'), $user, $override);

            $this->documentReversalService->reverseGl(
                [$entry->activeGlNumber()],
                (int) $entry->edit_count + 1,
                $entry->date->format('Y-m-d'),
                $user
            );
            $entry->update([
                'status' => 'void',
                'void_reason' => trim($reason),
                'voided_by' => $user->username,
                'voided_at' => now(),
                'UID' => $user->username,
            ]);

            return 'voided';
        });
    }

    /** Why this entry cannot be edited or deleted (empty when it can). */
    public function blockers(TJournalEntry $entry): array
    {
        return $entry->status === 'void'
            ? ['This journal entry has already been deleted (void).']
            : [];
    }

    private function postLocked(TJournalEntry $entry, bool $override, User $user): TJournalEntry
    {
        if ($entry->status !== 'draft') {
            throw ValidationException::withMessages(['journal' => 'Only draft journal entries can be posted.']);
        }
        DayEnd::assertOpenOrOverride($entry->date->format('Y-m-d'), $user, $override);
        // Re-check: accounts may have been deactivated since the draft was saved. Control accounts
        // were already authorised when the draft was saved.
        $this->validatedLines(
            ['lines' => $entry->lines()->get()->map->only(['account_code', 'debit', 'credit', 'memo'])->all()],
            $user,
            true
        );

        $this->postToLedger($entry, $user);
        $entry->update([
            'status' => 'posted',
            'posted_by' => $user->username,
            'posted_at' => now(),
            'UID' => $user->username,
        ]);

        return $this->fresh($entry);
    }

    private function postToLedger(TJournalEntry $entry, User $user): void
    {
        $this->accountingService->postJournal(
            self::GL_TYPE,
            $entry->activeGlNumber(),
            $entry->date->format('Y-m-d'),
            $entry->lines()->get()->map(fn ($line) => [
                'account' => $line->account_code,
                'debit' => (float) $line->debit,
                'credit' => (float) $line->credit,
                'reference' => $entry->jv_no,
            ])->all(),
            $user
        );
    }

    /**
     * Checks an entry the way an accountant would: two or more lines, each line on exactly one
     * side, at least one debit and one credit, totals equal, active accounts only, and no
     * sub-ledger control accounts (unless a Super Admin explicitly allows it).
     */
    private function validatedLines(array $data, User $user, bool $controlAlreadyChecked = false): array
    {
        $raw = array_values($data['lines'] ?? []);
        if (count($raw) < 2) {
            throw ValidationException::withMessages(['lines' => 'A journal entry needs at least two lines.']);
        }

        $lines = [];
        foreach ($raw as $i => $line) {
            $debit = round((float) ($line['debit'] ?? 0), 2);
            $credit = round((float) ($line['credit'] ?? 0), 2);
            if ($debit < 0 || $credit < 0) {
                throw ValidationException::withMessages(["lines.{$i}" => 'Line '.($i + 1).': amounts cannot be negative.']);
            }
            if (($debit > 0) === ($credit > 0)) {
                throw ValidationException::withMessages(["lines.{$i}" => 'Line '.($i + 1).': enter either a debit or a credit amount, not both or neither.']);
            }
            $lines[] = [
                'line_no' => $i + 1,
                'account_code' => (string) ($line['account_code'] ?? ''),
                'debit' => $debit,
                'credit' => $credit,
                'memo' => isset($line['memo']) && trim((string) $line['memo']) !== '' ? trim((string) $line['memo']) : null,
            ];
        }

        $debits = round(array_sum(array_column($lines, 'debit')), 2);
        $credits = round(array_sum(array_column($lines, 'credit')), 2);
        if ($debits <= 0 || $credits <= 0) {
            throw ValidationException::withMessages(['lines' => 'A journal entry needs at least one debit line and one credit line.']);
        }
        if (abs($debits - $credits) > 0.009) {
            throw ValidationException::withMessages([
                'lines' => 'Debits ('.number_format($debits, 2).') and credits ('.number_format($credits, 2).') must be equal. Difference: '.number_format(abs($debits - $credits), 2).'.',
            ]);
        }

        $codes = array_values(array_unique(array_column($lines, 'account_code')));
        if (count($codes) < 2) {
            throw ValidationException::withMessages(['lines' => 'A journal entry must move value between at least two different accounts.']);
        }
        $accounts = MChartofAccount::query()->whereIn('code', $codes)->where('BC', $user->BC)->get()->keyBy('code');
        foreach ($lines as $i => $line) {
            $account = $accounts->get($line['account_code']);
            if (! $account) {
                throw ValidationException::withMessages(["lines.{$i}" => 'Line '.($i + 1).': select a valid ledger account.']);
            }
            if (! $account->is_active) {
                throw ValidationException::withMessages(["lines.{$i}" => "Line ".($i + 1).": account {$account->code} {$account->description} is inactive."]);
            }
        }

        if (! $controlAlreadyChecked) {
            $allowControl = ! empty($data['allow_control_accounts']) && $user->isSuperAdmin();
            foreach ($lines as $i => $line) {
                $module = AccountingService::CONTROL_ACCOUNTS[$line['account_code']] ?? null;
                if ($module && ! $allowControl) {
                    $name = $accounts->get($line['account_code'])->description;
                    throw ValidationException::withMessages([
                        "lines.{$i}" => "Line ".($i + 1).": {$line['account_code']} {$name} is a control account kept in step with its own sub-ledger. Record this through {$module} instead, or ask a Super Admin to allow control accounts.",
                    ]);
                }
            }
        }

        return $lines;
    }

    private function total(array $lines): float
    {
        return round(array_sum(array_column($lines, 'debit')), 2);
    }

    private function assertChangeable(TJournalEntry $entry): void
    {
        if ($blockers = $this->blockers($entry)) {
            throw ValidationException::withMessages(['journal' => $blockers]);
        }
    }

    private function lock(int $id, User $user): TJournalEntry
    {
        return TJournalEntry::query()
            ->whereKey($id)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->firstOrFail();
    }

    private function fresh(TJournalEntry $entry): TJournalEntry
    {
        return $entry->fresh()->load('lines.account');
    }
}
