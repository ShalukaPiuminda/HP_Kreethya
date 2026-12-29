<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\MSeizer;
use Illuminate\Database\Eloquent\Model;

class SeizerController extends BranchScopedCrudController
{
    protected function modelClass(): string
    {
        return MSeizer::class;
    }

    protected function resourceName(): string
    {
        return 'seizer';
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
