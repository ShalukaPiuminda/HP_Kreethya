<?php

namespace App\Http\Controllers\Api\V1;

use App\Rules\SriLankanNic;
use App\Rules\SriLankanPhone;
use App\Support\Nic;
use App\Support\Phone;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

abstract class BranchScopedCrudController extends BaseController
{
    protected const ALL_RECORDS_LIMIT = 5000;

    abstract protected function modelClass(): string;

    abstract protected function rules(?Model $model = null): array;

    protected function resourceName(): string
    {
        return 'record';
    }

    protected function branchScoped(): bool
    {
        return true;
    }

    /**
     * A master shared by every branch (items, customers, …): every branch lists and edits the
     * same rows. New rows still record the branch that created them in BC.
     */
    protected function sharedAcrossBranches(): bool
    {
        return false;
    }

    protected function relationships(): array
    {
        return [];
    }

    protected function relationshipCounts(): array
    {
        return [];
    }

    protected function searchableColumns(): array
    {
        return ['name'];
    }

    protected function defaultOrderColumn(): string
    {
        return 'id';
    }

    protected function defaultOrderDirection(): string
    {
        return 'asc';
    }

    protected function prepareValidatedData(array $validated, ?Model $model = null): array
    {
        foreach (['NIC', 'nic', 'email'] as $field) {
            if (isset($validated[$field]) && is_string($validated[$field])) {
                $validated[$field] = trim($validated[$field]);
            }
        }

        // Store phone numbers in one form (0771234567), so searches and SMS find them.
        foreach (['phone', 'phone2'] as $field) {
            if (array_key_exists($field, $validated) && ($validated[$field] === null || is_string($validated[$field]))) {
                $validated[$field] = Phone::normalise($validated[$field]);
            }
        }

        if (isset($validated['email']) && is_string($validated['email'])) {
            $validated['email'] = mb_strtolower($validated['email']);
        }

        if ($this->branchScoped() && $model === null) {
            $validated['BC'] = $this->branchCode();
        }

        if ($this->branchScoped()) {
            $validated['UID'] = auth()->user()->username;
        }

        return $validated;
    }

    /**
     * Sri Lankan NIC: 9 digits + V/X, or 12 digits (see App\Support\Nic).
     * When editing, an unchanged NIC is not re-checked, so records created
     * before this rule can still have their other details updated.
     * $optional: the NIC may be left empty, but must be valid when entered.
     * $column:   the model attribute holding the NIC ('NIC', or 'nic' for seizers).
     */
    protected function nicRules(bool $required, ?Model $model = null, bool $optional = false, string $column = 'NIC'): array
    {
        return [
            $optional ? 'nullable' : ($required ? 'required' : 'sometimes'),
            'string',
            'max:15',
            new SriLankanNic($model?->getAttribute($column)),
        ];
    }

    /**
     * Normalise NICs (no spaces, uppercase V/X) before validation, so the
     * format and uniqueness checks see the value that will be stored.
     */
    protected function normaliseRequest(Request $request): void
    {
        foreach (['NIC', 'nic'] as $field) {
            if (is_string($request->input($field))) {
                $nic = Nic::normalise($request->input($field));
                // An empty NIC is stored as NULL: many NULLs are allowed by the unique index, '' is not.
                $request->merge([$field => $nic === '' ? null : $nic]);
            }
        }
    }

    /**
     * Sri Lankan phone number, mobile or landline (e.g. 0771234567 or 0112345678).
     * Stored as 0XXXXXXXXX. An unchanged value on edit is not re-checked.
     */
    protected function phoneRules(?Model $model = null, string $column = 'phone'): array
    {
        return ['nullable', 'string', 'max:25', SriLankanPhone::any($model?->getAttribute($column))];
    }

    /**
     * Sri Lankan mobile number (07XXXXXXXX), needed for SMS.
     * Stored as 07XXXXXXXX. An unchanged value on edit is not re-checked.
     */
    protected function mobilePhoneRules(?Model $model = null, string $column = 'phone'): array
    {
        return ['nullable', 'string', 'max:25', SriLankanPhone::mobile($model?->getAttribute($column))];
    }

    /**
     * Persist an update. Override to run extra work in the same transaction.
     */
    protected function performUpdate(Model $record, array $validated): void
    {
        $record->update($validated);
    }

    /**
     * Adjust records before they are sent (index, show, store, update). Default: unchanged.
     *
     * @param  iterable<int, Model>  $records
     */
    protected function presentRecords(iterable $records): void
    {
    }

