<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\HpSeizure;
use App\Models\Store;
use App\Models\TAdvancCusPayment;
use App\Models\TCusCheque;
use App\Models\TInvoiceSum;
use App\Models\TPurchasesSum;
use App\Services\OpeningBalanceService;
use App\Services\OpeningImportService;
use App\Support\DayEnd;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Go-live opening balances (Opening Balances menu). Each entry posts against
 * 3001 Opening Balance Equity without moving stock or cash.
 */
class OpeningBalanceController extends BaseController
{
    public function __construct(private readonly OpeningBalanceService $service) {}

    public function summary(Request $request)
    {
        return $this->successResponse($this->service->summary($request->user()));
    }

    public function customers(Request $request)
    {
        $rows = TInvoiceSum::query()
            ->where('BC', $request->user()->BC)
            ->where('is_opening', true)
            ->with('customer:id,Code,name,phone')
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(fn ($q) => $q
                    ->where('Invoice_no', 'like', "%{$search}%")
                    ->orWhere('opening_reference_no', 'like', "%{$search}%")
                    ->orWhere('customer_code', 'like', "%{$search}%")
                    ->orWhere('Customer_Name', 'like', "%{$search}%"));
            })
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        return $this->paginatedResponse($rows, 'Customer opening balances retrieved successfully.');
    }

    public function storeCustomer(Request $request)
    {
        $branch = $request->user()->BC;
        $validated = $request->validate([
            'customer_code' => ['required', 'string', Rule::exists('customers', 'Code')->where('BC', $branch)],
            'reference_no' => ['nullable', 'string', 'max:100'],
            'invoice_date' => ['required', 'date', 'before_or_equal:today'],
            'due_date' => ['nullable', 'date', 'after_or_equal:invoice_date'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        DayEnd::assertOpenOrOverride($validated['invoice_date'], $request->user(), false);

        return $this->successResponse(
            $this->service->createCustomerOpening($validated, $request->user()),
            'Customer opening balance recorded.',
            201
        );
    }

    public function destroyCustomer(Request $request, int $id)
    {
        $this->service->voidCustomerOpening($id, $request->user());

        return $this->successResponse(null, 'Customer opening balance voided.');
    }

    public function suppliers(Request $request)
    {
        $rows = TPurchasesSum::query()
            ->where('BC', $request->user()->BC)
            ->where('is_opening', true)
            ->with('supplier:id,Code,name,phone')
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(fn ($q) => $q
                    ->where('Invoice_no', 'like', "%{$search}%")
                    ->orWhere('opening_reference_no', 'like', "%{$search}%")
                    ->orWhere('supplier_code', 'like', "%{$search}%")
                    ->orWhere('Customer_Name', 'like', "%{$search}%"));
            })
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        return $this->paginatedResponse($rows, 'Supplier opening balances retrieved successfully.');
    }

    public function storeSupplier(Request $request)
    {
        $branch = $request->user()->BC;
        $validated = $request->validate([
            'supplier_code' => ['required', 'string', Rule::exists('suppliers', 'Code')->where('BC', $branch)],
            'reference_no' => ['nullable', 'string', 'max:100'],
            'invoice_date' => ['required', 'date', 'before_or_equal:today'],
            'due_date' => ['nullable', 'date', 'after_or_equal:invoice_date'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        DayEnd::assertOpenOrOverride($validated['invoice_date'], $request->user(), false);

        return $this->successResponse(
            $this->service->createSupplierOpening($validated, $request->user()),
            'Supplier opening balance recorded.',
            201
        );
    }

    public function destroySupplier(Request $request, int $id)
    {
        $this->service->voidSupplierOpening($id, $request->user());

        return $this->successResponse(null, 'Supplier opening balance voided.');
    }

    /** Column layout of each import type, for the Bulk Import page. */
    public function importTypes()
    {
        return $this->successResponse(collect(OpeningImportService::TYPES)->map(fn (array $type, string $key) => [
            'type' => $key,
            'label' => $type['label'],
            'columns' => $type['columns'],
        ])->values());
    }

    public function importTemplate(string $type)
    {
        abort_unless(array_key_exists($type, OpeningImportService::TYPES), 404);
        $csv = app(OpeningImportService::class)->template($type);

        return response($csv, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"opening-{$type}-template.csv\"",
        ]);
    }

    public function import(Request $request, string $type)
    {
        abort_unless(array_key_exists($type, OpeningImportService::TYPES), 404);
        $request->validate([
            'file' => ['required', 'file', 'max:10240', 'mimes:xlsx,csv,txt'],
        ]);
        // Master data imports also need the right to create those records.
        $module = ['customers' => 'customers', 'guarantors' => 'guarantors', 'suppliers' => 'suppliers', 'stock' => 'items'][$type] ?? null;
        if ($module && ! $request->user()->canAccessModule($module, 'can_create')) {
            return $this->errorResponse("You do not have permission to create {$module}.", 403);
        }

        $result = app(OpeningImportService::class)->import($type, $request->file('file'), $request->user());
        if ($result['errors'] !== []) {
            // Row details go in row_errors: the client reads `errors` as field => messages.
            return response()->json([
                'success' => false,
                'message' => count($result['errors']).' of '.$result['rows'].' row(s) have errors. Nothing was imported; fix them and upload the file again.',
                'row_errors' => $result['errors'],
            ], 422);
        }

        return $this->successResponse($result, "{$result['imported']} row(s) imported.", 201);
    }

    public function seized(Request $request)
    {
        $rows = HpSeizure::query()
            ->where('BC', $request->user()->BC)
            ->where('is_opening', true)
            ->with(['details', 'store:id,name'])
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(fn ($q) => $q
                    ->where('seizure_no', 'like', "%{$search}%")
                    ->orWhere('agreement_no', 'like', "%{$search}%")
                    ->orWhere('customer_name', 'like', "%{$search}%")
                    ->orWhere('customer_code', 'like', "%{$search}%"));
            })
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        // The entry form needs a store; the Stores module may not be granted to this role.
        return $this->paginatedResponse($rows, 'Opening seized goods retrieved successfully.', [
            'stores' => Store::query()->where('BC', $request->user()->BC)->orderBy('name')->get(['id', 'name']),
        ]);
    }

    public function storeSeized(Request $request)
    {
        $branch = $request->user()->BC;
        $validated = $request->validate([
            'agreement_no' => ['required', 'string', 'max:50'],
            'customer_code' => ['nullable', 'string', Rule::exists('customers', 'Code')->where('BC', $branch)],
            'customer_name' => ['nullable', 'string', 'max:255'],
            'seized_date' => ['required', 'date', 'before_or_equal:today'],
            'store_id' => ['required', 'integer', Rule::exists('stores', 'id')->where('BC', $branch)],
            'outstanding_at_seizure' => ['nullable', 'numeric', 'min:0'],
            'note' => ['nullable', 'string', 'max:1000'],
            'items' => ['required', 'array', 'min:1', 'max:50'],
            'items.*.item_code' => ['required', 'string', Rule::exists('items', 'item_code')->where('BC', $branch)],
            'items.*.qty' => ['required', 'integer', 'min:1'],
            'items.*.purchase_value' => ['required', 'numeric', 'min:0'],
            'items.*.resale_price' => ['required', 'numeric', 'min:0'],
            'items.*.serial_numbers' => ['nullable', 'array'],
            'items.*.serial_numbers.*' => ['string', 'max:100'],
            'items.*.condition_note' => ['nullable', 'string', 'max:500'],
        ]);
        DayEnd::assertOpenOrOverride($validated['seized_date'], $request->user(), false);

        return $this->successResponse(
            $this->service->createOpeningSeizure($validated, $request->user()),
            'Seized goods added to stock. They appear under Seized Items for resale.',
            201
        );
    }

    public function destroySeized(Request $request, int $id)
    {
        $this->service->voidOpeningSeizure($id, $request->user());

        return $this->successResponse(null, 'Opening seized goods removed.');
    }

    public function banks(Request $request)
    {
        return $this->successResponse($this->service->bankOpenings($request->user()));
    }

    /** Set (or correct) a bank account's opening balance and post it to the ledger. */
    public function updateBank(Request $request, int $id)
    {
        $validated = $request->validate([
            'opening_balance' => ['required', 'numeric'],
            'opening_date' => ['required', 'date', 'before_or_equal:today'],
        ]);
        DayEnd::assertOpenOrOverride($validated['opening_date'], $request->user(), false);

        DB::transaction(function () use ($request, $id, $validated) {
            $bank = BankDetail::query()->where('BC', $request->user()->BC)->lockForUpdate()->findOrFail($id);
            $bank->update($validated);
            $this->service->syncBankOpening($bank->refresh(), $request->user());
        });

        return $this->successResponse($this->service->bankOpenings($request->user()), 'Bank opening balance saved and posted to the ledger.');
    }

    public function cheques(Request $request)
    {
        $rows = TCusCheque::query()
            ->where('BC', $request->user()->BC)
            ->where('trans_type', OpeningBalanceService::CHEQUE_TYPE)
            ->with(['sourceBank:id,bank_name', 'sourceBranch:id,branch_name,branch_code'])
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(fn ($q) => $q
                    ->where('trans_no', 'like', "%{$search}%")
                    ->orWhere('cheques_no', 'like', "%{$search}%")
                    ->orWhere('customer_code', 'like', "%{$search}%")
                    ->orWhere('opening_reference_no', 'like', "%{$search}%"));
            })
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        $names = Customer::query()
            ->where('BC', $request->user()->BC)
            ->whereIn('Code', $rows->getCollection()->pluck('customer_code')->filter()->unique())
            ->pluck('name', 'Code');
        $rows->getCollection()->each(fn (TCusCheque $cheque) => $cheque->setAttribute('customer_name', $names[$cheque->customer_code] ?? null));

        return $this->paginatedResponse($rows, 'Opening cheques retrieved successfully.');
    }

    public function storeCheque(Request $request)
    {
        $branch = $request->user()->BC;
        $validated = $request->validate([
            'customer_code' => ['required', 'string', Rule::exists('customers', 'Code')->where('BC', $branch)],
            'bank_id' => ['required', 'integer'],
            'bank_branch_id' => ['required', 'integer'],
            'cheque_no' => ['required', 'string', 'max:50'],
            'account_no' => ['required', 'string', 'max:50'],
            'due_date' => ['required', 'date'],
            'received_date' => ['required', 'date', 'before_or_equal:today'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'reference_no' => ['nullable', 'string', 'max:100'],
        ]);
        DayEnd::assertOpenOrOverride($validated['received_date'], $request->user(), false);

        return $this->successResponse(
            $this->service->createOpeningCheque($validated, $request->user()),
            'Opening cheque recorded. Pass or return it later in Cheque Clearing.',
            201
        );
    }

    public function destroyCheque(Request $request, int $id)
    {
        $this->service->voidOpeningCheque($id, $request->user());

        return $this->successResponse(null, 'Opening cheque voided.');
    }

    public function advances(Request $request)
    {
        $rows = TAdvancCusPayment::query()
            ->where('BC', $request->user()->BC)
            ->where('is_opening', true)
            ->when($request->query('search'), function ($query, string $search) {
                $query->where(fn ($q) => $q
                    ->where('payment_no', 'like', "%{$search}%")
                    ->orWhere('customer_code', 'like', "%{$search}%")
                    ->orWhere('customer_name', 'like', "%{$search}%")
                    ->orWhere('opening_reference_no', 'like', "%{$search}%"));
            })
            ->orderByDesc('id')
            ->paginate(min(max((int) $request->integer('per_page', 25), 1), 100));

        return $this->paginatedResponse($rows, 'Opening advances retrieved successfully.');
    }

    public function storeAdvance(Request $request)
    {
        $branch = $request->user()->BC;
        $validated = $request->validate([
            'customer_code' => ['required', 'string', Rule::exists('customers', 'Code')->where('BC', $branch)],
            'payment_date' => ['required', 'date', 'before_or_equal:today'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'reference_no' => ['nullable', 'string', 'max:100'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        DayEnd::assertOpenOrOverride($validated['payment_date'], $request->user(), false);

        return $this->successResponse(
            $this->service->createOpeningAdvance($validated, $request->user()),
            'Opening advance recorded. It can be applied to invoices and agreements like any advance.',
            201
        );
    }

    public function destroyAdvance(Request $request, int $id)
    {
        $this->service->voidOpeningAdvance($id, $request->user());

        return $this->successResponse(null, 'Opening advance voided.');
    }
}
