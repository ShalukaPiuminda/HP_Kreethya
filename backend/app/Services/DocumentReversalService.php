<?php

namespace App\Services;

use App\Models\ChequeStatusHistory;
use App\Models\Customer;
use App\Models\TAdvancCusPayment;
use App\Models\TAccountTran;
use App\Models\TCusCheque;
use App\Models\TCustomerAccountTrance;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;

/**
 * Undoes the postings of a document that is being edited. Nothing is deleted from the
 * books: every GL / customer ledger posting gets a mirror entry typed "{TYPE}_EDIT_REV"
 * and numbered "{number}-R{edit}". Callers hold the transaction and the locks.
 */
class DocumentReversalService
{
    public const TYPE_SUFFIX = '_EDIT_REV';

    public function __construct(private readonly AccountingService $accountingService) {}

    /** Mirror the GL postings made under these exact numbers. */
    public function reverseGl(array $numbers, int $edit, string $date, User $user): void
    {
        TAccountTran::query()
            ->where('BC', $user->BC)
            ->whereIn('trance_no', array_values(array_unique($numbers)))
            ->where('trance_type', 'not like', '%'.self::TYPE_SUFFIX)
            ->orderBy('id')
            ->get()
            ->groupBy(fn (TAccountTran $row) => $row->trance_type.'|'.$row->trance_no)
            ->each(function ($rows) use ($edit, $date, $user) {
                $first = $rows->first();
                $this->accountingService->postJournal(
                    $first->trance_type.self::TYPE_SUFFIX,
                    $first->trance_no.'-R'.$edit,
                    $date,
                    $rows->map(fn (TAccountTran $row) => [
                        'account' => $row->AccCode,
                        'debit' => (float) $row->cr_amount,
                        'credit' => (float) $row->dr_amount,
                    ])->all(),
                    $user
                );
            });
    }

    /** Mirror the customer ledger rows made under these exact numbers. */
    public function reverseCustomerLedger(array $numbers, int $edit, string $date, User $user): void
    {
        TCustomerAccountTrance::query()
            ->where('BC', $user->BC)
            ->whereIn('trance_no', array_values(array_unique($numbers)))
            ->where('trance_type', 'not like', '%'.self::TYPE_SUFFIX)
            ->orderBy('id')
            ->get()
            ->each(function (TCustomerAccountTrance $row) use ($edit, $date, $user) {
                $number = $row->trance_no.'-R'.$edit;
                TCustomerAccountTrance::create([
                    'no' => $number,
                    'customer_code' => $row->customer_code,
                    'dr_amount' => $row->cr_amount,
                    'cr_amount' => $row->dr_amount,
                    'trance_type' => $row->trance_type.self::TYPE_SUFFIX,
                    'trance_no' => $number,
                    'dDate' => $date,
                    'BC' => $user->BC,
                    'UID' => $user->username,
                ]);
            });
    }

    /**
     * Give back the customer advance a document consumed.
     *
     * @param  class-string<Model>  $allocationModel  TCustomerAdvanceAllocation or TCustomerHpAdvanceAllocation
     * @return float amount released
     */
    public function releaseAdvance(string $allocationModel, string $documentColumn, string $documentNo, string $customerCode, User $user): float
    {
        $allocations = $allocationModel::query()
            ->where('BC', $user->BC)
            ->where($documentColumn, $documentNo)
            ->lockForUpdate()
            ->get();
        if ($allocations->isEmpty()) {
            return 0.0;
        }

        foreach ($allocations as $allocation) {
            $advance = TAdvancCusPayment::query()
                ->where('BC', $user->BC)
                ->where('payment_no', $allocation->advance_payment_no)
                ->lockForUpdate()
                ->firstOrFail();
            $advance->remaining_amount = round((float) $advance->remaining_amount + (float) $allocation->amount_allocated, 2);
            $advance->is_carried_forward = false;
            if ($advance->carried_forward_invoice_no === $documentNo) {
                $advance->carried_forward_invoice_no = null;
            }
            $advance->save();
            $allocation->delete();
        }

        $released = round((float) $allocations->sum('amount_allocated'), 2);
        $customer = Customer::query()
            ->where('Code', $customerCode)
            ->where('BC', $user->BC)
            ->lockForUpdate()
            ->firstOrFail();
        $customer->advance_balance = round((float) $customer->advance_balance + $released, 2);
        $customer->save();

        return $released;
    }

    /** The cheque recorded for a document, if any (any status). */
    public function findCheque(string $transType, string $transNo, User $user): ?TCusCheque
    {
        return TCusCheque::query()
            ->where('BC', $user->BC)
            ->where('trans_type', $transType)
            ->where('trans_no', $transNo)
            ->where('status', '!=', 'cancelled')
            ->first();
    }

    /** Cancel the document's pending cheque. Returns the cancelled cheque, if there was one. */
    public function cancelPendingCheque(string $transType, string $transNo, string $reason, string $date, User $user): ?TCusCheque
    {
        $cheque = TCusCheque::query()
            ->where('BC', $user->BC)
            ->where('trans_type', $transType)
            ->where('trans_no', $transNo)
            ->where('status', 'pending')
            ->lockForUpdate()
            ->first();
        if (! $cheque) {
            return null;
        }

        $cheque->update([
            'status' => 'cancelled',
            'return_reason' => $reason,
            'processed_by' => $user->id,
            'status_changed_at' => now(),
        ]);
        ChequeStatusHistory::create([
            'cheque_type' => 'customer',
            'cheque_id' => $cheque->id,
            'from_status' => 'pending',
            'to_status' => 'cancelled',
            'action_date' => $date,
            'reason' => $reason,
            'BC' => $user->BC,
            'UID' => $user->username,
        ]);

        return $cheque;
    }
}
