<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Http\Controllers\Api\V1\Recovery\Concerns\ResolvesCollectorAssignments;
use App\Models\Customer;
use App\Models\RecoveryPaymentSubmission;
use App\Models\RecoveryVisit;
use App\Models\THirePurchaseSum;
use App\Services\Recovery\RecoveryPaymentService;
use Illuminate\Support\Carbon;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class RecoveryPaymentController extends BaseController
{
    use ResolvesCollectorAssignments;

    public function __construct(private readonly RecoveryPaymentService $payments)
    {
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'customer_id' => ['required', 'integer'],
            'hp_agreement_id' => ['required', 'integer', 'exists:t_hire_purchase_sums,id'],
            'visit_id' => ['required', 'integer', 'exists:recovery_visits,id'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'payment_method' => ['required', Rule::in(['CASH'])],
            'idempotency_key' => ['required', 'string', 'max:80'],
            'client_time' => ['nullable', 'date'],
        ]);

        $user = $request->user();

        // An agreement exception-assigned to this collector authorizes the
        // payment on its own — the customer can legitimately sit outside the
        // collector's normal route, so it skips the route-based check below.
        $agreement = $this->authorizedAgreement($validated['hp_agreement_id'], $user);
        $customer = $agreement->collector_id !== null
            ? Customer::where('BC', $user->BC)->findOrFail($validated['customer_id'])
            : $this->authorizedCustomer($validated['customer_id'], $user);

        if ($agreement->customer_code !== $customer->Code) {
            abort(404);
        }

        $visit = RecoveryVisit::query()
            ->whereKey($validated['visit_id'])
            ->where('user_id', $user->id)
            ->where('customer_id', $customer->id)
            ->whereDate('created_at', today())
            ->first();
        if (! $visit) {
            throw ValidationException::withMessages([
                'visit_id' => 'A visit must be recorded today before collecting a payment.',
            ]);
        }

        // Replaying the same client request (e.g. after a timeout) returns the
        // original submission instead of creating a duplicate pending collection.
        $existing = RecoveryPaymentSubmission::where('idempotency_key', $validated['idempotency_key'])->first();
        if ($existing) {
            return $this->successResponse($this->present($existing), 'Collection already submitted.', 200);
        }

        try {
            $submission = $this->payments->submit($agreement, $visit, $validated, $user, $this->resolveAssignmentId($customer, $user));
        } catch (QueryException $e) {
            if (str_contains($e->getMessage(), 'idempotency_key')) {
                return $this->successResponse(
                    $this->present(RecoveryPaymentSubmission::where('idempotency_key', $validated['idempotency_key'])->firstOrFail()),
                    'Collection already submitted.'
                );
            }
            throw $e;
        }

        return $this->successResponse(
            $this->present($submission),
            $submission->status === 'approved' ? 'Collection recorded and posted.' : 'Collection submitted and awaiting admin approval.',
            201
        );
    }

    private const STATUSES = ['pending', 'approved', 'rejected', 'reversed'];

    public function index(Request $request)
    {
        $validated = $request->validate([
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'period' => ['nullable', Rule::in(['all', 'today', 'yesterday', 'week', 'month', 'custom'])],
            'from' => ['exclude_unless:period,custom', 'required', 'date_format:Y-m-d'],
            'to' => ['exclude_unless:period,custom', 'required', 'date_format:Y-m-d', 'after_or_equal:from'],
        ]);

        $user = $request->user();
        $status = $validated['status'] ?? null;
        // Keep the monthly default for older clients that send only a status.
        $period = $validated['period'] ?? ($status ? 'month' : 'today');
        $range = $period === 'custom'
            ? [Carbon::parse($validated['from'])->startOfDay(), Carbon::parse($validated['to'])->endOfDay()]
            : ($period === 'all' ? null : $this->periodRange($period));
        $periodLabel = match ($period) {
            'today' => 'today', 'yesterday' => 'yesterday', 'week' => 'this week', 'month' => 'this month',
            'custom' => $range[0]->toDateString().' – '.$range[1]->toDateString(),
            'all' => 'all dates',
        };

        $base = RecoveryPaymentSubmission::query()
            ->where('user_id', $user->id)
            ->when($range, fn ($query) => $query->whereBetween('submitted_at', $range));

        // Status filters narrow the list. Totals cover all submissions in the period.
        $totals = [];
        foreach (self::STATUSES as $key) {
            $totals[$key] = ['amount' => 0.0, 'count' => 0];
        }
        $totals['submitted'] = ['amount' => 0.0, 'count' => 0];
        foreach ((clone $base)->selectRaw('status, COUNT(*) as c, SUM(amount) as a')->groupBy('status')->get() as $row) {
            if (isset($totals[$row->status])) {
                $totals[$row->status] = ['amount' => round((float) $row->a, 2), 'count' => (int) $row->c];
            }
            $totals['submitted']['count'] += (int) $row->c;
            $totals['submitted']['amount'] = round($totals['submitted']['amount'] + (float) $row->a, 2);
        }

        $items = (clone $base)
            ->when($status, fn ($q) => $q->where('status', $status))
            ->with('customer:id,Code,name', 'hpAgreement:id,agreement_no', 'visit:id,reference_number')
            ->orderByDesc('submitted_at')
            ->limit(200)
            ->get()
            ->map(fn (RecoveryPaymentSubmission $row) => $this->present($row));

        return $this->successResponse([
            'period_label' => $periodLabel,
            'totals' => [
                'submitted' => $totals['submitted'],
                'approved' => $totals['approved'],
                'pending' => $totals['pending'],
                'rejected' => $totals['rejected'],
                'reversed' => $totals['reversed'],
            ],
            'items' => $items,
        ]);
    }

    public function show(Request $request, int $id)
    {
        $submission = RecoveryPaymentSubmission::with('customer:id,Code,name', 'hpAgreement:id,agreement_no', 'visit:id,reference_number')
            ->where('user_id', $request->user()->id)
            ->findOrFail($id);

        return $this->successResponse($this->present($submission));
    }

    public function showByReference(Request $request, string $reference)
    {
        $submission = RecoveryPaymentSubmission::where('user_id', $request->user()->id)
            ->where('reference_number', $reference)->firstOrFail(['id']);

        return $this->successResponse(['id' => $submission->id]);
    }

    /** Monday-start week, in the app's configured Asia/Colombo timezone. */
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

    private function present(RecoveryPaymentSubmission $row): array
    {
        return [
            'id' => $row->id,
            'reference' => $row->reference_number,
            'customerId' => $row->customer_id,
            'customerName' => $row->customer?->name,
            'agreementId' => $row->hp_agreement_id,
            'agreementNo' => $row->hpAgreement?->agreement_no,
            'amount' => round((float) $row->amount, 2),
            // The app only ever records a cash collection at the moment it's
            // submitted — there's no separate "collected" vs "submitted"
            // timestamp in this system, so both read from the same value.
            'collectedAt' => $row->submitted_at,
            'submittedAt' => $row->submitted_at,
            'status' => $row->status,
            'decidedAt' => $row->approved_at ?? $row->rejected_at ?? $row->reversed_at,
            'rejectionReason' => $row->rejection_reason,
            'reversalReason' => $row->reversal_reason,
            'hpPaymentReference' => $row->hp_payment_reference,
            'visitReference' => $row->visit?->reference_number,
        ];
    }
}
