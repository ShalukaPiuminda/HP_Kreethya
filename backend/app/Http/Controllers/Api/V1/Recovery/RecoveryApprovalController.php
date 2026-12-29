<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\RecoveryPaymentSubmission;
use App\Models\User;
use App\Services\Recovery\RecoveryPaymentService;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Validation\Rule;

/**
 * Admin-side review queue. Approval is the only path into HPService::payInstallment()
 * (via RecoveryPaymentService) — this controller never posts to the HP ledger itself.
 */
class RecoveryApprovalController extends BaseController
{
    private const STATUSES = ['pending', 'approved', 'rejected', 'reversed'];
    private const RECEIVED_VALUES = ['1', '0'];

    public function __construct(private readonly RecoveryPaymentService $payments)
    {
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'received' => ['nullable', Rule::in(self::RECEIVED_VALUES)],
            'collector_id' => ['nullable', 'integer'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $base = RecoveryPaymentSubmission::query()
            ->where('BC', $request->user()->BC)
            ->when($validated['collector_id'] ?? null, fn ($q, $collectorId) => $q->whereIn(
                'user_id',
                User::where('collector_id', $collectorId)->where('BC', $request->user()->BC)->pluck('id')
            ))
            ->when($validated['from'] ?? null, fn ($q, $from) => $q->where('submitted_at', '>=', Carbon::parse($from)->startOfDay()))
            ->when($validated['to'] ?? null, fn ($q, $to) => $q->where('submitted_at', '<=', Carbon::parse($to)->endOfDay()));

        // Totals cover every status for the current collector/date filter, regardless
        // of which status/received the table rows below are narrowed to.
        $totals = [];
        foreach (self::STATUSES as $key) {
            $totals[$key] = ['amount' => 0.0, 'count' => 0];
        }
        foreach ((clone $base)->selectRaw('status, COUNT(*) as c, SUM(amount) as a')->groupBy('status')->get() as $row) {
            if (isset($totals[$row->status])) {
                $totals[$row->status] = ['amount' => round((float) $row->a, 2), 'count' => (int) $row->c];
            }
        }

        // Cash reconciliation only makes sense for posted (approved) collections —
        // a reversed one is no longer cash the office is owed.
        $approvedBase = (clone $base)->where('status', 'approved');
        $totals['received'] = $this->sumAndCount((clone $approvedBase)->whereNotNull('cash_received_at'));
        $totals['unreceived'] = $this->sumAndCount((clone $approvedBase)->whereNull('cash_received_at'));

        $submissions = (clone $base)
            ->when($validated['status'] ?? null, fn ($q, $status) => $q->where('status', $status))
            // A reversed collection is no longer cash the office is owed, so it never
            // belongs in "Un-received" — same approved-only scope as the totals above.
            ->when(($validated['received'] ?? null) === '1', fn ($q) => $q->where('status', 'approved')->whereNotNull('cash_received_at'))
            ->when(($validated['received'] ?? null) === '0', fn ($q) => $q->where('status', 'approved')->whereNull('cash_received_at'))
            ->with(['customer:id,Code,name,latitude,longitude,location_note', 'hpAgreement:id,agreement_no', 'user:id,username', 'visit'])
            ->orderByDesc('submitted_at')
            ->paginate((int) ($validated['per_page'] ?? 50));

        return $this->paginatedResponse($submissions, 'Submissions retrieved.', ['totals' => $totals]);
    }

    private function sumAndCount($query): array
    {
        return ['amount' => round((float) (clone $query)->sum('amount'), 2), 'count' => (clone $query)->count()];
    }

    public function show(Request $request, int $id)
    {
        $submission = RecoveryPaymentSubmission::where('BC', $request->user()->BC)
            ->with(['customer', 'hpAgreement:id,agreement_no,invoice_no', 'instalment', 'user:id,username', 'visit'])
            ->findOrFail($id);

        return $this->successResponse($submission);
    }

    public function approve(Request $request, int $id)
    {
        $submission = RecoveryPaymentSubmission::where('BC', $request->user()->BC)->findOrFail($id);
        $approved = $this->payments->approve($submission, $request->user());

        return $this->successResponse($approved, 'Payment approved and posted to the HP system.');
    }

    public function reject(Request $request, int $id)
    {
        $validated = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
        ]);

        $submission = RecoveryPaymentSubmission::where('BC', $request->user()->BC)->findOrFail($id);
        $rejected = $this->payments->reject($submission, $validated['reason'], $request->user());

        return $this->successResponse($rejected, 'Payment submission rejected.');
    }

    public function reverse(Request $request, int $id)
    {
        $validated = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
        ]);

        $submission = RecoveryPaymentSubmission::where('BC', $request->user()->BC)->findOrFail($id);
        $reversed = $this->payments->reverse($submission, $validated['reason'], $request->user());

        return $this->successResponse($reversed, 'Collection reversed.');
    }

    public function markReceived(Request $request, int $id)
    {
        $submission = RecoveryPaymentSubmission::where('BC', $request->user()->BC)->findOrFail($id);
        $updated = $this->payments->markCashReceived($submission, true, $request->user());

        return $this->successResponse($updated, 'Marked as cash received.');
    }

    public function markUnreceived(Request $request, int $id)
    {
        $submission = RecoveryPaymentSubmission::where('BC', $request->user()->BC)->findOrFail($id);
        $updated = $this->payments->markCashReceived($submission, false, $request->user());

        return $this->successResponse($updated, 'Marked as not yet received.');
    }
}
