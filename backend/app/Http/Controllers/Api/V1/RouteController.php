<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\MRoute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class RouteController extends BranchScopedCrudController
{
    protected function modelClass(): string
    {
        return MRoute::class;
    }

    protected function resourceName(): string
    {
        return 'route';
    }

    protected function sharedAcrossBranches(): bool
    {
        return true;
    }

    protected function rules(?Model $model = null): array
    {
        return [
            'name' => [$model ? 'sometimes' : 'required', 'string', 'max:100'],
            'area_id' => [
                $model ? 'sometimes' : 'required',
                'integer',
                Rule::exists('m_areas', 'id'),
            ],
        ];
    }

    protected function relationships(): array
    {
        return ['area'];
    }

    protected function searchableColumns(): array
    {
        return ['name'];
    }

    protected function defaultOrderColumn(): string
    {
        return 'name';
    }

    /** Moving a route to another area moves its customers with it. */
    protected function performUpdate(Model $record, array $validated): void
    {
        DB::transaction(function () use ($record, $validated) {
            $record->update($validated);

            if ($record->wasChanged('area_id')) {
                $record->customers()->update(['area_id' => $record->area_id]);
            }
        });
    }

    protected function beforeDelete(Model $model): ?JsonResponse
    {
        if ($model->customers()->exists()) {
            return $this->errorResponse(
                'Change the route of the customers on this route before deleting it.',
                422
            );
        }

        return null;
    }
}
