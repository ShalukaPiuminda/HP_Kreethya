<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BranchDel;
use App\Models\Company;
use App\Models\TPurchaseReturnSum;
use App\Services\PurchaseService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class PurchaseReturnController extends BaseController
{
    public function __construct(private readonly PurchaseService $purchaseService)
    {
    }

    public function index(Request $request)
    {
        $returns = TPurchaseReturnSum::query()
            ->where('BC', $request->user()->BC)
            ->with(['supplier', 'store', 'details.item'])
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(function ($nested) use ($search) {
                    $nested->where('return_no', 'like', "%{$search}%")
                        ->orWhere('grn_no', 'like', "%{$search}%")
                        ->orWhereHas('supplier', function ($supplierQuery) use ($search) {
                            $supplierQuery->where('name', 'like', "%{$search}%");
                        });
                });
            })
            ->orderByDesc('return_date')
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        return $this->paginatedResponse($returns, 'Purchase returns retrieved successfully.');
    }

    public function store(Request $request)
    {
        $return = $this->purchaseService->createReturn(
            $this->validateReturn($request),
            $request->user()
        );

        return $this->successResponse($return, 'Purchase return posted successfully.', 201);
    }

    public function show(Request $request, int $purchaseReturn)
    {
        $return = TPurchaseReturnSum::query()
            ->whereKey($purchaseReturn)
            ->where('BC', $request->user()->BC)
            ->with(['purchase', 'supplier', 'store', 'details.item'])
            ->firstOrFail();

        return $this->successResponse($return);
    }

    public function printData(Request $request, int $purchaseReturn)
    {
        $return = TPurchaseReturnSum::query()
            ->whereKey($purchaseReturn)
            ->where('BC', $request->user()->BC)
            ->with(['purchase', 'supplier', 'store', 'details.item'])
            ->firstOrFail();

        return $this->successResponse([
            'purchase_return' => $return,
            'company' => Company::query()->orderBy('id')->first(),
            'branch' => BranchDel::query()->where('bccode', $return->BC)->first(),
        ]);
    }

    private function validateReturn(Request $request): array
    {
        return $request->validate([
            'return_date' => ['required', 'date'],
            'grn_no' => [
                'required',
                'string',
                Rule::exists('t_purchases_sums', 'Invoice_no')->where('BC', $request->user()->BC),
            ],
            'reason' => ['nullable', 'string', 'max:500'],
            'refund_method' => ['nullable', Rule::in(['cash', 'bank_transfer'])],
            'items' => ['required', 'array', 'min:1'],
            'items.*.purchase_detail_id' => ['required', 'integer', 'distinct', 'exists:t_purchases_details,id'],
            'items.*.qty' => ['required', 'integer', 'min:1'],
            'items.*.serial_numbers' => ['nullable', 'array'],
            'items.*.serial_numbers.*' => ['required', 'string', 'max:100', 'distinct'],
        ]);
    }
}
