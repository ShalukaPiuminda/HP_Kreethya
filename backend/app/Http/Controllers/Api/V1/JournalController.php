<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\TJournalEntry;
use App\Services\JournalService;
use App\Services\LedgerService;
use App\Support\DayEnd;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class JournalController extends BaseController
{
    public function __construct(
        private readonly JournalService $journalService,
        private readonly LedgerService $ledgerService,
    ) {}

    public function index(Request $request)
    {
        $filters = $request->validate([
            'status' => ['nullable', Rule::in(['draft', 'posted', 'void'])],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
            'search' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:10', 'max:200'],
        ]);
        $search = trim((string) ($filters['search'] ?? ''));

        $rows = TJournalEntry::query()
            ->where('BC', $request->user()->BC)
            ->with('lines.account:code,description')
            ->when($filters['status'] ?? null, fn ($q, $s) => $q->where('status', $s))
            ->when($filters['from'] ?? null, fn ($q, $d) => $q->whereDateIndexed('date', '>=', $d))
            ->when($filters['to'] ?? null, fn ($q, $d) => $q->whereDateIndexed('date', '<=', $d))
            ->when($search !== '', fn ($q) => $q->where(fn ($w) => $w
                ->where('jv_no', 'like', "%{$search}%")
                ->orWhere('narration', 'like', "%{$search}%")
                ->orWhere('reference', 'like', "%{$search}%")))
            ->orderByDesc('date')
            ->orderByDesc('id')
            ->paginate((int) ($filters['per_page'] ?? 50))
            ->through(fn (TJournalEntry $entry) => $this->present($entry, $request));

        return $this->paginatedResponse($rows);
    }

    public function show(Request $request, int $id)
    {
        $entry = $this->find($request, $id)->load('lines.account:code,description');

        return $this->successResponse($this->present($entry, $request));
    }

    public function store(Request $request)
    {
        $data = $request->validate($this->rules() + [
            'post_now' => ['nullable', 'boolean'],
        ]);
        $entry = $this->journalService->create($data, $request->user());

        return $this->successResponse(
            $this->present($entry, $request),
            $entry->status === 'posted' ? 'Journal entry posted.' : 'Draft journal entry saved.',
            201
        );
    }

    public function update(Request $request, int $id)
    {
        $data = $request->validate($this->rules() + [
            'reason' => ['nullable', 'string', 'min:3', 'max:1000'],
        ]);
        $entry = $this->journalService->update($this->find($request, $id), $data, $request->user());

        return $this->successResponse($this->present($entry, $request), 'Journal entry updated.');
    }

    public function post(Request $request, int $id)
    {
        $data = $request->validate(['override_day_end' => ['nullable', 'boolean']]);
        $entry = $this->journalService->post(
            $this->find($request, $id),
            (bool) ($data['override_day_end'] ?? false),
            $request->user()
        );

        return $this->successResponse($this->present($entry, $request), 'Journal entry posted.');
    }

    public function destroy(Request $request, int $id)
    {
        $data = $request->validate([
            'reason' => ['nullable', 'string', 'min:3', 'max:1000'],
            'override_day_end' => ['nullable', 'boolean'],
        ]);
        $result = $this->journalService->delete(
            $this->find($request, $id),
            $data['reason'] ?? null,
            (bool) ($data['override_day_end'] ?? false),
            $request->user()
        );

        return $this->successResponse(
            ['result' => $result],
            $result === 'voided'
                ? 'Journal entry deleted. Its ledger posting was reversed and it is kept as void.'
                : 'Draft journal entry deleted.'
        );
    }

    public function register(Request $request)
    {
        $filters = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
            'type' => ['nullable', 'string', 'max:50'],
            'kind' => ['nullable', Rule::in(['manual', 'system', 'reversal'])],
            'account' => ['nullable', 'string', 'max:20'],
            'search' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:10', 'max:200'],
        ]);

        return $this->paginatedResponse($this->ledgerService->register($request->user(), $filters));
    }

    public function registerTypes(Request $request)
    {
        return $this->successResponse($this->ledgerService->types($request->user()));
    }

    public function accountLedger(Request $request, string $code)
    {
        $filters = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);

        return $this->successResponse($this->ledgerService->accountLedger(
            $request->user(),
            $code,
            $filters['from'] ?? null,
            $filters['to'] ?? null,
            \App\Support\BranchScope::codes($request)
        ));
    }

    private function rules(): array
    {
        return [
            'date' => ['required', 'date'],
            'narration' => ['required', 'string', 'min:3', 'max:1000'],
            'reference' => ['nullable', 'string', 'max:100'],
            'lines' => ['required', 'array', 'min:2', 'max:100'],
            'lines.*.account_code' => ['required', 'string', 'max:20'],
            'lines.*.debit' => ['nullable', 'numeric', 'min:0', 'max:9999999999999'],
            'lines.*.credit' => ['nullable', 'numeric', 'min:0', 'max:9999999999999'],
            'lines.*.memo' => ['nullable', 'string', 'max:255'],
            'allow_control_accounts' => ['nullable', 'boolean'],
            'override_day_end' => ['nullable', 'boolean'],
        ];
    }

    private function find(Request $request, int $id): TJournalEntry
    {
        return TJournalEntry::query()->whereKey($id)->where('BC', $request->user()->BC)->firstOrFail();
    }

    /** API shape: adds what the user may do with the entry. */
    private function present(TJournalEntry $entry, Request $request): array
    {
        $blockers = $this->journalService->blockers($entry);

        return $entry->toArray() + [
            'gl_number' => $entry->status === 'posted' ? $entry->activeGlNumber() : null,
            'day_closed' => DayEnd::isClosed($request->user()->BC, $entry->date->format('Y-m-d')),
            'can_edit' => $blockers === [],
            'can_delete' => $blockers === [],
            'change_blockers' => $blockers,
        ];
    }
}
