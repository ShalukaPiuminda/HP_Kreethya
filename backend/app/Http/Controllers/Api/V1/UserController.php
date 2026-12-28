<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\User;
use App\Models\UserBranch;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class UserController extends BaseController
{
    public function index()
    {
        $page = User::with(['role', 'branchAccess'])
            ->visibleToClients()
            ->withBranchAccess(auth()->user()->BC)
            ->orderBy('username')
            ->paginate(50);

        $page->getCollection()->transform(fn (User $user) => $this->present($user));

        return $this->paginatedResponse($page, 'Users retrieved successfully.');
    }

    public function show($id)
    {
        $user = $this->branchUser($id);

        return $this->successResponse(
            $this->present($user->load(['role', 'branchAccess'])),
            'User retrieved successfully.'
        );
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'username' => ['required', 'string', 'max:50', 'unique:users,username'],
            'email' => ['required', 'email', 'max:100', 'unique:users,email'],
            'password' => ['required', 'string', 'min:8'],
            'role_id' => ['required', 'exists:roles,id'],
            'branches' => ['sometimes', 'array', 'min:1'],
            'branches.*' => ['string', 'max:10', 'distinct'],
        ]);

        $branches = $this->assignableBranches($validated['branches'] ?? [auth()->user()->BC]);
        unset($validated['branches']);

        $validated['email'] = mb_strtolower(trim($validated['email']));
        // The new user starts in the creator's branch when they may work there, else in their first branch.
        $validated['BC'] = in_array(auth()->user()->BC, $branches, true) ? auth()->user()->BC : $branches[0];

        $user = DB::transaction(function () use ($validated, $branches) {
            $user = User::create($validated);
            $this->syncBranches($user, $branches);

            return $user;
        });

        return $this->successResponse(
            $this->present($user->load(['role', 'branchAccess'])),
            'User created successfully.',
            201
        );
    }

    public function update(Request $request, $id)
    {
        $user = $this->branchUser($id);
        $validated = $request->validate([
            'username' => [
                'sometimes',
                'string',
                'max:50',
                Rule::unique('users', 'username')->ignore($user->id),
            ],
            'email' => [
                'sometimes',
                'email',
                'max:100',
                Rule::unique('users', 'email')->ignore($user->id),
            ],
            'password' => ['sometimes', 'string', 'min:8'],
            'role_id' => ['sometimes', 'exists:roles,id'],
            'branches' => ['sometimes', 'array', 'min:1'],
            'branches.*' => ['string', 'max:10', 'distinct'],
        ]);

        if (isset($validated['email'])) {
            $validated['email'] = mb_strtolower(trim($validated['email']));
        }

        $branches = null;
        if (array_key_exists('branches', $validated)) {
            $branches = $this->assignableBranches($validated['branches'], $user);
            unset($validated['branches']);

            // Removing a user's active branch moves them to one they still have.
            if (! in_array($user->BC, $branches, true)) {
                $validated['BC'] = $branches[0];
            }
        }

        DB::transaction(function () use ($user, $validated, $branches) {
            if (array_key_exists('BC', $validated)) {
                $user->forceFill(['BC' => $validated['BC']]);
                unset($validated['BC']);
            }
            $user->fill($validated)->save();

            if ($branches !== null) {
                $this->syncBranches($user, $branches);
            }
        });

        return $this->successResponse(
            $this->present($user->load(['role', 'branchAccess'])),
            'User updated successfully.'
        );
    }

    public function destroy($id)
    {
        $user = $this->branchUser($id);

        if ($user->is(auth()->user())) {
            return $this->errorResponse('You cannot delete your own account.', 422);
        }

        $user->tokens()->delete();
        $user->delete();

        return $this->successResponse(null, 'User deleted successfully.');
    }

    private function branchUser($id): User
    {
        return User::whereKey($id)
            ->visibleToClients()
            ->withBranchAccess(auth()->user()->BC)
            ->firstOrFail();
    }

    /**
     * Branch codes the signed-in user may grant: their own branches (any branch for a super admin).
     * When editing, branches the target already has but the editor cannot see are kept.
     *
     * @param  array<int, string>  $requested
     * @return array<int, string>
     */
    private function assignableBranches(array $requested, ?User $target = null): array
    {
        $editor = auth()->user();
        $requested = array_values(array_unique(array_map('strval', $requested)));

        $known = DB::table('branch_dels')->whereIn('bccode', $requested)->pluck('bccode')->all();
        $grantable = $editor->isSuperAdmin() ? $known : array_values(array_intersect($known, $editor->branchCodes()));
        // The editor's own branch is always grantable, even without a branch record.
        if (in_array($editor->BC, $requested, true) && ! in_array($editor->BC, $grantable, true)) {
            $grantable[] = $editor->BC;
        }

        $refused = array_values(array_diff($requested, $grantable));
        if ($refused !== []) {
            throw ValidationException::withMessages([
                'branches' => ['You cannot assign these branches: '.implode(', ', $refused).'.'],
            ]);
        }

        if ($target && ! $editor->isSuperAdmin()) {
            $hidden = array_diff($target->branchCodes(), $editor->branchCodes());
            $requested = array_values(array_unique([...$requested, ...$hidden]));
        }

        return $requested;
    }

    /**
     * @param  array<int, string>  $branches
     */
    private function syncBranches(User $user, array $branches): void
    {
        UserBranch::query()->where('user_id', $user->id)->whereNotIn('BC', $branches)->delete();
        $existing = UserBranch::query()->where('user_id', $user->id)->pluck('BC')->all();

        foreach (array_diff($branches, $existing) as $bc) {
            UserBranch::create(['user_id' => $user->id, 'BC' => $bc]);
        }

        $user->unsetRelation('branchAccess');
    }

    private function present(User $user): array
    {
        $data = $user->toArray();
        unset($data['branch_access']);
        $data['branches'] = $user->branchCodes();

        return $data;
    }
}
