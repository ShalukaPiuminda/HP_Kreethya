<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Http\Controllers\Api\V1\Recovery\Concerns\ResolvesCollectorAssignments;
use App\Models\Customer;
use App\Models\RecoveryVisit;
use App\Models\RecoveryPaymentSubmission;
use App\Models\THirePurchaseSum;
use App\Models\TInstalment;
use App\Services\CustomerSnapshotService;
use App\Services\HPService;
use App\Services\Sms\NotifyLkClient;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class RecoveryCustomerController extends BaseController
{
    use ResolvesCollectorAssignments;

    private const UNPAID_STATUSES = ['pending', 'partial'];

    public function __construct(private readonly HPService $hpService)
    {
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'search' => ['nullable', 'string', 'max:100'],
            'plan' => ['sometimes', 'boolean'],
            'filter' => ['nullable', Rule::in(['all', 'overdue', 'due_today', 'upcoming', 'visited', 'not_visited'])],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $user = $request->user();
        $routeIds = $this->resolveRouteIds($user);

        // An agreement exception-assigned to a different collector (via
        // t_hire_purchase_sums.collector_id) must never surface here, even
        // though the customer's route is covered by this collector today.
        $visibleToCollector = fn ($hp) => $hp->where(function ($q) use ($user) {
            $q->whereNull('collector_id')->orWhere('collector_id', $user->collector_id);
        });

        $query = Customer::query()
            ->where('BC', $user->BC)
            ->whereIn('route_id', $routeIds)
            ->when($request->boolean('plan'), fn ($q) => $q->whereHas('hpAgreements',
                fn ($hp) => $hp->where('BC', $user->BC)))
            ->when($validated['search'] ?? null, function ($q, $search) {
                $q->where(function ($inner) use ($search) {
                    $inner->where('name', 'like', "%{$search}%")
                        ->orWhere('Code', 'like', "%{$search}%")
                        ->orWhere('phone', 'like', "%{$search}%");
                });
            })
            // Drop a customer entirely if every one of their active agreements
            // has been exception-assigned to someone else — nothing here is
            // this collector's to see or collect.
            ->where(function ($q) use ($user, $visibleToCollector) {
                $q->whereDoesntHave('hpAgreements', fn ($hp) => $hp->where('BC', $user->BC)->where('status', 'active'))
                    ->orWhereHas('hpAgreements', fn ($hp) => $visibleToCollector($hp->where('BC', $user->BC)->where('status', 'active')));
            })
            ->with([
                'route.area:id,name',
                'hpAgreements' => fn ($q) => $visibleToCollector($q->where('BC', $user->BC)->where('status', 'active'))->with([
                    'instalments' => fn ($i) => $i->where('BC', $user->BC)->whereIn('status', self::UNPAID_STATUSES)->orderBy('instalment_no'),
                ]),
            ]);

        $customers = $query->orderBy('name')->orderBy('id')->paginate((int) ($validated['per_page'] ?? 50));

        $visitsToday = RecoveryVisit::query()
            ->where('user_id', $user->id)
            ->where('BC', $user->BC)->whereDate('created_at', today())
            ->whereIn('customer_id', $customers->pluck('id'))
            ->orderByDesc('id')
            ->get(['customer_id', 'visit_status'])
            ->groupBy('customer_id')
            ->map(fn ($rows) => $rows->first()->visit_status);

        $today = today();
        // Only a fully approved submission counts as "collected" — a still-pending
        // one means the salesman visited and submitted, but the money isn't
        // confirmed posted yet, so the stop should still read as just "Visited".
        $collections = RecoveryPaymentSubmission::where('user_id', $user->id)
            ->where('BC', $user->BC)->whereDate('submitted_at', $today)
            ->where('status', 'approved')->whereIn('customer_id', $customers->pluck('id'))
            ->pluck('customer_id')->flip();
        $rows = collect($customers->items())->map(function (Customer $customer) use ($today, $visitsToday, $collections) {
            $visited = $visitsToday->has($customer->id);
            $summary = $this->summarise($customer, $today, $visited);
            $arrears = $summary['arrears_amount'];
            $dueToday = $summary['dueToday'];
            return $summary + [
                'route_id' => $customer->route_id,
                'area' => $customer->route?->area?->name, 'landmark' => $customer->location_note,
                'lat' => $customer->latitude, 'lng' => $customer->longitude,
                'status' => $arrears > 0 ? 'overdue' : ($dueToday > 0 ? 'due_today' : 'upcoming'),
                'hasDueToday' => $dueToday > 0,
                'dueNow' => round($arrears + $dueToday, 2), 'arrears' => round($arrears, 2),
                'visitedToday' => $visited, 'collectedToday' => $collections->has($customer->id),
                'locationMismatch' => $visitsToday->get($customer->id) === 'location_mismatch',
            ];
        });

        $filter = $validated['filter'] ?? 'all';
        $rows = match ($filter) {
            'overdue' => $rows->filter(fn ($row) => $row['arrears_amount'] > 0)->values(),
            'due_today' => $rows->filter(fn ($row) => $row['hasDueToday'])->values(),
            'upcoming' => $rows->filter(fn ($row) => $row['next_due_date'] && $row['next_due_date'] > $today->toDateString())->values(),
            'visited' => $rows->filter(fn ($row) => $row['visited_today'])->values(),
            'not_visited' => $rows->filter(fn ($row) => ! $row['visited_today'])->values(),
            default => $rows,
        };

        return response()->json([
            'success' => true,
            'message' => 'Customers retrieved.',
            'data' => $rows,
            'meta' => [
                'current_page' => $customers->currentPage(),
                'last_page' => $customers->lastPage(),
                'per_page' => $customers->perPage(),
                'total' => $customers->total(),
            ],
        ]);
    }

    /**
     * Agreements exception-assigned directly to this collector (via
     * t_hire_purchase_sums.collector_id), independent of route/area coverage
     * — the "Exception Agreements" list in the mobile app. Same per-customer
     * shape as index() so the client can reuse its existing list rendering.
     */
    public function exceptionAgreements(Request $request)
    {
        $user = $request->user();

        if (! $user->collector_id) {
            return $this->successResponse([]);
        }

        $today = today();
        $customerIds = THirePurchaseSum::where('BC', $user->BC)
            ->where('collector_id', $user->collector_id)
            ->where('status', 'active')
            ->pluck('customer_code');

        $customers = Customer::where('BC', $user->BC)
            ->whereIn('Code', $customerIds)
            ->with([
                'route.area:id,name',
                'hpAgreements' => fn ($q) => $q->where('BC', $user->BC)
                    ->where('status', 'active')
                    ->where('collector_id', $user->collector_id)
                    ->with(['instalments' => fn ($i) => $i->where('BC', $user->BC)->whereIn('status', self::UNPAID_STATUSES)->orderBy('instalment_no')]),
            ])
            ->get();

        $visitsToday = RecoveryVisit::where('user_id', $user->id)
            ->where('BC', $user->BC)->whereDate('created_at', $today)
            ->whereIn('customer_id', $customers->pluck('id'))
            ->orderByDesc('id')
            ->get(['customer_id', 'visit_status'])
            ->groupBy('customer_id')
            ->map(fn ($rows) => $rows->first()->visit_status);

        // Same "collected today" rule as index(): only a fully approved
        // submission counts, so the mobile card reads "Visited" rather than
        // "Collected" for a still-pending one.
        $collectedToday = RecoveryPaymentSubmission::where('user_id', $user->id)
            ->where('BC', $user->BC)->whereDate('submitted_at', $today)
            ->where('status', 'approved')->whereIn('customer_id', $customers->pluck('id'))
            ->pluck('customer_id')->flip();

        $rows = $customers->map(function (Customer $customer) use ($today, $visitsToday, $collectedToday) {
            $visited = $visitsToday->has($customer->id);
            $summary = $this->summarise($customer, $today, $visited);
            $arrears = $summary['arrears_amount'];
            $dueToday = $summary['dueToday'];

            return $summary + [
                'route_id' => $customer->route_id,
                'area' => $customer->route?->area?->name,
                'landmark' => $customer->location_note,
                'lat' => $customer->latitude, 'lng' => $customer->longitude,
                'status' => $arrears > 0 ? 'overdue' : ($dueToday > 0 ? 'due_today' : 'upcoming'),
                'hasDueToday' => $dueToday > 0,
                'dueNow' => round($arrears + $dueToday, 2), 'arrears' => round($arrears, 2),
                'visitedToday' => $visited, 'collectedToday' => $collectedToday->has($customer->id),
                'locationMismatch' => $visitsToday->get($customer->id) === 'location_mismatch',
            ];
        })->values();

        return $this->successResponse($rows);
    }

    public function show(Request $request, int $id)
    {
        $user = $request->user();
        $customer = $this->authorizedCustomer($id, $user)->load('route.area');

        $visit = RecoveryVisit::where('user_id', $user->id)
            ->where('customer_id', $customer->id)
            ->whereDate('created_at', today())
            ->latest('id')
            ->first();

        return $this->successResponse([
            'id' => $customer->id,
            'code' => $customer->Code,
            'name' => $customer->name,
            'nic' => $this->maskNic($customer->NIC),
            'phone' => $customer->phone,
            'address' => $customer->address,
            'location_note' => $customer->location_note,
            'latitude' => $customer->latitude,
            'longitude' => $customer->longitude,
            'route_id' => $customer->route_id,
            'route_name' => $customer->route?->name,
            'area_name' => $customer->route?->area?->name,
            'todays_visit' => $visit ? [
                'id' => $visit->id,
                'reference' => $visit->reference_number,
                'status' => $visit->visit_status,
                'latitude' => $visit->actual_latitude,
                'longitude' => $visit->actual_longitude,
                'accuracy' => $visit->gps_accuracy,
                'threshold_m' => (int) config('recovery.arrival_distance_threshold_m'),
                'arrived_at' => $visit->arrived_at?->toIso8601String(),
                'distance_from_customer' => $visit->distance_from_customer !== null ? round((float) $visit->distance_from_customer, 1) : null,
            ] : null,
        ]);
    }

    /**
     * Lets the salesman fix up a customer's own details while in the field —
     * name, phone, address, and location/landmark only. NIC and everything
     * else stay office-only, same restriction the admin web app already has.
     */
    public function update(Request $request, int $id)
    {
        $user = $request->user();
        $customer = $this->authorizedCustomer($id, $user);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'phone' => [
                'nullable', 'string', 'max:25',
                function (string $attribute, mixed $value, callable $fail): void {
                    if ($value === null || $value === '') {
                        return;
                    }
                    $normalised = NotifyLkClient::normalisePhone((string) $value);
                    if (! $normalised || $normalised[2] !== '7') {
                        $fail('Enter a valid Sri Lankan mobile number, e.g. 0771234567 or +94771234567.');
                    }
                },
            ],
            'address' => ['nullable', 'string'],
            'latitude' => ['nullable', 'required_with:longitude', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'required_with:latitude', 'numeric', 'between:-180,180'],
            'location_note' => ['nullable', 'string', 'max:500'],
        ]);

        if (array_key_exists('latitude', $validated) xor array_key_exists('longitude', $validated)) {
            abort(422, 'Send both latitude and longitude, or neither.');
        }

        $before = $customer->only(['name', 'phone', 'address']);
        $customer->update($validated);

        $snapshots = app(CustomerSnapshotService::class);
        $snapshots->logCustomerChange($customer, $before, $user->username);
        $snapshots->sync($customer, uid: $user->username);

        return $this->successResponse([
            'id' => $customer->id,
            'code' => $customer->Code,
            'name' => $customer->name,
            'phone' => $customer->phone,
            'address' => $customer->address,
            'location_note' => $customer->location_note,
            'latitude' => $customer->latitude,
            'longitude' => $customer->longitude,
        ], 'Customer updated.');
    }

    public function agreements(Request $request, int $id)
    {
        $user = $request->user();
        $customer = $this->authorizedCustomer($id, $user);
        $today = today();

        $agreements = THirePurchaseSum::query()
            ->where('customer_code', $customer->Code)
            ->where('BC', $user->BC)
            ->where('status', 'active')
            ->where(function ($q) use ($user) {
                $q->whereNull('collector_id')->orWhere('collector_id', $user->collector_id);
            })
            ->with([
                'schema:id,SchemaType,PanaltyCharage,GracePeriodDays',
                'details:id,invoice_no,item_description',
                'instalments' => fn ($q) => $q->orderBy('instalment_no'),
            ])
            ->orderByDesc('invoice_date')
            ->get();

        // Agreements with money payable now (arrears/due today) lead the list,
        // so the salesman sees what needs collecting before anything else.
        $rows = $agreements->map(fn (THirePurchaseSum $agreement) => $this->summariseAgreement($agreement, $today))
            ->sort(function (array $a, array $b) {
                $aDue = $a['payable_now'] > 0;
                $bDue = $b['payable_now'] > 0;
                if ($aDue !== $bDue) {
                    return $aDue ? -1 : 1;
                }

                return ($a['next_due_date'] ?? '9999') <=> ($b['next_due_date'] ?? '9999');
            })
            ->values();

        return $this->successResponse($rows);
    }

    private function summariseAgreement(THirePurchaseSum $agreement, $today): array
    {
        $schedule = $agreement->instalments;
        $open = $schedule->whereIn('status', self::UNPAID_STATUSES);
        $overdue = $open->filter(fn (TInstalment $row) => $row->instalment_date->lt($today));
        $dueToday = $open->filter(fn (TInstalment $row) => $row->instalment_date->isSameDay($today));
        $next = $open->sortBy(fn (TInstalment $row) => $row->instalment_date->format('Y-m-d').sprintf('%05d', $row->instalment_no))->first();

        $penalty = round($overdue->sum(fn (TInstalment $row) => $this->hpService->calculatePenalty(
            (float) $row->balance_amount,
            $row->instalment_date->format('Y-m-d'),
            (float) $agreement->schema->PanaltyCharage,
            (int) $agreement->schema->GracePeriodDays,
            $today->toDateString()
        )['penalty_amount']), 2);

        $arrears = round((float) $overdue->sum('balance_amount'), 2);

        $pending = RecoveryPaymentSubmission::where('hp_agreement_id', $agreement->id)
            ->where('status', 'pending')
            ->latest('submitted_at')
            ->first();

        return [
            'id' => $agreement->id,
            'agreement_no' => $agreement->agreement_no,
            'item' => $agreement->details->pluck('item_description')->filter()->implode(', '),
            'agreement_date' => $agreement->invoice_date?->format('Y-m-d'),
            'outstanding_amount' => round((float) $agreement->outstanding_amount, 2),
            'arrears_amount' => $arrears,
            'due_today_amount' => round((float) $dueToday->sum('balance_amount'), 2),
            'estimated_penalty' => $penalty,
            'payable_now' => round($arrears + round((float) $dueToday->sum('balance_amount'), 2) + $penalty, 2),
            'contract_amount' => round((float) $agreement->contract_amount, 2),
            'instalment_amount' => round((float) $agreement->instalment_amount, 2),
            'instalment' => round((float) $agreement->instalment, 2),
            'no_of_instalment' => $agreement->no_of_instalment,
            'paid_count' => $schedule->where('status', 'paid')->count(),
            'next_instalment_id' => $next?->id,
            'next_due_date' => $next?->instalment_date->format('Y-m-d'),
            'next_due_amount' => $next ? round((float) $next->balance_amount, 2) : 0.0,
            'pending_submission' => $pending ? [
                'reference' => $pending->reference_number,
                'amount' => round((float) $pending->amount, 2),
                'submitted_at' => $pending->submitted_at?->toIso8601String(),
            ] : null,
        ];
    }

    private function summarise(Customer $customer, $today, bool $visitedToday): array
    {
        $agreement = $customer->hpAgreements->first();
        $unpaid = $customer->hpAgreements->flatMap(fn ($hp) => $hp->instalments);
        $overdue = $unpaid->filter(fn ($row) => $row->instalment_date->lt($today));
        $dueToday = $unpaid->filter(fn ($row) => $row->instalment_date->isSameDay($today) && $row->balance_amount > 0);
        $next = $unpaid->sortBy(fn ($row) => $row->instalment_date->format('Y-m-d').sprintf('%05d', $row->instalment_no))->first();

        return [
            'id' => $customer->id,
            'code' => $customer->Code,
            'name' => $customer->name,
            'phone' => $customer->phone,
            'address' => $customer->address,
            'has_active_agreement' => (bool) $agreement,
            'agreement_id' => $agreement?->id,
            'agreement_no' => $agreement?->agreement_no,
            'agreement_count' => $customer->hpAgreements->count(),
            'outstanding_amount' => round((float) $unpaid->sum('balance_amount'), 2),
            'arrears_amount' => round((float) $overdue->sum('balance_amount'), 2),
            'dueToday' => round((float) $dueToday->sum('balance_amount'), 2),
            'next_due_date' => $next?->instalment_date->format('Y-m-d'),
            'next_due_amount' => $next ? round((float) $next->balance_amount, 2) : 0.0,
            'visited_today' => $visitedToday,
        ];
    }

    private function maskNic(?string $nic): ?string
    {
        if (! $nic || strlen($nic) < 4) {
            return $nic;
        }

        return str_repeat('*', strlen($nic) - 4).substr($nic, -4);
    }
}
