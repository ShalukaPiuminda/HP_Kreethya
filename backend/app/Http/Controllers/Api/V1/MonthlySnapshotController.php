<?php

namespace App\Http\Controllers\Api\V1;

use App\Services\MonthlySnapshotService;
use Illuminate\Http\Request;

class MonthlySnapshotController extends BaseController
{
    public function __construct(private readonly MonthlySnapshotService $service)
    {
    }

    public function show(Request $request)
    {
        $period = $this->period($request);
        $user = $request->user();

        return $this->successResponse($this->service->dashboard($user->BC, $period, $user));
    }

    public function periods(Request $request)
    {
        return $this->successResponse($this->service->periods($request->user()->BC));
    }

    public function regenerate(Request $request)
    {
        $period = $this->period($request);
        $user = $request->user();

        // Stock, HP and credit balances are current values only, so re-taking
        // an old month would overwrite its true opening with today's figures.
        abort_unless($period->isSameMonth(now()), 422, 'Only the current month can be regenerated.');

        $this->service->snapshot($user->BC, $period, $user);

        return $this->successResponse(
            $this->service->dashboard($user->BC, $period, $user),
            'Opening snapshot regenerated.'
        );
    }

    private function period(Request $request)
    {
        $value = $request->validate([
            'period' => ['nullable', 'date_format:Y-m'],
        ])['period'] ?? null;

        $period = MonthlySnapshotService::periodStart($value);

        abort_if($period->isAfter(now()->startOfMonth()), 422, 'A snapshot cannot be opened for a future month.');

        return $period;
    }
}
