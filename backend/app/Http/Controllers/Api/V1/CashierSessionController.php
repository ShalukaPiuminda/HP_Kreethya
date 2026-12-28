<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\CashierSession;
use App\Services\CashierSessionService;
use Illuminate\Http\Request;

class CashierSessionController extends BaseController
{
    public function __construct(private readonly CashierSessionService $sessions)
    {
    }

    /** The signed-in user's open session, or what they must accept to open one. */
    public function current(Request $request)
    {
        return $this->successResponse($this->sessions->current($request->user()));
    }

    public function open(Request $request)
    {
        $validated = $request->validate([
            'opening_float_counted' => ['required', 'numeric', 'min:0'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        $session = $this->sessions->open(
            $request->user(),
            (float) $validated['opening_float_counted'],
            $validated['notes'] ?? null,
        );

        return $this->successResponse($this->sessions->present($session), 'Cashier session opened.', 201);
    }

    public function close(Request $request, int $id)
    {
        $validated = $request->validate([
            'counted_cash' => ['required', 'numeric', 'min:0'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        $session = $this->find($request, $id);
        $closed = $this->sessions->close($session, $request->user(), (float) $validated['counted_cash'], $validated['notes'] ?? null);

        return $this->successResponse($this->sessions->present($closed), 'Cashier session closed. The cash is ready to hand over.');
    }

    public function index(Request $request)
    {
        $validated = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'user_id' => ['nullable', 'integer'],
            'status' => ['nullable', 'in:open,closed'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);
        $user = $request->user();

        $query = CashierSession::query()
            ->forBranch($user->BC)
            ->with(['user', 'closedByUser'])
            ->when($validated['from'] ?? null, fn ($q, $from) => $q->whereDateIndexed('business_date', '>=', $from))
            ->when($validated['to'] ?? null, fn ($q, $to) => $q->whereDateIndexed('business_date', '<=', $to))
            ->when($validated['user_id'] ?? null, fn ($q, $id) => $q->where('user_id', $id))
            ->when($validated['status'] ?? null, fn ($q, $status) => $q->where('status', $status))
            ->orderByDesc('opened_at')
            ->orderByDesc('id');

        // Cashiers see only their own sessions; managers (can_update) see the whole branch.
        if (! $user->canAccessModule(CashierSessionService::MODULE, 'can_update')) {
            $query->where('user_id', $user->id);
        }

        $page = $query->paginate((int) ($validated['per_page'] ?? 25));
        $page->getCollection()->transform(fn (CashierSession $session) => $session->status === CashierSession::OPEN
            ? $this->sessions->present($session)
            : $session->toArray());

        return $this->paginatedResponse($page);
    }

    public function show(Request $request, int $id)
    {
        return $this->successResponse($this->sessions->present($this->find($request, $id)));
    }

    private function find(Request $request, int $id): CashierSession
    {
        $user = $request->user();
        $session = CashierSession::query()->forBranch($user->BC)->findOrFail($id);

        if ((int) $session->user_id !== (int) $user->id && ! $user->canAccessModule(CashierSessionService::MODULE, 'can_update')) {
            abort(404);
        }

        return $session;
    }
}
