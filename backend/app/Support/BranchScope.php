<?php

namespace App\Support;

use App\Models\BranchDel;
use App\Models\User;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Which branches a read-only screen (report, dashboard, statement, list) shows.
 *
 * The request may carry `branches`: "all", a comma list ("HQ,BR2") or an array (branches[]=HQ).
 * Without it the screen shows the user's active branch, as before. Looking beyond the active
 * branch needs the `branch-view-all` permission, and only branches the user may use are allowed.
 * Writes never use this: they always act in the active branch.
 */
class BranchScope
{
    public const PERMISSION = 'branch-view-all';

    /** @return array<int, string> branch codes, sorted, never empty */
    public static function codes(Request $request, ?User $user = null): array
    {
        $user ??= $request->user();
        $requested = self::requested($request);
        if ($requested === null) {
            return [$user->BC];
        }

        $allowed = self::allowed($user);
        $codes = $requested === ['all'] ? $allowed : array_values(array_unique($requested));
        if ($codes === [$user->BC]) {
            return $codes;
        }
        if (! self::canViewOthers($user)) {
            throw new HttpException(403, 'You do not have permission to view other branches.');
        }
        $outside = array_diff($codes, $allowed);
        if ($outside !== []) {
            throw new HttpException(403, 'You do not have access to branch '.implode(', ', $outside).'.');
        }
        sort($codes);

        return $codes === [] ? [$user->BC] : $codes;
    }

    /** Whether the request asks for more than the active branch. */
    public static function isMulti(Request $request): bool
    {
        return count(self::codes($request)) > 1;
    }

    /** "All branches", or the codes, for print headers and exports. */
    public static function label(Request $request): string
    {
        $codes = self::codes($request);
        $all = self::allowed($request->user());
        if (count($codes) > 1 && $codes === $all) {
            return 'All branches';
        }

        return implode(', ', $codes);
    }

    public static function canViewOthers(User $user): bool
    {
        return $user->canAccessModule(self::PERMISSION, 'can_read');
    }

    /** May this user read a record of the given branch (read-only views of other branches)? */
    public static function canRead(User $user, string $branch): bool
    {
        return $branch === $user->BC
            || (self::canViewOthers($user) && in_array($branch, self::allowed($user), true));
    }

    /**
     * Branches whose records this user may open read-only: every branch they may use with the
     * permission, otherwise only the active branch.
     *
     * @return array<int, string>
     */
    public static function readable(User $user): array
    {
        return self::canViewOthers($user) ? self::allowed($user) : [$user->BC];
    }

    /** @return array<int, string> active branches the user may look at, sorted */
    public static function allowed(User $user): array
    {
        $codes = collect($user->availableBranches())->pluck('bccode')->push($user->BC)->unique()->sort()->values()->all();

        return $codes;
    }

    /** @return array<string, string> code => branch name */
    public static function names(): array
    {
        return BranchDel::query()->pluck('name', 'bccode')->all();
    }

    /** @return array<int, string>|null */
    private static function requested(Request $request): ?array
    {
        $value = $request->query('branches', $request->input('branches'));
        if ($value === null || $value === '' || $value === []) {
            return null;
        }
        $values = is_array($value) ? $value : explode(',', (string) $value);
        $values = array_values(array_filter(array_map(fn ($code) => trim((string) $code), $values), fn ($code) => $code !== ''));
        if ($values === []) {
            return null;
        }

        return in_array('all', array_map('strtolower', $values), true) ? ['all'] : $values;
    }
}
