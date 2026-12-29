<?php

namespace App\Http\Controllers\Api\V1;

use App\Support\CodeSequence;
use Illuminate\Database\Eloquent\Model;

abstract class GeneratedCodeCrudController extends BranchScopedCrudController
{
    abstract protected function codeField(): string;

    abstract protected function codePrefix(): string;

    protected function codeWidth(): int
    {
        return 4;
    }

    protected function prepareValidatedData(
        array $validated,
        ?Model $model = null
    ): array {
        if ($model === null) {
            $validated[$this->codeField()] = $this->nextCode();
        }

        return parent::prepareValidatedData($validated, $model);
    }

    private function nextCode(): string
    {
        return CodeSequence::next($this->modelClass(), $this->codeField(), $this->codePrefix(), $this->codeWidth());
    }
}
