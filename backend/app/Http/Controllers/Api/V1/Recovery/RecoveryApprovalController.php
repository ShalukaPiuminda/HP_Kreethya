<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\RecoveryPaymentSubmission;
use App\Services\Recovery\RecoveryPaymentService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Admin-side review queue. Approval is the only path into HPService::payInstallment()
 * (via RecoveryPaymentService) — this controller never posts to the HP ledger itself.
 */
class RecoveryApprovalController extends BaseController
{
    public function __construct(private readonly RecoveryPaymentService $payments)
    {
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'status' => ['nullable', Rule::in(['pending', 'approved', 'rejected', 'reversed'])],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $submissions = RecoveryPaymentSubmission::query()
            ->where('BC', $request->user()->BC)
            ->when($validated['status'] ?? 'pending', fn ($q, $status) => $q->where('status', $status))
            ->with(['customer:id,Code,name,latitude,longitude,location_note', 'hpAgreement:id,agreement_no', 'user:id,username', 'visit'])
            ->orderBy('submitted_at')
            ->paginate((int) ($validated['per_page'] ?? 50));

        return $this->paginatedResponse($submissions, 'Submissions retrieved.');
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
}