    protected function beforeDelete(Model $model): ?JsonResponse
    {
        return null;
    }

    protected function query(): Builder
    {
        $modelClass = $this->modelClass();
        $query = $modelClass::query();

        if ($this->branchScoped() && ! $this->sharedAcrossBranches()) {
            $query->where('BC', $this->branchCode());
        }

        if ($this->relationships() !== []) {
            $query->with($this->relationships());
        }

        if ($this->relationshipCounts() !== []) {
            $query->withCount($this->relationshipCounts());
        }

        return $query;
    }

    protected function findRecord(int|string $id): ?Model
    {
        return $this->query()->find($id);
    }

    protected function branchCode(): string
    {
        return auth()->user()->BC;
    }

    /**
     * Alternative spellings of the search text; a row matches when any searchable column contains any of them.
     *
     * @return array<int, string>
     */
    protected function searchTerms(string $search): array
    {
        return [$search];
    }

    public function index(Request $request): JsonResponse
    {
        $query = $this->query();
        $search = trim((string) $request->query('search', ''));

        if ($search !== '' && $this->searchableColumns() !== []) {
            $terms = array_values(array_unique(array_filter($this->searchTerms($search), fn ($term) => $term !== '')));
            $query->where(function (Builder $searchQuery) use ($terms) {
                foreach ($this->searchableColumns() as $column) {
                    foreach ($terms as $term) {
                        $searchQuery->orWhere($column, 'like', "%{$term}%");
                    }
                }
            });
        }

        $query->orderBy(
            $this->defaultOrderColumn(),
            $this->defaultOrderDirection()
        );

        if ($request->boolean('all')) {
            // Hard ceiling so ?all=1 on a large table (customers, items) cannot
            // pull the whole table into memory. Dropdown masters stay far below it.
            $records = $query->limit(self::ALL_RECORDS_LIMIT)->get();
            $this->presentRecords($records);

            return $this->successResponse(
                $records,
                ucfirst($this->resourceName()).' records retrieved successfully.'
            );
        }

        $perPage = max(1, min((int) $request->query('per_page', 50), 100));
        $page = $query->paginate($perPage);
        $this->presentRecords($page->getCollection());

        return $this->paginatedResponse(
            $page,
            ucfirst($this->resourceName()).' records retrieved successfully.'
        );
    }

    public function show(int|string $id): JsonResponse
    {
        $record = $this->findRecord($id);

        if (! $record) {
            return $this->errorResponse(
                ucfirst($this->resourceName()).' not found.',
                404
            );
        }

        $this->presentRecords([$record]);

        return $this->successResponse(
            $record,
            ucfirst($this->resourceName()).' retrieved successfully.'
        );
    }

    public function store(Request $request): JsonResponse
    {
        $modelClass = $this->modelClass();
        $this->normaliseRequest($request);
        $validated = $this->prepareValidatedData(
            $request->validate($this->rules())
        );
        $record = $modelClass::create($validated);
        $record->load($this->relationships());
        $record->loadCount($this->relationshipCounts());
        $this->presentRecords([$record]);

        return $this->successResponse(
            $record,
            ucfirst($this->resourceName()).' created successfully.',
            201
        );
    }

    public function update(Request $request, int|string $id): JsonResponse
    {
        $record = $this->findRecord($id);

        if (! $record) {
            return $this->errorResponse(
                ucfirst($this->resourceName()).' not found.',
                404
            );
        }

        $this->normaliseRequest($request);
        $validated = $this->prepareValidatedData(
            $request->validate($this->rules($record)),
            $record
        );

        $this->performUpdate($record, $validated);
        $record->load($this->relationships());
        $record->loadCount($this->relationshipCounts());
        $this->presentRecords([$record]);

        return $this->successResponse(
            $record,
            ucfirst($this->resourceName()).' updated successfully.'
        );
    }

    public function destroy(int|string $id): JsonResponse
    {
        $record = $this->findRecord($id);

        if (! $record) {
            return $this->errorResponse(
                ucfirst($this->resourceName()).' not found.',
                404
            );
        }

        if ($response = $this->beforeDelete($record)) {
            return $response;
        }

        try {
            $record->delete();
        } catch (QueryException $exception) {
            if (in_array($exception->getCode(), ['23000', '23503'], true)) {
                return $this->errorResponse(
                    'This '.$this->resourceName().' is already in use and cannot be deleted.',
                    422
                );
            }

            throw $exception;
        }

        return $this->successResponse(
            null,
            ucfirst($this->resourceName()).' deleted successfully.'
        );
    }
}
