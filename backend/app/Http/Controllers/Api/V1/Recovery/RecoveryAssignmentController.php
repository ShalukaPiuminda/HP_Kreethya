<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\Collector;
use App\Models\CollectorAssignment;
use App\Models\MArea;
use App\Models\MRoute;
use App\Services\Notifications\RecoveryNotifier;
use App\Services\Recovery\CollectorAssignmentResolver;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Admin CRUD for date-based collector assignments — the replacement for the
 * old permanent m_routes.collector_id link. See CollectorAssignmentResolver
 * for how "who covers what today" is actually resolved from these rows.
 */
class RecoveryAssignmentController extends BaseController
{
    public function __construct(
        private readonly CollectorAssignmentResolver $resolver,
        private readonly RecoveryNotifier $notifier,
    ) {
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'collector_id' => ['nullable', 'integer'],
            'area_id' => ['nullable', 'integer'],
            'route_id' => ['nullable', 'integer'],
            'date' => ['nullable', 'date_format:Y-m-d'],
            'status' => ['nullable', Rule::in(['active', 'cancelled'])],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $bc = auth()->user()->BC;

        $query = CollectorAssignment::query()
            ->where('BC', $bc)
            ->when($validated['collector_id'] ?? null, fn ($q, $id) => $q->where('collector_id', $id))
            ->when($validated['area_id'] ?? null, fn ($q, $id) => $q->where('area_id', $id))
            ->when($validated['route_id'] ?? null, fn ($q, $id) => $q->where('route_id', $id))
            ->when($validated['status'] ?? null, fn ($q, $status) => $q->where('status', $status))
            ->when($validated['date'] ?? null, function ($q, $date) {
                $date = Carbon::parse($date);
                $q->whereDate('start_date', '<=', $date)
                    ->where(fn ($inner) => $inner->whereNull('end_date')->orWhereDate('end_date', '>=', $date));
            })
            ->with(['collector:id,name,is_active', 'area:id,name', 'route:id,name,area_id', 'replaces.collector:id,name'])
            ->orderByDesc('start_date');

        $assignments = $query->paginate((int) ($validated['per_page'] ?? 50));

        return $this->paginatedResponse($assignments, 'Assignments retrieved successfully.');
    }

    public function show($id)
    {
        $assignment = $this->branchAssignment($id);

        return $this->successResponse(
            $assignment->load(['collector:id,name,is_active', 'area:id,name', 'route:id,name,area_id', 'replaces.collector:id,name']),
            'Assignment retrieved successfully.'
        );
    }

    public function store(Request $request)
    {
        $bc = auth()->user()->BC;
        $validated = $this->validatePayload($request, $bc);

        $conflict = $this->resolver->findConflict(
            $bc,
            $validated['collector_id'],
            $validated['scope'],
            $validated['area_id'],
            $validated['route_id'] ?? null,
            Carbon::parse($validated['start_date']),
            isset($validated['end_date']) ? Carbon::parse($validated['end_date']) : null,
            $validated['weekdays'] ?? null,
        );

        if ($conflict) {
            throw ValidationException::withMessages([
                'collector_id' => "{$conflict->collector->name} is already assigned to this "
                    .($conflict->scope === 'area' ? 'area' : 'route')
                    ." from {$conflict->start_date->toDateString()}"
                    .($conflict->end_date ? " to {$conflict->end_date->toDateString()}" : ' (ongoing)').'.',
            ]);
        }

        $assignment = DB::transaction(function () use ($validated, $bc) {
            return CollectorAssignment::create([
                ...$validated,
                'BC' => $bc,
                'source' => 'normal',
                'status' => 'active',
                'created_by' => auth()->id(),
            ]);
        });

        $assignment->load(['collector:id,name,is_active', 'area:id,name', 'route:id,name,area_id']);
        $this->notifier->assignmentCreated($assignment);

        return $this->successResponse($assignment, 'Assignment created successfully.', 201);
    }

    /** Validates a would-be assignment without saving it, for a live conflict warning in the UI. */
    public function checkConflict(Request $request)
    {
        $bc = auth()->user()->BC;
        $validated = $this->validatePayload($request, $bc, requireCollector: true);

        $conflict = $this->resolver->findConflict(
            $bc,
            $validated['collector_id'],
            $validated['scope'],
            $validated['area_id'],
            $validated['route_id'] ?? null,
            Carbon::parse($validated['start_date']),
            isset($validated['end_date']) ? Carbon::parse($validated['end_date']) : null,
            $validated['weekdays'] ?? null,
            $request->integer('excluding_assignment_id') ?: null,
        );

        return $this->successResponse([
            'conflict' => $conflict ? [
                'id' => $conflict->id,
                'collector_name' => $conflict->collector->name,
                'scope' => $conflict->scope,
                'start_date' => $conflict->start_date->toDateString(),
                'end_date' => $conflict->end_date?->toDateString(),
            ] : null,
        ]);
    }

