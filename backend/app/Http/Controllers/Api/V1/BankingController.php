<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\TBankEntry;
use App\Services\BankBookService;
use App\Services\BankEntryService;
use App\Services\BankReconciliationService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Banking: bank entries (create / edit / void / history), the per-account bank book,
 * account summary and bank reconciliation.
 */
class BankingController extends BaseController
{
    public function __construct(
        private readonly BankEntryService $bankEntryService,
        private readonly BankBookService $bankBookService,
        private readonly BankReconciliationService $reconciliationService,
    ) {}

    public function entries(Request $request)
    {
        $filters = $request->validate([
            'bank_detail_id' => ['nullable', 'integer'],
            'entry_type' => ['nullable', Rule::in([TBankEntry::TYPE_DEPOSIT, TBankEntry::TYPE_WITHDRAWAL, TBankEntry::TYPE_TRANSFER])],
            'status' => ['nullable', Rule::in(['posted', 'void'])],
            'source_type' => ['nullable', Rule::in([TBankEntry::SOURCE_MANUAL, TBankEntry::SOURCE_SUPPLIER_CHEQUE, TBankEntry::SOURCE_CUSTOMER_CHEQUE])],
            'date_from' => ['nullable', 'date'],
            'date_to' => ['nullable', 'date'],
            'search' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        return $this->paginatedResponse($this->bankEntryService->list($filters, $request->user()));
    }

    public function showEntry(Request $request, int $id)
    {
        return $this->successResponse($this->bankEntryService->find($id, $request->user()));
    }

    public function storeEntry(Request $request)
    {
        $data = $request->validate($this->entryRules());

        return $this->successResponse($this->bankEntryService->create($data, $request->user()), 'Bank entry posted.', 201);
    }

    public function updateEntry(Request $request, int $id)
    {
        $data = $request->validate($this->entryRules() + [
            'reason' => ['required', 'string', 'min:3', 'max:1000'],
        ]);

        return $this->successResponse(
            $this->bankEntryService->update($id, $data, $data['reason'], $request->user()),
            'Bank entry corrected. The old posting was reversed and the new figures posted.'
        );
    }

    public function voidEntry(Request $request, int $id)
    {
        $data = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ]);

        return $this->successResponse(
            $this->bankEntryService->void($id, $data['reason'], (bool) ($data['override_day_end'] ?? false), $request->user()),
            'Bank entry voided and its posting reversed.'
        );
    }

    public function entryHistory(Request $request, int $id)
    {
        return $this->successResponse($this->bankEntryService->history($id, $request->user()));
    }

    public function summary(Request $request)
    {
        $data = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);

        return $this->successResponse($this->bankBookService->summary(
            $request->user()->BC,
            $data['from'] ?? now()->startOfMonth()->format('Y-m-d'),
            $data['to'] ?? now()->format('Y-m-d'),
        ));
    }

    public function book(Request $request)
    {
        $data = $request->validate([
            'bank_detail_id' => ['required', 'integer', Rule::exists('bank_details', 'id')->where('BC', $request->user()->BC)],
            'from' => ['required', 'date'],
            'to' => ['required', 'date', 'after_or_equal:from'],
        ]);

        return $this->successResponse($this->bankBookService->book(
            $request->user()->BC,
            (int) $data['bank_detail_id'],
            $data['from'],
            $data['to'],
        ));
    }

    public function reconciliations(Request $request)
    {
        $data = $request->validate(['bank_detail_id' => ['nullable', 'integer']]);

        return $this->successResponse($this->reconciliationService->list(
            isset($data['bank_detail_id']) ? (int) $data['bank_detail_id'] : null,
            $request->user()
        ));
    }

    public function startReconciliation(Request $request)
    {
        $data = $request->validate([
            'bank_detail_id' => ['required', 'integer'],
            'statement_date' => ['required', 'date'],
            'statement_balance' => ['required', 'numeric'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        return $this->successResponse($this->reconciliationService->start($data, $request->user()), 'Reconciliation started.', 201);
    }

    public function showReconciliation(Request $request, int $id)
    {
        return $this->successResponse($this->reconciliationService->show($id, $request->user()));
    }

    public function updateReconciliation(Request $request, int $id)
    {
        $data = $request->validate([
            'statement_date' => ['sometimes', 'date'],
            'statement_balance' => ['sometimes', 'numeric'],
            'notes' => ['sometimes', 'nullable', 'string', 'max:1000'],
        ]);

        return $this->successResponse($this->reconciliationService->update($id, $data, $request->user()));
    }

    public function reconciliationItems(Request $request, int $id)
    {
        $data = $request->validate([
            'items' => ['required', 'array', 'min:1'],
            'items.*.key' => ['required', 'string', 'max:120'],
            'items.*.cleared' => ['required', 'boolean'],
            'items.*.cleared_date' => ['nullable', 'date'],
        ]);

        return $this->successResponse($this->reconciliationService->setItems($id, $data['items'], $request->user()));
    }

    public function finalizeReconciliation(Request $request, int $id)
    {
        return $this->successResponse($this->reconciliationService->finalize($id, $request->user()), 'Reconciliation finalized.');
    }

    public function discardReconciliation(Request $request, int $id)
    {
        $this->reconciliationService->discard($id, $request->user());

        return $this->successResponse(null, 'Draft reconciliation discarded.');
    }

    private function entryRules(): array
    {
        return [
            'date' => ['required', 'date'],
            'bank_detail_id' => ['required', 'integer'],
            'entry_type' => ['required', Rule::in([TBankEntry::TYPE_DEPOSIT, TBankEntry::TYPE_WITHDRAWAL, TBankEntry::TYPE_TRANSFER])],
            'to_bank_detail_id' => ['nullable', 'required_if:entry_type,transfer', 'integer'],
            'offset_account_code' => ['nullable', 'required_unless:entry_type,transfer', 'string'],
            'amount' => ['required', 'numeric', 'min:0.01'],
            'bank_charges' => ['nullable', 'numeric', 'min:0'],
            'description' => ['nullable', 'string', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ];
    }
}
