<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BranchDel;
use App\Models\BranchTransfer;
use App\Services\BranchTransferService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class BranchTransferController extends BaseController
{
    public function __construct(private BranchTransferService $transfers)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'direction' => ['nullable', Rule::in(['incoming', 'outgoing', 'all'])],
            'status' => ['nullable', Rule::in([BranchTransfer::IN_TRANSIT, BranchTransfer::RECEIVED, BranchTransfer::CANCELLED, BranchTransfer::REJECTED])],
        ]);

        return $this->successResponse(
            $this->transfers->list($request->user(), $validated['direction'] ?? 'all', $validated['status'] ?? null),
            'Branch transfers retrieved successfully.'
        );
    }

    /**
     * Branches stock can be sent to, and how many transfers are waiting to be received here.
     */
    public function options(Request $request): JsonResponse
    {
        $bc = $request->user()->BC;

        return $this->successResponse([
            'branches' => BranchDel::query()
                ->where('bccode', '!=', $bc)
                ->where(fn ($query) => $query->where('is_active', true)->orWhereNull('is_active'))
                ->orderBy('bccode')
                ->get(['bccode', 'name', 'phone']),
            'incoming_in_transit' => BranchTransfer::query()->where('to_bc', $bc)->where('status', BranchTransfer::IN_TRANSIT)->count(),
        ], 'Branch transfer options retrieved successfully.');
    }

    public function show(Request $request, int $id): JsonResponse
    {
        return $this->successResponse($this->transfers->present($this->visible($request, $id)), 'Branch transfer retrieved successfully.');
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'to_bc' => ['required', 'string', 'max:10'],
            'from_store_id' => ['required', 'integer'],
            'transfer_date' => ['nullable', 'date', 'before_or_equal:today'],
            'note' => ['nullable', 'string', 'max:1000'],
            'lines' => ['required', 'array', 'min:1', 'max:200'],
            'lines.*.item_code' => ['required', 'string', 'exists:items,item_code'],
            'lines.*.batch_no' => ['nullable', 'string', 'max:50'],
            'lines.*.qty' => ['required', 'integer', 'min:1'],
            'lines.*.serial_numbers' => ['nullable', 'array'],
            'lines.*.serial_numbers.*' => ['string', 'max:100', 'distinct'],
        ]);

        return $this->successResponse(
            $this->transfers->send($validated, $request->user()),
            'Stock sent. It stays in transit until the other branch receives it.',
            201
        );
    }

    public function receive(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'to_store_id' => ['required', 'integer'],
        ]);

        return $this->successResponse(
            $this->transfers->receive($this->visible($request, $id), (int) $validated['to_store_id'], $request->user()),
            'Stock received.'
        );
    }

    /** Sender takes the stock back while it is still in transit. */
    public function cancel(Request $request, int $id): JsonResponse
    {
        return $this->returnToSource($request, $id, 'from_bc', 'Transfer cancelled. The stock is back in the sending store.');
    }

    /** Receiver refuses the stock; it goes back to the sending store. */
    public function reject(Request $request, int $id): JsonResponse
    {
        return $this->returnToSource($request, $id, 'to_bc', 'Transfer rejected. The stock is back in the sending branch.');
    }

    private function returnToSource(Request $request, int $id, string $side, string $message): JsonResponse
    {
        $validated = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:500'],
        ]);
        $transfer = $this->visible($request, $id);

        if ($transfer->{$side} !== $request->user()->BC) {
            return $this->errorResponse(
                $side === 'from_bc' ? 'Only the sending branch can cancel this transfer.' : 'Only the receiving branch can reject this transfer.',
                422
            );
        }

        return $this->successResponse(
            $this->transfers->returnToSource($transfer, $request->user(), $validated['reason']),
            $message
        );
    }

    private function visible(Request $request, int $id): BranchTransfer
    {
        $bc = $request->user()->BC;

        return BranchTransfer::query()
            ->whereKey($id)
            ->where(fn ($query) => $query->where('from_bc', $bc)->orWhere('to_bc', $bc))
            ->firstOrFail();
    }
}
