<?php

namespace App\Http\Controllers\Api\V1;

use App\Services\HpSeizureService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class HpSeizureController extends BaseController
{
    public function __construct(private readonly HpSeizureService $seizures)
    {
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'search' => ['nullable', 'string', 'max:100'],
        ]);

        return $this->successResponse($this->seizures->list($request->user(), $validated));
    }

    public function show(Request $request, string $seizureNo)
    {
        return $this->successResponse($this->seizures->show($seizureNo, $request->user()));
    }

    public function store(Request $request)
    {
        // Issuing a seizing order is restricted to the developer and Super Admin accounts.
        $user = $request->user();
        if (! $user->isDeveloper() && ! $user->isSuperAdmin()) {
            return response()->json([
                'success' => false,
                'message' => 'Only a Super Admin can issue a seizing order.',
            ], 403);
        }

        $branchCode = $user->BC;
        $validated = $request->validate([
            'agreement_id' => ['required', 'integer', Rule::exists('t_hire_purchase_sums', 'id')->where('BC', $branchCode)],
            'order_date' => ['required', 'date'],
            'reason' => ['nullable', 'string', 'max:1000'],
            'collector_id' => ['nullable', 'integer', Rule::exists('m_collectors', 'id')->where('BC', $branchCode)],
            'collector_name' => ['nullable', 'string', 'max:100'],
        ]);

        $seizure = $this->seizures->issueOrder((int) $validated['agreement_id'], $validated, $request->user());

        return $this->successResponse($seizure, "Seizing order {$seizure->seizure_no} issued.", 201);
    }

    public function collect(Request $request, string $seizureNo)
    {
        $branchCode = $request->user()->BC;
        $validated = $request->validate([
            'collected_date' => ['required', 'date'],
            'store_id' => ['required', 'integer', Rule::exists('stores', 'id')->where('BC', $branchCode)],
            'collection_note' => ['nullable', 'string', 'max:1000'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.id' => ['required', 'integer'],
            'items.*.purchase_value' => ['required', 'numeric', 'min:0'],
            'items.*.resale_price' => ['required', 'numeric', 'min:0'],
            'items.*.condition_note' => ['nullable', 'string', 'max:500'],
            // Only for serialized items whose agreement line has no serial numbers on record.
            'items.*.serial_numbers' => ['nullable', 'array'],
            'items.*.serial_numbers.*' => ['nullable', 'string', 'max:100'],
        ]);

        $seizure = $this->seizures->collect($seizureNo, $validated, $request->user());

        return $this->successResponse($seizure, "Goods collected under {$seizure->seizure_no} and received into stock.");
    }

    public function updatePrice(Request $request, string $seizureNo, int $detail)
    {
        $validated = $request->validate([
            'resale_price' => ['required', 'numeric', 'min:0'],
        ]);

        $seizure = $this->seizures->updateResalePrice($seizureNo, $detail, (float) $validated['resale_price'], $request->user());

        return $this->successResponse($seizure, "Resale price updated on {$seizure->seizure_no}.");
    }

    public function cancel(Request $request, string $seizureNo)
    {
        $validated = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:1000'],
        ]);

        return $this->successResponse(
            $this->seizures->cancelOrder($seizureNo, $validated, $request->user()),
            "Seizing order {$seizureNo} cancelled."
        );
    }

    public function printData(Request $request, string $seizureNo)
    {
        return $this->successResponse($this->seizures->printData($seizureNo, $request->user()));
    }

    public function markPrinted(Request $request, string $seizureNo)
    {
        return $this->successResponse($this->seizures->markPrinted($seizureNo, $request->user()), 'Print recorded.');
    }
}
