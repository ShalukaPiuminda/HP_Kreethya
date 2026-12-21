<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\MCollector;
use Illuminate\Database\Eloquent\Model;

class CollectorController extends BranchScopedCrudController
{
    protected function modelClass(): string
    {
        return MCollector::class;
    }

    protected function resourceName(): string
    {
        return 'collector';
    }

    protected function rules(?Model $model = null): array
    {
        return [
            'name' => [$model ? 'sometimes' : 'required', 'string', 'max:100'],
            'phone' => $this->mobilePhoneRules($model),
            'nic' => $this->nicRules(false, $model, optional: true, column: 'nic'),
        ];
    }

    protected function searchableColumns(): array
    {
        return ['name', 'phone', 'nic'];
    }

    protected function defaultOrderColumn(): string
    {
        return 'name';
    }
}
