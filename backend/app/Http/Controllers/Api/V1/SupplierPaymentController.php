<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\TSupplierPayment;
use App\Services\PurchaseService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class SupplierPaymentController extends BaseController
{
    private const RELATIONS = ['supplier', 'allocations.purchase', 'bankAccount', 'cheques.sourceBranch', 'revisions'];

    public function __construct(private readonly PurchaseService $purchaseService)
    {
    }

    public function index(Request $request)
    {
        $payments = TSupplierPayment::query()
            ->where('BC', $request->user()->BC)
            ->with(self::RELATIONS)
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(function ($nested) use ($search) {
                    $nested->where('Payment_no', 'like', "%{$search}%")
                        ->orWhere('Supplier_Name', 'like', "%{$search}%");
                });
            })
            ->when($request->query('supplier_code'), fn ($query, string $supplierCode) => $query->where('Supplier_Code', $supplierCode))
            ->when($request->query('status'), fn ($query, string $status) => $query->where('status', $status))
            ->when($request->query('date_from'), fn ($query, string $date) => $query->whereDateIndexed('Payment_date', '>=', $date))
            ->when($request->query('date_to'), fn ($query, string $date) => $query->whereDateIndexed('Payment_date', '<=', $date))
            ->orderByDesc('Payment_date')
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        return $this->paginatedResponse($payments, 'Supplier payments retrieved successfully.');
    }

    public function outstanding(Request $request)
    {
        $validated = $request->validate([
            'supplier_code' => [
                'required',
                'string',
                Rule::exists('suppliers', 'Code')->where('BC', $request->user()->BC),
            ],
        ]);

        return $this->successResponse(
            $this->purchaseService->supplierOutstanding(
                $validated['supplier_code'],
                $request->user()->BC
            ),
            'Supplier outstanding invoices retrieved successfully.'
        );
    }

    public function statement(Request $request)
    {
        $validated = $request->validate([
            'supplier_code' => [
                'required',
                'string',
                Rule::exists('suppliers', 'Code')->where('BC', $request->user()->BC),
            ],
            'date_from' => ['nullable', 'date'],
            'date_to' => ['nullable', 'date', 'after_or_equal:date_from'],
            'include_cancelled' => ['nullable', 'boolean'],
        ]);

        return $this->successResponse(
            $this->purchaseService->supplierPaymentStatement(
                $validated['supplier_code'],
                $validated['date_from'] ?? null,
                $validated['date_to'] ?? null,
                (bool) ($validated['include_cancelled'] ?? true),
                $request->user()->BC
            ),
            'Supplier payment statement retrieved successfully.'
        );
    }

    public function store(Request $request)
    {
        $payment = $this->purchaseService->createPayment(
            $this->validatePayment($request),
            $request->user()
        );

        return $this->successResponse($payment, 'Supplier payment created successfully.', 201);
    }

    public function show(Request $request, int $supplierPayment)
    {
        $payment = TSupplierPayment::query()
            ->whereKey($supplierPayment)
            ->where('BC', $request->user()->BC)
            ->with(self::RELATIONS)
            ->firstOrFail();

        return $this->successResponse($payment);
    }

    public function correctionCheck(Request $request, int $supplierPayment)
    {
        return $this->successResponse(
            $this->purchaseService->paymentCorrectionCheck($supplierPayment, $request->user())
        );
    }

    public function update(Request $request, int $supplierPayment)
    {
        $data = $this->validatePayment($request, true);

        $payment = $this->purchaseService->updatePayment($supplierPayment, $data, $request->user());

        return $this->successResponse($payment, 'Supplier payment updated successfully.');
    }

    public function cancel(Request $request, int $supplierPayment)
    {
        $validated = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:2000'],
            'override_closed_day' => ['nullable', 'boolean'],
        ]);

        $payment = $this->purchaseService->cancelPayment(
            $supplierPayment,
            $validated['reason'],
            (bool) ($validated['override_closed_day'] ?? false),
            $request->user()
        );

        return $this->successResponse($payment, 'Supplier payment cancelled successfully.');
    }

    private function validatePayment(Request $request, bool $editing = false): array
    {
        $branchCode = $request->user()->BC;

        $rules = [
            'payment_date' => ['required', 'date'],
            'supplier_code' => [
                $editing ? 'nullable' : 'required',
                'string',
                Rule::exists('suppliers', 'Code')->where('BC', $branchCode),
            ],
            'payment_note' => ['nullable', 'string', 'max:2000'],
            'payment_amount' => ['required', 'numeric', 'min:0.01'],
            'cash_payment' => ['nullable', 'numeric', 'min:0'],
            'card_payment' => ['nullable', 'numeric', 'min:0'],
            'cheque_payment' => ['nullable', 'numeric', 'min:0'],
            'bank_transfer' => ['nullable', 'numeric', 'min:0'],
            'bank_detail_id' => ['nullable', 'integer'],
            'allocations' => ['required', 'array', 'min:1'],
            'allocations.*.purchase_invoice_no' => [
                'required',
                'string',
                'distinct',
                Rule::exists('t_purchases_sums', 'Invoice_no')->where('BC', $branchCode),
            ],
            'allocations.*.amount' => ['required', 'numeric', 'min:0.01'],
            // Several cheques, each with its own amount.
            'cheques' => ['nullable', 'array', 'max:50'],
            'cheques.*.bank_id' => ['required', 'integer'],
            'cheques.*.bank_branch_id' => ['required', 'integer'],
            'cheques.*.cheque_no' => ['required', 'string', 'max:50'],
            'cheques.*.account_no' => ['nullable', 'string', 'max:50'],
            'cheques.*.release_date' => ['required', 'date'],
            'cheques.*.amount' => ['required', 'numeric', 'min:0.01'],
            // Legacy single cheque (takes the whole cheque_payment).
            'cheque' => ['nullable', 'array'],
            'cheque.bank_id' => ['nullable', 'integer'],
            'cheque.bank_branch_id' => ['nullable', 'integer'],
            'cheque.cheque_no' => ['nullable', 'string', 'max:50'],
            'cheque.account_no' => ['nullable', 'string', 'max:50'],
            'cheque.release_date' => ['nullable', 'date'],
        ];

        if ($editing) {
            $rules['reason'] = ['required', 'string', 'min:3', 'max:2000'];
            $rules['override_closed_day'] = ['nullable', 'boolean'];
        }

        return $request->validate($rules);
    }
}
