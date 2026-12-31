<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Collector;
use App\Models\THirePurchaseSum;
use App\Models\User;
use App\Services\Recovery\CollectorOffboardingService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Creates a collector's identity (name/phone) and their HP-Recovering login
 * (username/password/role) together in one step — collectors are a separate
 * concept from m_salesmen (the Sales module's invoice salesperson list).
 */
class CollectorController extends BaseController
{
    public function __construct(private readonly CollectorOffboardingService $offboarding)
    {
    }

    public function index()
    {
        // Same open-agreement scope as CollectorOffboardingService's transfer, so the
        // "Mark as left" modal's preview always matches what actually gets moved.
        $openAgreements = fn ($q) => $q->whereNotIn('status', ['completed', 'returned']);

        $collectors = Collector::with('user:id,username,email,role_id,collector_id', 'user.role:id,name', 'replacedBy:id,name')
            ->withCount(['exceptionAgreements as agreements_count' => $openAgreements])
            ->withSum(['exceptionAgreements as agreements_outstanding_total' => $openAgreements], 'outstanding_amount')
            ->where('BC', auth()->user()->BC)
            ->orderBy('name')
            ->get();

        return $this->successResponse($collectors, 'Collectors retrieved successfully.');
    }

    public function show($id)
    {
        $collector = $this->branchCollector($id);

        return $this->successResponse(
            $collector->load('user:id,username,email,role_id,collector_id', 'user.role:id,name'),
            'Collector retrieved successfully.'
        );
    }

    public function store(Request $request)
    {
        $bc = auth()->user()->BC;
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'phone' => ['nullable', 'string', 'max:20'],
            'username' => ['required', 'string', 'max:50', 'unique:users,username'],
            'email' => ['required', 'email', 'max:100', 'unique:users,email'],
            'password' => ['required', 'string', 'min:8'],
            'role_id' => ['required', 'exists:roles,id'],
        ]);

        $collector = DB::transaction(function () use ($validated, $bc) {
            $collector = Collector::create([
                'name' => $validated['name'],
                'phone' => $validated['phone'] ?? null,
                'BC' => $bc,
            ]);

            User::create([
                'username' => $validated['username'],
                'email' => mb_strtolower(trim($validated['email'])),
                'password' => $validated['password'],
                'role_id' => $validated['role_id'],
                'collector_id' => $collector->id,
                'BC' => $bc,
            ]);

            return $collector;
        });

        return $this->successResponse(
            $collector->load('user:id,username,email,role_id,collector_id', 'user.role:id,name'),
            'Collector created successfully.',
            201
        );
    }

    public function update(Request $request, $id)
    {
        $collector = $this->branchCollector($id);
        $user = $collector->user;

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:100'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:20'],
            'username' => ['sometimes', 'string', 'max:50', Rule::unique('users', 'username')->ignore($user?->id)],
            'email' => ['sometimes', 'email', 'max:100', Rule::unique('users', 'email')->ignore($user?->id)],
            'password' => ['sometimes', 'string', 'min:8'],
            'role_id' => ['sometimes', 'exists:roles,id'],
        ]);

        DB::transaction(function () use ($validated, $collector, $user) {
            $collector->update(array_intersect_key($validated, array_flip(['name', 'phone'])));

            $userFields = array_intersect_key($validated, array_flip(['username', 'email', 'password', 'role_id']));
            if ($user && $userFields) {
                if (isset($userFields['email'])) {
                    $userFields['email'] = mb_strtolower(trim($userFields['email']));
                }
                $user->update($userFields);
            }
        });

        return $this->successResponse(
            $collector->refresh()->load('user:id,username,email,role_id,collector_id', 'user.role:id,name'),
            'Collector updated successfully.'
        );
    }

    public function destroy($id)
    {
        $collector = $this->branchCollector($id);

        DB::transaction(function () use ($collector) {
            if ($collector->user) {
                $collector->user->tokens()->delete();
                $collector->user->delete();
            }
            $collector->delete();
        });

        return $this->successResponse(null, 'Collector deleted successfully.');
    }

    /** Marks a collector as having left the company, handing everything they currently own (route/area assignments, exception-assigned agreements, and their collection target) to a replacement collector in one action. */
    public function offboard(Request $request, $id)
    {
        $bc = auth()->user()->BC;
        $old = $this->branchCollector($id);

        $validated = $request->validate([
            'replacement_collector_id' => [
                'required', 'integer',
                Rule::exists('collectors', 'id')->where('BC', $bc)->where('is_active', true),
            ],
            'reason' => ['nullable', 'string', 'max:255'],
        ]);

        if ((int) $validated['replacement_collector_id'] === $old->id) {
            throw ValidationException::withMessages(['replacement_collector_id' => 'Pick a different collector to take over.']);
        }

        if (! $old->is_active) {
            throw ValidationException::withMessages(['id' => "{$old->name} has already been marked as left."]);
        }

        $replacement = Collector::where('BC', $bc)->findOrFail($validated['replacement_collector_id']);

        $summary = $this->offboarding->offboard($old, $replacement, $validated['reason'] ?? null, $request->user());

        return $this->successResponse(
            $summary,
            "{$old->name} marked as left — handed over to {$replacement->name}."
        );
    }

    private function branchCollector($id): Collector
    {
        return Collector::whereKey($id)
            ->where('BC', auth()->user()->BC)
            ->firstOrFail();
    }
}
