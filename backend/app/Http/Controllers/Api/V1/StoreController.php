<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BranchDel;
use App\Models\Store;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Validation\Rule;

/**
 * Stores belong to one branch. Pickers elsewhere (sales, purchases, stock) load /v1/stores and get
 * the current branch's stores. The Stores page passes ?branch=all (or a branch code) to manage the
 * stores of every branch the user can use, and picks the branch when creating one.
 */
class StoreController extends BranchScopedCrudController
{
    protected function modelClass(): string
    {
        return Store::class;
    }

    protected function resourceName(): string
    {
        return 'store';
    }

    protected function rules(?Model $model = null): array
    {
        $branch = $model?->BC ?? (string) (request()->input('BC') ?: $this->branchCode());

        return [
            // The branch is chosen when the store is created; stock history ties a store to it afterwards.
            'BC' => [$model ? 'prohibited' : 'sometimes', 'string', Rule::in($this->manageableBranches())],
            'name' => [
                $model ? 'sometimes' : 'required',
                'string',
                'max:50',
                Rule::unique('stores', 'name')
                    ->where('BC', $branch)
                    ->ignore($model?->getKey()),
            ],
            'location' => ['nullable', 'string', 'max:100'],
        ];
    }

    protected function prepareValidatedData(array $validated, ?Model $model = null): array
    {
        $branch = $validated['BC'] ?? null;
        $validated = parent::prepareValidatedData($validated, $model);
        if ($model === null && $branch) {
            $validated['BC'] = $branch;
        }

        return $validated;
    }

    protected function query(): Builder
    {
        $branch = (string) request()->query('branch', '');
        $branches = $this->manageableBranches();
        $codes = match (true) {
            // Edit and delete find the store in any branch the user can manage.
            $branch === 'all', request()->isMethod('PUT'), request()->isMethod('PATCH'), request()->isMethod('DELETE') => $branches,
            $branch !== '' => array_values(array_intersect([$branch], $branches)),
            default => [$this->branchCode()],
        };

        return Store::query()->whereIn('BC', $codes);
    }

    protected function presentRecords(iterable $records): void
    {
        $names = BranchDel::query()->pluck('name', 'bccode');
        foreach ($records as $record) {
            $record->setAttribute('branch_name', $names[$record->BC] ?? $record->BC);
        }
    }

    /** @return array<int, string> branch codes this user may create or manage stores in */
    private function manageableBranches(): array
    {
        $user = auth()->user();
        if ($user->isSuperAdmin()) {
            return BranchDel::query()->where('is_active', true)->pluck('bccode')
                ->push($user->BC)->unique()->values()->all();
        }

        return collect($user->availableBranches())->pluck('bccode')->push($user->BC)->unique()->values()->all();
    }

    protected function searchableColumns(): array
    {
        return ['name', 'location'];
    }

    protected function defaultOrderColumn(): string
    {
        return 'name';
    }

    protected function beforeDelete(Model $model): ?JsonResponse
    {
        if ($model->batches()->exists() || $model->movements()->exists()) {
            return $this->errorResponse(
                'This store has stock history and cannot be deleted.',
                422
            );
        }

        return null;
    }
}
