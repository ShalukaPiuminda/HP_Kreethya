<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\ActivityLog;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Activity / audit log viewer (Super Admin only).
 * The list never loads the `changes` JSON and never runs COUNT(*), so it stays
 * fast on a large table; full details are fetched per row from show().
 */
class ActivityLogController extends BaseController
{
    private const PER_PAGE = 50;

    private const LIST_COLUMNS = ['id', 'event', 'module', 'subject_type', 'subject_id', 'subject_label', 'user_id', 'username', 'BC', 'ip', 'route', 'created_at'];

    public function index(Request $request)
    {
        $validated = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'user_id' => ['nullable', 'integer'],
            'bc' => ['nullable', 'string', 'max:10'],
            'module' => ['nullable', 'string', 'max:50'],
            'event' => ['nullable', 'string', 'max:20'],
            'subject_type' => ['nullable', 'string', 'max:64'],
            'subject_id' => ['nullable', 'string', 'max:64'],
            'search' => ['nullable', 'string', 'max:120'],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);

        $from = Carbon::parse($validated['from'] ?? now()->toDateString())->startOfDay();
        $to = Carbon::parse($validated['to'] ?? $from->toDateString())->endOfDay();
        $page = (int) ($validated['page'] ?? 1);

        $rows = ActivityLog::query()
            ->select(self::LIST_COLUMNS)
            ->whereBetween('created_at', [$from, $to])
            ->when($validated['bc'] ?? null, fn ($q, $bc) => $q->where('BC', $bc))
            ->when($validated['user_id'] ?? null, fn ($q, $id) => $q->where('user_id', $id))
            ->when($validated['module'] ?? null, fn ($q, $module) => $q->where('module', $module))
            ->when($validated['event'] ?? null, fn ($q, $event) => $q->where('event', $event))
            ->when($validated['subject_type'] ?? null, fn ($q, $type) => $q->where('subject_type', $type))
            ->when($validated['subject_id'] ?? null, fn ($q, $id) => $q->where('subject_id', $id))
            ->when($validated['search'] ?? null, fn ($q, $search) => $q->where(function ($q) use ($search) {
                $q->where('subject_label', 'like', $search.'%')->orWhere('subject_id', $search);
            }))
            ->orderByDesc('id')
            ->offset(($page - 1) * self::PER_PAGE)
            ->limit(self::PER_PAGE + 1)
            ->get();

        $hasMore = $rows->count() > self::PER_PAGE;

        return $this->successResponse([
            'items' => $rows->take(self::PER_PAGE)->values(),
            'page' => $page,
            'per_page' => self::PER_PAGE,
            'has_more' => $hasMore,
            'from' => $from->toDateString(),
            'to' => $to->toDateString(),
        ]);
    }

    public function show(int $id)
    {
        return $this->successResponse(ActivityLog::query()->findOrFail($id));
    }

    public function filters()
    {
        // DISTINCT over a big table is a scan, so cache it briefly.
        $modules = Cache::remember('activity_logs.modules', 600, fn () => ActivityLog::query()
            ->where('created_at', '>=', now()->subDays(90))
            ->distinct()
            ->orderBy('module')
            ->pluck('module')
            ->values());

        return $this->successResponse([
            'modules' => $modules,
            'events' => ['created', 'updated', 'cancelled', 'deleted', 'receipt_edited', 'receipt_cancelled'],
            'users' => User::query()->visibleToClients()->orderBy('username')->get(['id', 'username', 'BC']),
            // Every branch, including new ones nobody has worked in yet, plus older codes found on users.
            'branches' => \App\Models\BranchDel::query()->pluck('bccode')
                ->merge(User::query()->visibleToClients()->whereNotNull('BC')->distinct()->pluck('BC'))
                ->filter()->unique()->sort()->values(),
        ]);
    }
}
