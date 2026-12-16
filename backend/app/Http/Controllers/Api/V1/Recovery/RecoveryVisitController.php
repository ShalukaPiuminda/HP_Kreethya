<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Http\Controllers\Api\V1\Recovery\Concerns\ResolvesCollectorAssignments;
use App\Models\RecoveryVisit;
use App\Services\Recovery\RecoveryVisitService;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;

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
        $customer = $this->authorizedCustomer($validated['customer_id'], $user);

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

    public function index(Request $request)
    {
        $validated = $request->validate([
            'date' => ['nullable', 'date'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $user = $request->user();
        $visits = RecoveryVisit::query()
            ->where('user_id', $user->id)
            ->with('customer:id,Code,name')
            ->when($validated['date'] ?? null, fn ($q, $date) => $q->whereDate('created_at', $date))
            ->orderByDesc('created_at')
            ->paginate((int) ($validated['per_page'] ?? 50));

        return $this->paginatedResponse($visits, 'Visits retrieved.');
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