    public function update(Request $request, $id)
    {
        $assignment = $this->branchAssignment($id);
        $bc = auth()->user()->BC;
        $validated = $this->validatePayload($request, $bc, model: $assignment);

        $conflict = $this->resolver->findConflict(
            $bc,
            $validated['collector_id'],
            $validated['scope'],
            $validated['area_id'],
            $validated['route_id'] ?? null,
            Carbon::parse($validated['start_date']),
            isset($validated['end_date']) ? Carbon::parse($validated['end_date']) : null,
            $validated['weekdays'] ?? null,
            $assignment->id,
        );

        if ($conflict) {
            throw ValidationException::withMessages([
                'collector_id' => "{$conflict->collector->name} is already assigned to this "
                    .($conflict->scope === 'area' ? 'area' : 'route').' for an overlapping period.',
            ]);
        }

        $assignment->update([...$validated, 'updated_by' => auth()->id()]);

        return $this->successResponse(
            $assignment->fresh()->load(['collector:id,name,is_active', 'area:id,name', 'route:id,name,area_id']),
            'Assignment updated successfully.'
        );
    }

    /** Creates a replacement assignment covering the same scope on top of an existing one. */
    public function replace(Request $request, $id)
    {
        $original = $this->branchAssignment($id);
        $bc = auth()->user()->BC;

        $validated = $request->validate([
            'collector_id' => [
                'required', 'integer',
                Rule::exists('collectors', 'id')->where('BC', $bc)->where('is_active', true),
            ],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'reason' => ['required', 'string', 'max:255'],
            'notes' => ['nullable', 'string'],
        ]);

        if ((int) $validated['collector_id'] === $original->collector_id) {
            throw ValidationException::withMessages(['collector_id' => 'Pick a different collector to replace the original.']);
        }

        $replacementStart = Carbon::parse($validated['start_date']);
        $replacementEnd = isset($validated['end_date']) ? Carbon::parse($validated['end_date']) : null;

        if ($replacementStart->lt($original->start_date)
            || ($original->end_date && (! $replacementEnd || $replacementEnd->gt($original->end_date)))) {
            throw ValidationException::withMessages([
                'start_date' => 'The replacement period must fall within the original assignment\'s dates.',
            ]);
        }

        $conflict = $this->resolver->findConflict(
            $bc,
            $validated['collector_id'],
            $original->scope,
            $original->area_id,
            $original->route_id,
            Carbon::parse($validated['start_date']),
            isset($validated['end_date']) ? Carbon::parse($validated['end_date']) : null,
            $original->weekdays,
            $original->id,
        );

        if ($conflict) {
            throw ValidationException::withMessages([
                'collector_id' => "{$conflict->collector->name} is already assigned to this "
                    .($conflict->scope === 'area' ? 'area' : 'route').' for an overlapping period.',
            ]);
        }

        $replacement = DB::transaction(function () use ($validated, $original, $bc) {
            return CollectorAssignment::create([
                'BC' => $bc,
                'collector_id' => $validated['collector_id'],
                'scope' => $original->scope,
                'area_id' => $original->area_id,
                'route_id' => $original->route_id,
                'start_date' => $validated['start_date'],
                'end_date' => $validated['end_date'] ?? null,
                'weekdays' => $original->weekdays,
                'source' => 'replacement',
                'replaces_assignment_id' => $original->id,
                'reason' => $validated['reason'],
                'notes' => $validated['notes'] ?? null,
                'status' => 'active',
                'created_by' => auth()->id(),
            ]);
        });

        $replacement->load(['collector:id,name,is_active', 'area:id,name', 'route:id,name,area_id', 'replaces.collector:id,name']);
        $this->notifier->assignmentReplaced($replacement);

        return $this->successResponse($replacement, 'Replacement assignment created successfully.', 201);
    }

    public function cancel($id)
    {
        $assignment = $this->branchAssignment($id);

        if ($assignment->status === 'cancelled') {
            throw ValidationException::withMessages(['status' => 'This assignment is already cancelled.']);
        }

        $assignment->update(['status' => 'cancelled', 'updated_by' => auth()->id()]);
        $assignment->load(['collector:id,name,is_active', 'area:id,name', 'route:id,name,area_id']);
        $this->notifier->assignmentCancelled($assignment);

        return $this->successResponse($assignment, 'Assignment cancelled successfully.');
    }

    private function validatePayload(Request $request, string $bc, ?CollectorAssignment $model = null, bool $requireCollector = false): array
    {
        $validated = $request->validate([
            'collector_id' => [
                $requireCollector || ! $model ? 'required' : 'sometimes', 'integer',
                Rule::exists('collectors', 'id')->where('BC', $bc)->where('is_active', true),
            ],
            'scope' => ['required', Rule::in(['area', 'route'])],
            'area_id' => ['required', 'integer', Rule::exists('m_areas', 'id')->where('BC', $bc)],
            'route_id' => [
                'required_if:scope,route', 'nullable', 'integer',
                Rule::exists('m_routes', 'id')->where('BC', $bc)->where('area_id', $request->input('area_id')),
            ],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'weekdays' => ['nullable', 'array'],
            'weekdays.*' => ['integer', 'between:0,6'],
            'notes' => ['nullable', 'string'],
        ]);

        if ($validated['scope'] === 'area') {
            $validated['route_id'] = null;
        }

        return $validated;
    }

    private function branchAssignment($id): CollectorAssignment
    {
        return CollectorAssignment::whereKey($id)
            ->where('BC', auth()->user()->BC)
            ->firstOrFail();
    }
}
