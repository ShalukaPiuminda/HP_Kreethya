<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\BankDetail;
use App\Services\OpeningBalanceService;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class BankController extends BranchScopedCrudController
{
    protected function modelClass(): string
    {
        return BankDetail::class;
    }

    protected function resourceName(): string
    {
        return 'bank account';
    }

    protected function rules(?Model $model = null): array
    {
        return [
            'bank_name' => [
                $model ? 'sometimes' : 'required',
                'string',
                'max:100',
            ],
            'account_no' => [
                $model ? 'sometimes' : 'required',
                'string',
                'max:50',
                Rule::unique('bank_details', 'account_no')
                    ->where('BC', $this->branchCode())
                    ->ignore($model?->getKey()),
            ],
            // Balance of the account before its first transaction recorded in this system.
            'opening_balance' => ['sometimes', 'numeric'],
            'opening_date' => ['sometimes', 'nullable', 'date'],
        ];
    }

    /** A new account's opening balance is posted to the ledger (Dr 1002 / Cr 3001) straight away. */
    public function store(Request $request): JsonResponse
    {
        return DB::transaction(function () use ($request) {
            $response = parent::store($request);
            $bank = BankDetail::query()->find($response->getData(true)['data']['id'] ?? null);
            if ($bank) {
                app(OpeningBalanceService::class)->syncBankOpening($bank, $request->user());
            }

            return $response;
        });
    }

    /** A changed opening balance reverses the earlier ledger posting and posts the new amount. */
    protected function performUpdate(Model $record, array $validated): void
    {
        DB::transaction(function () use ($record, $validated) {
            $record->update($validated);
            app(OpeningBalanceService::class)->syncBankOpening($record->refresh(), request()->user());
        });
    }

    protected function relationshipCounts(): array
    {
        return ['branches'];
    }

    protected function searchableColumns(): array
    {
        return ['bank_name', 'account_no'];
    }

    protected function defaultOrderColumn(): string
    {
        return 'bank_name';
    }

    protected function beforeDelete(Model $model): ?JsonResponse
    {
        if ($model->branches()->exists()) {
            return $this->errorResponse(
                'Delete the branches linked to this bank account first.',
                422
            );
        }

        return null;
    }
}
