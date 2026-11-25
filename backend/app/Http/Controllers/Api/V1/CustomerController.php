<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Customer;
use App\Models\RolePermission;
use App\Models\User;
use App\Services\CustomerGuarantorService;
use App\Services\CustomerSnapshotService;
use App\Support\Nic;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class CustomerController extends GeneratedCodeCrudController
{
    protected function modelClass(): string
    {
        return Customer::class;
    }

    protected function resourceName(): string
    {
        return 'customer';
    }

    protected function codeField(): string
    {
        return 'Code';
    }

    protected function codePrefix(): string
    {
        return 'CUST';
    }

    protected function rules(?Model $model = null): array
    {
        return [
            'name' => [$model ? 'sometimes' : 'required', 'string', 'max:100'],
            // Optional: cash customers may have none. Valid format when entered.
            // Credit sales and HP agreements check for a valid NIC themselves.
            'NIC' => [
                ...$this->nicRules(false, $model, optional: true),
                Rule::unique('customers', 'NIC')->ignore($model?->getKey()),
            ],
            'phone' => $this->mobilePhoneRules(),
            // Optional extra contact number: landline or another mobile. Not used for SMS.
            'phone2' => ['nullable', 'string', 'max:15', 'regex:/^\+?[0-9][0-9\s\-]{5,14}$/'],
            'address' => ['nullable', 'string'],
            'latitude' => ['nullable', 'required_with:longitude', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'required_with:latitude', 'numeric', 'between:-180,180'],
            'location_note' => ['nullable', 'string', 'max:500'],
            // Only used when changing a locked NIC; never stored on the customer.
            'nic_change_reason' => ['nullable', 'string', 'max:255'],
            // Also list this customer as a guarantor (see CustomerGuarantorService).
            'is_guarantor' => ['nullable', 'boolean'],
        ];
    }

    /**
     * Every customer row carries `nic_locked`: true once they have a credit
     * sale or HP agreement. The form uses it to lock the NIC field.
     */
    protected function query(): Builder
    {
        return parent::query()
            ->select('customers.*')
            ->selectRaw(CustomerSnapshotService::nicLockedSql().' as nic_locked')
            ->selectRaw(app(CustomerGuarantorService::class)->isGuarantorSql().' as is_guarantor');
    }

    /** The "is_guarantor" toggle from the request: null when it was not sent. */
    private function guarantorToggle(): ?bool
    {
        // "Customer is also a guarantor" belongs to the customers as guarantors feature.
        if (! \App\Support\Features::enabled(\App\Support\Features::CUSTOMERS_AS_GUARANTORS)) {
            return null;
        }

        return request()->input('is_guarantor') !== null
            ? request()->boolean('is_guarantor')
            : null;
    }

    /**
     * Create the customer and, when the toggle is on, their guarantor record,
     * together: if the guarantor cannot be created, the customer is not saved.
     */
    public function store(Request $request): JsonResponse
    {
        $this->normaliseRequest($request);
        $validated = $this->prepareValidatedData($request->validate($this->rules()));
        $toggle = $this->guarantorToggle();

        $record = DB::transaction(function () use ($validated, $toggle) {
            $record = Customer::create($validated);

            if ($toggle) {
                app(CustomerGuarantorService::class)->sync($record, true, auth()->user()?->username);
            }

            return $record;
        });

        return $this->successResponse(
            $this->findRecord($record->getKey()),
            'Customer created successfully.',
            201
        );
    }

    public function update(Request $request, int|string $id): JsonResponse
    {
        $response = parent::update($request, $id);

        // Re-read so the response carries the fresh is_guarantor / nic_locked flags.
        if ($response->getStatusCode() === 200 && ($record = $this->findRecord($id))) {
            return $this->successResponse($record, 'Customer updated successfully.');
        }

        return $response;
    }

    /**
     * Deleting a customer also removes their guarantor record, unless an HP
     * agreement names them as guarantor (then it is kept, just unlinked).
     */
    public function destroy(int|string $id): JsonResponse
    {
        $code = $this->findRecord($id)?->Code;
        $response = parent::destroy($id);

        if ($code && $response->getStatusCode() === 200) {
            app(CustomerGuarantorService::class)->removeForDeletedCustomer($code);
        }

        return $response;
    }

    protected function prepareValidatedData(array $validated, ?Model $model = null): array
    {
        if ($model && (array_key_exists('latitude', $validated) xor array_key_exists('longitude', $validated))) {
            throw ValidationException::withMessages(['latitude' => 'Send both latitude and longitude together, or clear both.']);
        }
        unset($validated['nic_change_reason'], $validated['is_guarantor']);

        return parent::prepareValidatedData($validated, $model);
    }

    /**
     * Save the customer, log who changed what, and refresh the copied details
     * on their invoices, HP agreements, payments, etc. All in one transaction:
     * if any step fails, the customer edit is rolled back too.
     *
     * Once a customer has a credit sale or HP agreement their NIC is locked:
     * only users with the "Edit NIC" permission (customer-nic, update) can
     * change it, and they must give a reason.
     */
    protected function performUpdate(Model $record, array $validated): void
    {
        $snapshots = app(CustomerSnapshotService::class);
        $user = auth()->user();
        $reason = trim((string) request()->input('nic_change_reason', '')) ?: null;

        $toggle = $this->guarantorToggle();

        DB::transaction(function () use ($record, $validated, $snapshots, $user, &$reason, $toggle) {
            $tracked = ['name', 'NIC', 'phone', 'phone2', 'address'];
            $before = $record->only($tracked);
            $nicChanging = array_key_exists('NIC', $validated)
                && Nic::normalise((string) $validated['NIC']) !== Nic::normalise((string) $record->NIC);

            if ($nicChanging && $snapshots->isNicLocked($record)) {
                if (blank($validated['NIC'])) {
                    throw ValidationException::withMessages([
                        'NIC' => 'The NIC cannot be removed: this customer has credit sales or HP agreements, which need a NIC.',
                    ]);
                }

                if (! $this->canEditLockedNic($user)) {
                    throw ValidationException::withMessages([
                        'NIC' => 'This customer has credit sales or HP agreements, so their NIC is locked. Ask a manager or admin with the "Edit NIC" permission to change it.',
                    ]);
                }

                if ($reason === null || mb_strlen($reason) < 5) {
                    throw ValidationException::withMessages([
                        'nic_change_reason' => 'Give a reason for changing the NIC (at least 5 characters), e.g. "Typo correction" or "New NIC card issued".',
                    ]);
                }
            } elseif (! $nicChanging) {
                // A reason only belongs on the log when the NIC actually changed.
                $reason = null;
            }

            $record->update($validated);

            // Add to / remove from guarantors, and keep a linked guarantor's details current.
            app(CustomerGuarantorService::class)->sync($record, $toggle, $user?->username);

            $changed = array_intersect($tracked, array_keys($record->getChanges()));
            if ($changed === []) {
                return;
            }

            $snapshots->logCustomerChange(
                $record,
                array_intersect_key($before, array_flip($changed)),
                $user?->username,
                $reason
            );

            $snapshots->sync(
                $record,
                $before['NIC'],
                apply: true,
                source: CustomerSnapshotService::SOURCE_CUSTOMER_UPDATE,
                uid: $user?->username,
                reason: $reason,
            );
        });
    }

    private function canEditLockedNic(?User $user): bool
    {
        if (! $user) {
            return false;
        }

        if ($user->isSuperAdmin() || $user->isDeveloper()) {
            return true;
        }

        return (bool) RolePermission::query()
            ->where('role_id', $user->role_id)
            ->where('module', 'customer-nic')
            ->value('can_update');
    }

    protected function searchableColumns(): array
    {
        return ['Code', 'name', 'NIC', 'phone', 'phone2'];
    }

    protected function defaultOrderColumn(): string
    {
        return 'Code';
    }

    protected function defaultOrderDirection(): string
    {
        return 'asc';
    }
}
