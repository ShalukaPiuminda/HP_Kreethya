<?php

namespace App\Http\Controllers\Api\V1\Auth;

use App\Http\Controllers\Controller;
use App\Models\DeviceToken;
use App\Models\User;
use App\Services\CashierSessionService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\PersonalAccessToken;
use Illuminate\Validation\ValidationException;

class AuthController extends Controller
{
    public function login(Request $request)
    {
        $credentials = $request->validate([
            'login' => ['required_without:email', 'nullable', 'string', 'max:100'],
            'email' => ['required_without:login', 'nullable', 'string', 'max:100'],
            'password' => ['required', 'string'],
            'device_name' => ['nullable', 'string', 'max:100'],
        ]);

        // "login" accepts a username or an email address; "email" is kept for older clients.
        $login = mb_strtolower(trim($credentials['login'] ?? $credentials['email']));
        $user = User::with('role.permissions')
            ->where(function ($query) use ($login) {
                $query->whereRaw('LOWER(email) = ?', [$login])
                    ->orWhereRaw('LOWER(username) = ?', [$login]);
            })
            ->first();

        if (!$user || !Hash::check($credentials['password'], $user->password)) {
            throw ValidationException::withMessages([
                'login' => ['The provided credentials are incorrect.'],
            ]);
        }

        if (!$user->role) {
            return response()->json([
                'success' => false,
                'message' => 'This account has no role assigned. Contact an administrator.',
            ], 403);
        }

        if ($user->collector_id && $user->collector && !$user->collector->is_active) {
            return response()->json([
                'success' => false,
                'message' => 'This account is no longer active. Contact an administrator.',
            ], 403);
        }

        if (! $this->ensureActiveBranch($user)) {
            return response()->json([
                'success' => false,
                'message' => 'This account has no active branch assigned. Contact an administrator.',
            ], 403);
        }

        // Web app: a session only exists for requests from the browser frontend (see
        // config/sanctum.php). Sign in with an httpOnly cookie and hand out no token.
        if ($request->hasSession()) {
            Auth::guard('web')->login($user);
            $request->session()->regenerate();

            return response()->json([
                'success' => true,
                'message' => 'Login successful.',
                'data' => ['user' => $this->presentUser($user)],
            ]);
        }

        // Mobile app and other API clients: a bearer token.
        $token = $user->createToken(
            $credentials['device_name'] ?? 'erp-web'
        )->plainTextToken;

        return response()->json([
            'success' => true,
            'message' => 'Login successful.',
            'data' => [
                'user' => $this->presentUser($user),
                'token' => $token,
                'token_type' => 'Bearer',
            ],
        ]);
    }

    public function logout(Request $request)
    {
        $data = $request->validate(['expo_push_token' => ['sometimes', 'string', 'max:100']]);
        if (isset($data['expo_push_token'])) {
            DeviceToken::where('user_id', $request->user()->id)
                ->where('expo_push_token', $data['expo_push_token'])->delete();
        }

        $token = $request->user()->currentAccessToken();
        if ($token instanceof PersonalAccessToken) {
            $token->delete();
        }

        if ($request->hasSession()) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return response()->json([
            'success' => true,
            'message' => 'Logged out successfully.',
        ]);
    }

    public function user(Request $request)
    {
        return response()->json([
            'success' => true,
            'message' => 'Authenticated user retrieved successfully.',
            'data' => $this->presentUser($request->user()->load('role.permissions')),
        ]);
    }

    /**
     * Move the signed-in user to another of their branches. users.BC is the active branch,
     * so every branch-scoped screen follows the switch on its next request.
     */
    public function switchBranch(Request $request)
    {
        $validated = $request->validate([
            'bc' => ['required', 'string', 'max:10'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $target = $validated['bc'];

        if ($target === $user->BC) {
            return response()->json([
                'success' => true,
                'message' => 'You are already working in this branch.',
                'data' => $this->presentUser($user->load('role.permissions')),
            ]);
        }

        $allowed = collect($user->availableBranches())->pluck('bccode')->all();
        if (! in_array($target, $allowed, true)) {
            throw ValidationException::withMessages([
                'bc' => ['You do not have access to this branch, or it is inactive.'],
            ]);
        }

        // Cash taken in one branch must be counted and closed in that branch.
        if (CashierSessionService::currentFor($user)) {
            throw ValidationException::withMessages([
                'bc' => ['Close your open cashier session before switching branch.'],
            ]);
        }

        $user->forceFill(['BC' => $target])->save();

        return response()->json([
            'success' => true,
            'message' => 'Switched branch.',
            'data' => $this->presentUser($user->load('role.permissions')),
        ]);
    }

    /**
     * Keep the active branch one the user may still use; move them to another if not.
     */
    private function ensureActiveBranch(User $user): bool
    {
        $allowed = collect($user->availableBranches())->pluck('bccode');

        if ($allowed->contains($user->BC)) {
            return true;
        }

        if ($allowed->isEmpty()) {
            return false;
        }

        $user->forceFill(['BC' => $allowed->first()])->save();

        return true;
    }

    private function presentUser(User $user): array
    {
        return [
            ...$user->toArray(),
            'branches' => $user->availableBranches(),
            // May pick "All branches" or several branches on reports, dashboards, statements and lists.
            'can_view_all_branches' => \App\Support\BranchScope::canViewOthers($user),
        ];
    }
}
