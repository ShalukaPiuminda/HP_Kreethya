<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\BankDetail;
use App\Models\Collector;
use App\Models\CollectorDayEndRemittance;
use App\Models\User;
use App\Services\Recovery\CollectorDayEndService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Collector-facing day-end declaration plus the admin-side list that
 * replaces the old per-collection "Received/Un-received" checkbox
 * (RecoveryApprovalController::markReceived/markUnreceived).
 */
class RecoveryDayEndController extends BaseController
{
    private const METHODS = ['cash_in', 'bank_transfer'];
    private const RECEIVED_VALUES = ['1', '0'];

    public function __construct(private readonly CollectorDayEndService $dayEnd)
    {
    }

    /** The authenticated collector's own user row — every day-end action is scoped to this. */
    private function collectorFor(Request $request): Collector
    {
        $user = $request->user();
        if (! $user->collector_id) {
            abort(403, 'This account is not a field collector.');
        }

        return Collector::where('BC', $user->BC)->findOrFail($user->collector_id);
    }

    public function today(Request $request)
    {
        $user = $request->user();
        $collector = $this->collectorFor($request);

        $remittance = CollectorDayEndRemittance::where('BC', $collector->BC)
            ->where('collector_id', $collector->id)
            ->where('remittance_date', today()->toDateString())
            ->with('bank:id,bank_name')
            ->first();

        if ($remittance) {
            return $this->successResponse(['already_ended' => true, 'remittance' => $remittance]);
        }

        $unsettled = $this->dayEnd->todaysUnsettledTotal($collector, $user->BC);

        return $this->successResponse([
            'already_ended' => false,
            'unsettled_total' => $unsettled['total'],
            'unsettled_count' => $unsettled['count'],
        ]);
    }

    /** Lightweight bank list for the mobile bank-transfer dropdown — a collector role has no `banks` module permission. */
    public function banks(Request $request)
    {
        $banks = BankDetail::where('BC', $request->user()->BC)
            ->orderBy('bank_name')
            ->get(['id', 'bank_name']);

        return $this->successResponse($banks);
    }

    public function submit(Request $request)
    {
        $validated = $request->validate([
            'method' => ['required', Rule::in(self::METHODS)],
            'bank_id' => ['required_if:method,bank_transfer', 'nullable', 'integer'],
        ]);

        $collector = $this->collectorFor($request);
        $remittance = $this->dayEnd->submit($collector, $request->user(), $validated['method'], $validated['bank_id'] ?? null);

        return $this->successResponse($remittance, 'Day ended.');
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['nullable', 'integer'],
            'method' => ['nullable', Rule::in(self::METHODS)],
            'received' => ['nullable', Rule::in(self::RECEIVED_VALUES)],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $base = CollectorDayEndRemittance::where('BC', $request->user()->BC)
            ->when($validated['collector_id'] ?? null, fn ($q, $id) => $q->where('collector_id', $id))
            ->when($validated['method'] ?? null, fn ($q, $method) => $q->where('method', $method))
            ->when($validated['from'] ?? null, fn ($q, $from) => $q->where('remittance_date', '>=', $from))
            ->when($validated['to'] ?? null, fn ($q, $to) => $q->where('remittance_date', '<=', $to));

        $totals = [
            'received' => $this->sumAndCount((clone $base)->whereNotNull('received_at')),
            'unreceived' => $this->sumAndCount((clone $base)->whereNull('received_at')),
        ];

        $remittances = (clone $base)
            ->when(($validated['received'] ?? null) === '1', fn ($q) => $q->whereNotNull('received_at'))
            ->when(($validated['received'] ?? null) === '0', fn ($q) => $q->whereNull('received_at'))
            ->with(['collector:id,name', 'bank:id,bank_name', 'receivedBy:id,username'])
            ->orderByDesc('remittance_date')
            ->paginate((int) ($validated['per_page'] ?? 50));

        return $this->paginatedResponse($remittances, 'Day-end remittances retrieved.', ['totals' => $totals]);
    }

    private function sumAndCount($query): array
    {
        return ['amount' => round((float) (clone $query)->sum('total_amount'), 2), 'count' => (clone $query)->count()];
    }

    public function show(Request $request, int $id)
    {
        $remittance = CollectorDayEndRemittance::where('BC', $request->user()->BC)
            ->with(['collector:id,name', 'bank:id,bank_name', 'receivedBy:id,username', 'submissions.customer:id,Code,name', 'submissions.hpAgreement:id,agreement_no'])
            ->findOrFail($id);

        return $this->successResponse($remittance);
    }

    public function markReceived(Request $request, int $id)
    {
        $remittance = CollectorDayEndRemittance::where('BC', $request->user()->BC)->findOrFail($id);
        $updated = $this->dayEnd->markReceived($remittance, true, $request->user());

        return $this->successResponse($updated, 'Marked as received.');
    }

    public function markUnreceived(Request $request, int $id)
    {
        $remittance = CollectorDayEndRemittance::where('BC', $request->user()->BC)->findOrFail($id);
        $updated = $this->dayEnd->markReceived($remittance, false, $request->user());

        return $this->successResponse($updated, 'Marked as not yet received.');
    }
}
