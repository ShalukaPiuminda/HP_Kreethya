<?php

namespace App\Services;

use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\ChequeStatusHistory;
use App\Models\TBankEntry;
use App\Models\TCusCheque;
use App\Models\TSupCheque;
use App\Models\User;
use Illuminate\Validation\ValidationException;

class ChequeEntryService
{
    public function __construct(
        private readonly AccountingService $accountingService,
        private readonly BankEntryService $bankEntryService,
    ) {
    }

    public function options(string $branchCode)
    {
        return BankDetail::query()
            ->where('BC', $branchCode)
            ->with(['branches' => fn ($query) => $query
                ->where('BC', $branchCode)
                ->orderBy('branch_name')])
            ->orderBy('bank_name')
            ->get(['id', 'bank_name', 'account_no', 'BC']);
    }

    public function createCustomer(
        string $transactionNumber,
        string $transactionType,
        string $transactionDate,
        float $amount,
        array $data,
        User $user,
        string $creditAccount = AccountingService::ACCOUNTS_RECEIVABLE,
        bool $postAccounting = true
    ): TCusCheque {
        [$bank, $branch] = $this->resolveSource($data, $user);
        $this->requireFields($data, ['cheque_no', 'account_no', 'due_date']);

        $cheque = TCusCheque::create([
            'trans_no' => $transactionNumber,
            'trans_type' => $transactionType,
            'source_bank_detail_id' => $bank->id,
            'source_bank_branch_id' => $branch->id,
            'bank' => $bank->bank_name,
            'branch_code' => $branch->branch_code,
            'cheques_no' => $data['cheque_no'],
            'acc_no' => $data['account_no'],
            'due_date' => $data['due_date'],
            'amount' => $amount,
            'status' => 'pending',
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);

        $this->recordHistory('customer', $cheque->id, $transactionDate, $transactionType, $user);

        if ($postAccounting) {
            $this->accountingService->postBalanced(
                'CUSTOMER_CHEQUE_RECEIPT',
                "CUS-CHQ-{$cheque->id}-RECEIPT",
                $transactionDate,
                AccountingService::CHEQUES_IN_HAND,
                $creditAccount,
                $amount,
                $user
            );
        }

        return $cheque;
    }

    public function createSupplier(
        string $transactionNumber,
        string $transactionType,
        string $transactionDate,
        float $amount,
        array $data,
        User $user
    ): TSupCheque {
        [$bank, $branch] = $this->resolveSource($data, $user);
        // Supplier cheques are drawn on our own bank account, so the account number
        // comes from the bank master unless one is given explicitly.
        if (blank($data['account_no'] ?? null)) {
            $data['account_no'] = $bank->account_no;
        }
        $this->requireFields($data, ['cheque_no', 'account_no', 'release_date']);

        $cheque = TSupCheque::create([
            'trans_no' => $transactionNumber,
            'trans_type' => $transactionType,
            'source_bank_detail_id' => $bank->id,
            'source_bank_branch_id' => $branch->id,
            'bank' => $bank->bank_name,
            'branch_code' => $branch->branch_code,
            'cheques_no' => $data['cheque_no'],
            'acc_no' => $data['account_no'],
            'release_date' => $data['release_date'],
            'amount' => $amount,
            'status' => 'pending',
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);

        $this->recordHistory('supplier', $cheque->id, $transactionDate, $transactionType, $user);
        $this->accountingService->postBalanced(
            'SUPPLIER_CHEQUE_ISSUE',
            "SUP-CHQ-{$cheque->id}-ISSUE",
            $transactionDate,
            AccountingService::ACCOUNTS_PAYABLE,
            AccountingService::CHEQUES_PAYABLE,
            $amount,
            $user
        );
        $this->recordSupplierWithdrawal($cheque, $user);

        return $cheque;
    }

    /**
     * A cheque we write is money out of our bank account on the cheque date
     * (cash-book practice). A post-dated cheque stays in Cheques Payable until then.
     * Clearing later only marks it as paid by the bank; a return reverses this.
     */
    public function recordSupplierWithdrawal(TSupCheque $cheque, User $user): void
    {
        $number = "SUP-CHQ-{$cheque->id}-WDL";
        $date = $cheque->release_date?->format('Y-m-d') ?? now()->format('Y-m-d');

        $this->accountingService->postBalanced(
            'SUPPLIER_CHEQUE_WDL',
            $number,
            $date,
            AccountingService::CHEQUES_PAYABLE,
            AccountingService::BANK,
            (float) $cheque->amount,
            $user
        );
        $this->bankEntryService->recordSystemEntry(
            $number,
            $date,
            (int) $cheque->source_bank_detail_id,
            TBankEntry::TYPE_WITHDRAWAL,
            AccountingService::CHEQUES_PAYABLE,
            AccountingService::BANK,
            (float) $cheque->amount,
            "Cheque {$cheque->cheques_no} issued ({$cheque->trans_type} {$cheque->trans_no})",
            TBankEntry::SOURCE_SUPPLIER_CHEQUE,
            (string) $cheque->id,
            $user
        );
    }

    /** Undo the bank withdrawal of a cheque that is cancelled or returned before it cleared. */
    public function reverseSupplierWithdrawal(TSupCheque $cheque, string $reason, User $user): void
    {
        $this->bankEntryService->reverseSystemEntry("SUP-CHQ-{$cheque->id}-WDL", $reason, $user);
    }

    public function validateSource(array $data, User $user): void
    {
        $this->resolveSource($data, $user);
    }

    private function resolveSource(array $data, User $user): array
    {
        $this->requireFields($data, ['bank_id', 'bank_branch_id']);

        $bank = BankDetail::query()
            ->whereKey($data['bank_id'])
            ->where('BC', $user->BC)
            ->first();
        $branch = BankBranch::query()
            ->whereKey($data['bank_branch_id'])
            ->where('bank_id', $data['bank_id'])
            ->where('BC', $user->BC)
            ->first();

        if (! $bank) {
            throw ValidationException::withMessages([
                'cheque.bank_id' => 'Select a valid bank from the bank master.',
            ]);
        }
        if (! $branch) {
            throw ValidationException::withMessages([
                'cheque.bank_branch_id' => 'Select a valid branch for the selected bank.',
            ]);
        }

        return [$bank, $branch];
    }

    private function requireFields(array $data, array $fields): void
    {
        foreach ($fields as $field) {
            if (blank($data[$field] ?? null)) {
                throw ValidationException::withMessages([
                    "cheque.{$field}" => 'This cheque field is required.',
                ]);
            }
        }
    }

    private function recordHistory(
        string $type,
        int $chequeId,
        string $date,
        string $transactionType,
        User $user
    ): void {
        ChequeStatusHistory::create([
            'cheque_type' => $type,
            'cheque_id' => $chequeId,
            'from_status' => null,
            'to_status' => 'pending',
            'action_date' => $date,
            'reason' => "{$transactionType} cheque recorded from bank master.",
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);
    }
}
