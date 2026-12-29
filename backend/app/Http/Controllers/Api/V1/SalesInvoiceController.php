<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BranchDel;
use App\Models\Company;
use App\Models\TInvoiceSum;
use App\Services\SalesService;
use App\Services\Sms\SmsService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class SalesInvoiceController extends BaseController
{
    public function __construct(
        private readonly SalesService $salesService,
        private readonly SmsService $sms,
    ) {
    }

    public function index(Request $request)
    {
        $filtered = TInvoiceSum::query()
            // One branch by default; managers may list several (read-only).
            ->whereIn('BC', \App\Support\BranchScope::codes($request))
            ->where('is_opening', false)
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(function ($nested) use ($search) {
                    $nested->where('Invoice_no', 'like', "%{$search}%")
                        ->orWhere('reference_no', 'like', "%{$search}%")
                        ->orWhere('Customer_Name', 'like', "%{$search}%")
                        ->orWhere('Customer_NIC', 'like', "%{$search}%");
                });
            })
            ->when($request->boolean('returnable'), fn ($query) => $query->where(fn ($w) => $w->whereNull('status')->orWhere('status', '!=', 'returned')))
            ->when($request->query('customer_code'), fn ($query, string $customerCode) => $query->where('customer_code', $customerCode))
            ->when($request->query('payment_status'), fn ($query, string $status) => $query->where('payment_status', $status))
            ->when($request->query('date_from'), fn ($query, string $date) => $query->whereDateIndexed('Invoice_date', '>=', $date))
            ->when($request->query('date_to'), fn ($query, string $date) => $query->whereDateIndexed('Invoice_date', '<=', $date));

        $summary = (clone $filtered)
            ->selectRaw('COUNT(*) as invoices, COALESCE(SUM(Net_Amount), 0) as sales, COALESCE(SUM(paid_amount), 0) as received, COALESCE(SUM(Credite), 0) as credit')
            ->toBase()
            ->first();

        $invoices = $filtered
            ->with(['customer', 'store', 'salesman', 'bankAccount', 'details.item', 'details.returnDetails'])
            ->orderByDesc('Invoice_date')
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        return $this->paginatedResponse($invoices, 'Sales invoices retrieved successfully.', [
            'summary' => [
                'invoices' => (int) $summary->invoices,
                'sales' => round((float) $summary->sales, 2),
                'received' => round((float) $summary->received, 2),
                'credit' => round((float) $summary->credit, 2),
            ],
        ]);
    }

    public function store(Request $request)
    {
        $invoice = $this->salesService->createInvoice(
            $this->validateInvoice($request),
            $request->user()
        );
        // Sent after the invoice transaction commits; failures are only logged.
        $sms = $this->sms->notifySalesInvoice($invoice, $request->user());

        return $this->successResponse($invoice, 'Sales invoice posted successfully.'.SmsService::statusLabel($sms), 201);
    }

    public function show(Request $request, int $salesInvoice)
    {
        $invoice = TInvoiceSum::query()
            ->whereKey($salesInvoice)
            ->whereIn('BC', \App\Support\BranchScope::readable($request->user()))
            ->with([
                'customer',
                'store',
                'salesman',
                'bankAccount',
                'details.item',
                'warranties',
                'details.returnDetails',
                'paymentAllocations.payment',
                'advanceAllocations.advance',
            ])
            ->firstOrFail();
        $invoice->setAttribute('read_only_other_branch', $invoice->BC !== $request->user()->BC);

        return $this->successResponse($invoice);
    }

    /** Can this invoice be edited right now (and why not)? */
    public function editCheck(Request $request, int $salesInvoice)
    {
        return $this->successResponse(
            $this->salesService->invoiceEditCheck($salesInvoice, $request->user())
        );
    }

    /** Full edit: the posted invoice is reversed and re-posted under the same number. */
    public function update(Request $request, int $salesInvoice)
    {
        $validated = $this->validateInvoice($request) + $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:500'],
            'override_closed_day' => ['nullable', 'boolean'],
        ]);

        $invoice = $this->salesService->editInvoice($salesInvoice, $validated, $request->user());

        return $this->successResponse($invoice, "Sales invoice {$invoice->Invoice_no} updated.");
    }

    public function printData(Request $request, int $salesInvoice)
    {
        $invoice = TInvoiceSum::query()
            ->whereKey($salesInvoice)
            ->whereIn('BC', \App\Support\BranchScope::readable($request->user()))
            ->with([
                'customer',
                'store',
                'salesman',
                'bankAccount',
                'details.item',
                'warranties',
                'details.returnDetails',
                'paymentAllocations.payment',
                'advanceAllocations.advance',
            ])
            ->firstOrFail();

        return $this->successResponse([
            'invoice' => $invoice,
            'company' => Company::query()->orderBy('id')->first(),
            'branch' => BranchDel::query()
                ->where('bccode', $invoice->BC)
                ->first(),
        ]);
    }

    private function validateInvoice(Request $request): array
    {
        $branchCode = $request->user()->BC;

        return $request->validate([
            'invoice_date' => ['required', 'date'],
            'reference_no' => ['nullable', 'string', 'max:50'],
            'invoice_note' => ['nullable', 'string', 'max:500'],
            'customer_code' => [
                'required',
                'string',
                Rule::exists('customers', 'Code'),
            ],
            'store_id' => [
                'required',
                'integer',
                Rule::exists('stores', 'id')->where('BC', $branchCode),
            ],
            'salesman_id' => [
                'nullable',
                'integer',
                Rule::exists('m_salesmen', 'id')->where('BC', $branchCode),
            ],
            'discount' => ['nullable', 'numeric', 'min:0'],
            'discount_type' => ['nullable', Rule::in(['amount', 'percent'])],
            'advance_amount' => ['nullable', 'numeric', 'min:0'],
            'cash_payment' => ['nullable', 'numeric', 'min:0'],
            'card_payment' => ['nullable', 'numeric', 'min:0'],
            'cheque_payment' => ['nullable', 'numeric', 'min:0'],
            'bank_transfer' => ['nullable', 'numeric', 'min:0'],
            'bank_detail_id' => ['nullable', 'integer'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.item_code' => [
                'required',
                'string',
                Rule::exists('items', 'item_code'),
            ],
            'items.*.qty' => ['required', 'integer', 'min:1'],
            'items.*.unit_price' => ['nullable', 'numeric', 'min:0'],
            'items.*.price_type' => ['nullable', 'in:retail,wholesale'],
            'items.*.price_mode' => ['nullable', Rule::in(['batch', 'average', 'last'])],
            'items.*.discount' => ['nullable', 'numeric', 'min:0'],
            'items.*.discount_type' => ['nullable', Rule::in(['amount', 'percent'])],
            'items.*.batch_no' => ['nullable', 'string', 'max:50'],
            'items.*.seizure_detail_id' => ['nullable', 'integer'],
            'items.*.serial_numbers' => ['nullable', 'array'],
            'items.*.serial_numbers.*' => ['required', 'string', 'max:100', 'distinct'],
            'cheque' => ['nullable', 'array'],
            'cheque.bank_id' => ['nullable', 'integer'],
            'cheque.bank_branch_id' => ['nullable', 'integer'],
            'cheque.cheque_no' => ['nullable', 'string', 'max:50'],
            'cheque.account_no' => ['nullable', 'string', 'max:50'],
            'cheque.due_date' => ['nullable', 'date'],
        ]);
    }
}
