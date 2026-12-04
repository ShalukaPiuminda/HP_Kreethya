<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Customer;
use App\Models\RolePermission;
use App\Models\User;
use App\Services\CustomerSnapshotService;
use App\Support\Nic;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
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
            'address' => ['nullable', 'string'],
            'latitude' => ['nullable', 'required_with:longitude', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'required_with:latitude', 'numeric', 'between:-180,180'],
            'location_note' => ['nullable', 'string', 'max:500'],
            'route_id' => ['sometimes', 'nullable', 'integer', Rule::exists('m_routes', 'id')->where('BC', $this->branchCode())],
            // Only used when changing a locked NIC; never stored on the customer.
            'nic_change_reason' => ['nullable', 'string', 'max:255'],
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
            ->selectRaw(CustomerSnapshotService::nicLockedSql().' as nic_locked');
    }

    protected function prepareValidatedData(array $validated, ?Model $model = null): array
    {
        if ($model && (array_key_exists('latitude', $validated) xor array_key_exists('longitude', $validated))) {
            throw ValidationException::withMessages(['latitude' => 'Send both latitude and longitude together, or clear both.']);
        }
        unset($validated['nic_change_reason']);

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

        DB::transaction(function () use ($record, $validated, $snapshots, $user, &$reason) {
            $tracked = ['name', 'NIC', 'phone', 'address'];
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

    /**
     * Resolves a pasted Google Maps link (including maps.app.goo.gl short links,
     * which hide the coordinates behind a redirect the browser can't follow
     * itself due to CORS) down to a latitude/longitude pair.
     */
    public function resolveLocationLink(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'url' => ['required', 'string', 'max:2048', 'regex:/^https?:\/\//i'],
        ]);

        $host = strtolower((string) parse_url($validated['url'], PHP_URL_HOST));
        $allowedHosts = ['google.com', 'www.google.com', 'maps.google.com', 'goo.gl', 'maps.app.goo.gl'];
        if ($host === '' || ! in_array($host, $allowedHosts, true)) {
            return $this->errorResponse('Only Google Maps links are supported.', 422);
        }

        $url = $validated['url'];
        $body = '';
        try {
            for ($hop = 0; $hop < 5; $hop++) {
                // Google serves a cookie-consent interstitial instead of the real
                // page to requests with no cookies at all (which every server-side
                // fetch is, by default) — this header is the standard bypass.
                $response = Http::timeout(5)
                    ->withHeaders(['Cookie' => 'CONSENT=YES+1', 'User-Agent' => 'Mozilla/5.0'])
                    ->withOptions(['allow_redirects' => false])
                    ->get($url);
                $body = $response->body();
                if ($response->status() < 300 || $response->status() >= 400) {
                    break;
                }
                $next = $response->header('Location');
                if (! $next) {
                    break;
                }
                $url = $next;
            }
        } catch (\Throwable $e) {
            return $this->errorResponse('Could not open that link.', 422);
        }

        // The final URL usually carries the coordinates; if Google served an
        // interstitial or a page that keeps them embedded in the HTML instead,
        // fall back to scanning the response body for the same patterns.
        $coordinates = $this->extractCoordinates($url) ?? $this->extractCoordinates($body);
        if (! $coordinates) {
            return $this->errorResponse('Could not find a location in that link.', 422);
        }

        return $this->successResponse($coordinates);
    }

    private function extractCoordinates(string $text): ?array
    {
        $patterns = [
            // The !3d/!4d marker pins the actual place; @lat,lng is only the map's
            // viewport center and may be less precise if present in the same URL.
            '/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/',
            '/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/',
            '/[?&]q=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/',
            // The format a maps.app.goo.gl "share location" link redirects to:
            // .../maps/search/7.306780,+80.634834/...
            '/\/maps\/search\/(-?\d{1,3}\.\d+),\s*\+?\s*(-?\d{1,3}\.\d+)/',
        ];

        foreach ($patterns as $pattern) {
            if (preg_match($pattern, $text, $matches)) {
                $lat = (float) $matches[1];
                $lng = (float) $matches[2];
                if (abs($lat) <= 90 && abs($lng) <= 180) {
                    return ['latitude' => $lat, 'longitude' => $lng];
                }
            }
        }

        return null;
    }

    protected function searchableColumns(): array
    {
        return ['Code', 'name', 'NIC', 'phone'];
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
