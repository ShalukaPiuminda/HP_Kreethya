<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Http\Controllers\Api\V1\Recovery\Concerns\ResolvesCollectorAssignments;
use App\Models\Customer;
use App\Models\RecoveryVisit;
use App\Models\THirePurchaseSum;
use App\Services\Recovery\RecoveryVisitService;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Validation\Rule;

class RecoveryVisitController extends BaseController
{
    use ResolvesCollectorAssignments;

    public function __construct(private readonly RecoveryVisitService $visits)
    {
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'customer_id' => ['required', 'integer'],
            'hp_agreement_id' => ['nullable', 'integer', 'exists:t_hire_purchase_sums,id'],
            'latitude' => ['required', 'numeric', 'between:-90,90'],
            'longitude' => ['required', 'numeric', 'between:-180,180'],
            'accuracy' => ['nullable', 'numeric', 'min:0'],
            'idempotency_key' => ['required', 'string', 'max:80'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $user = $request->user();

        // A hp_agreement_id that's exception-assigned to this collector
        // authorizes the visit on its own — it can legitimately be outside
        // the collector's normal route, so it skips the route-based check below.
        $agreementId = $validated['hp_agreement_id'] ?? null;
        $agreement = $agreementId ? THirePurchaseSum::where('BC', $user->BC)->find($agreementId) : null;

        if ($agreement && $agreement->collector_id !== null) {
            $this->authorizedAgreement($agreementId, $user);
            $customer = Customer::where('BC', $user->BC)->findOrFail($validated['customer_id']);
        } else {
            if ($agreementId) {
                $this->authorizedAgreement($agreementId, $user);
            }
            $customer = $this->authorizedCustomer($validated['customer_id'], $user);
        }

        // Replaying the same attempt (e.g. after a timeout) returns the
        // original visit instead of creating a duplicate.
        $existing = RecoveryVisit::where('idempotency_key', $validated['idempotency_key'])->first();
        if ($existing) {
            return $this->successResponse($this->present($existing), 'Arrival already recorded.');
        }

        try {
            $visit = $this->visits->recordArrival($customer, $validated, $user, $this->resolveAssignmentId($customer, $user));
        } catch (QueryException $e) {
            if (str_contains($e->getMessage(), 'idempotency_key')) {
                return $this->successResponse(
                    $this->present(RecoveryVisit::where('idempotency_key', $validated['idempotency_key'])->firstOrFail()),
                    'Arrival already recorded.'
                );
            }
            throw $e;
        }

        return $this->successResponse($this->present($visit), 'Arrival recorded.', 201);
    }

    private const PERIODS = ['all', 'today', 'yesterday', 'week', 'month', 'custom'];

    /** Same period/from/to convention as RecoveryPaymentController::index(), so the mobile "Visited" tab reuses the same date chips as Collections. */
    public function index(Request $request)
    {
        $validated = $request->validate([
            'period' => ['nullable', Rule::in(self::PERIODS)],
            'from' => ['exclude_unless:period,custom', 'required', 'date_format:Y-m-d'],
            'to' => ['exclude_unless:period,custom', 'required', 'date_format:Y-m-d', 'after_or_equal:from'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
            // Kept for back-compat with any caller still sending a single date.
            'date' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $user = $request->user();
        $period = $validated['period'] ?? ($validated['date'] ?? null ? 'custom' : 'today');
        $range = match (true) {
            isset($validated['date']) => [Carbon::parse($validated['date'])->startOfDay(), Carbon::parse($validated['date'])->endOfDay()],
            $period === 'custom' => [Carbon::parse($validated['from'])->startOfDay(), Carbon::parse($validated['to'])->endOfDay()],
            $period === 'all' => null,
            default => $this->periodRange($period),
        };

        $visits = RecoveryVisit::query()
            ->where('user_id', $user->id)
            ->with('customer:id,Code,name')
            ->when($range, fn ($q) => $q->whereBetween('created_at', $range))
            ->orderByDesc('created_at')
            ->paginate((int) ($validated['per_page'] ?? 50));

        $visits->getCollection()->transform(fn (RecoveryVisit $visit) => $this->present($visit));

        return $this->paginatedResponse($visits, 'Visits retrieved.');
    }

    /** Monday-start week, in the app's configured Asia/Colombo timezone — same as RecoveryPaymentController::periodRange(). */
    private function periodRange(string $period): array
    {
        $today = today();

        return match ($period) {
            'today' => [$today->copy()->startOfDay(), $today->copy()->endOfDay()],
            'yesterday' => [$today->copy()->subDay()->startOfDay(), $today->copy()->subDay()->endOfDay()],
            'week' => [$today->copy()->startOfWeek(), $today->copy()->endOfWeek()],
            'month' => [$today->copy()->startOfMonth(), $today->copy()->endOfMonth()],
        };
    }

    public function show(Request $request, int $id)
    {
        $visit = RecoveryVisit::with('customer:id,Code,name')
            ->where('user_id', $request->user()->id)
            ->findOrFail($id);

        return $this->successResponse($this->present($visit));
    }

    private function present(RecoveryVisit $visit): array
    {
        return [
            'id' => $visit->id,
            'reference' => $visit->reference_number,
            'customer_id' => $visit->customer_id,
            'customer_name' => $visit->customer?->name,
            'customer_code' => $visit->customer?->Code,
            'hp_agreement_id' => $visit->hp_agreement_id,
            'status' => $visit->visit_status,
            'latitude' => $visit->actual_latitude,
            'longitude' => $visit->actual_longitude,
            'accuracy' => $visit->gps_accuracy,
            'distance_from_customer' => $visit->distance_from_customer,
            'registered_latitude' => $visit->customer_latitude,
            'registered_longitude' => $visit->customer_longitude,
            'threshold_m' => (int) config('recovery.arrival_distance_threshold_m'),
            'max_accuracy_m' => (int) config('recovery.max_gps_accuracy_m'),
            'arrived_at' => $visit->arrived_at?->toIso8601String(),
        ];
    }
}
