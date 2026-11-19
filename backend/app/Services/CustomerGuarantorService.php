<?php

namespace App\Services;

use App\Models\Customer;
use App\Models\MGuarantor;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Keeps the "customer is also a guarantor" link in step.
 *
 * Turning it on creates a guarantor with the customer's details (or links an
 * existing guarantor in the same branch with the same NIC). Turning it off
 * removes that guarantor, unless an HP agreement already names them.
 */
class CustomerGuarantorService
{
    public function linkedGuarantor(Customer $customer): ?MGuarantor
    {
        return MGuarantor::query()->where('customer_code', $customer->Code)->first();
    }

    public function isGuarantorSql(): string
    {
        return '(CASE WHEN EXISTS (SELECT 1 FROM m_guarantors g WHERE g.customer_code = customers.Code) THEN 1 ELSE 0 END)';
    }

    /**
     * $enabled = null: leave the link as it is, but refresh the copied details.
     */
    public function sync(Customer $customer, ?bool $enabled, ?string $uid): void
    {
        $guarantor = $this->linkedGuarantor($customer);

        if ($enabled === false) {
            if ($guarantor) {
                $this->remove($guarantor);
            }

            return;
        }

        if ($enabled === null && ! $guarantor) {
            return;
        }

        if (blank($customer->NIC)) {
            throw ValidationException::withMessages([
                'is_guarantor' => 'A guarantor needs a NIC. Enter the customer\'s NIC first.',
            ]);
        }

        if (! $guarantor) {
            $guarantor = MGuarantor::query()->where('NIC', $customer->NIC)->first();

            if ($guarantor && ($guarantor->BC !== $customer->BC || filled($guarantor->customer_code))) {
                throw ValidationException::withMessages([
                    'is_guarantor' => "Guarantor {$guarantor->Code} already uses this NIC, so this customer cannot be added as a guarantor.",
                ]);
            }
        }

        $details = [
            'customer_code' => $customer->Code,
            'name' => $customer->name,
            'NIC' => $customer->NIC,
            'phone' => $customer->phone ? mb_substr($customer->phone, 0, 15) : null,
            'address' => $customer->address,
            'UID' => $uid ?? $customer->UID,
        ];

        if ($guarantor) {
            $guarantor->update($details);

            return;
        }

        MGuarantor::create($details + [
            'Code' => $this->nextCode(),
            'BC' => $customer->BC,
        ]);
    }

    /**
     * Delete the linked guarantor when the customer is deleted, if it is unused.
     */
    public function removeForDeletedCustomer(string $customerCode): void
    {
        $guarantor = MGuarantor::query()->where('customer_code', $customerCode)->first();

        if ($guarantor && ! $this->usedOnAgreement($guarantor)) {
            $guarantor->delete();
        } elseif ($guarantor) {
            // Keep the guarantor for the agreements that name them, just unlink it.
            $guarantor->update(['customer_code' => null]);
        }
    }

    public function usedOnAgreement(MGuarantor $guarantor): ?string
    {
        return DB::table('t_hire_purchase_sums')
            ->where('BC', $guarantor->BC)
            ->where(fn ($query) => $query
                ->where('guarantor_1_code', $guarantor->Code)
                ->orWhere('guarantor_2_code', $guarantor->Code))
            ->value('invoice_no');
    }

    private function remove(MGuarantor $guarantor): void
    {
        if ($invoiceNo = $this->usedOnAgreement($guarantor)) {
            throw ValidationException::withMessages([
                'is_guarantor' => "This customer is a guarantor on HP agreement {$invoiceNo}, so they cannot be removed from guarantors.",
            ]);
        }

        $guarantor->delete();
    }

    private function nextCode(): string
    {
        $maximum = MGuarantor::query()
            ->where('Code', 'like', 'GUA%')
            ->lockForUpdate()
            ->pluck('Code')
            ->map(fn (string $code) => (int) substr($code, 3))
            ->max() ?? 0;

        return 'GUA'.str_pad((string) ($maximum + 1), 4, '0', STR_PAD_LEFT);
    }
}
