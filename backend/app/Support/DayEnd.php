<?php

namespace App\Support;

use App\Models\DayEndBalance;
use App\Models\User;
use Illuminate\Validation\ValidationException;

/**
 * Day-end lock. A date is closed once a day_end_balances row exists on or after it;
 * changing a closed day's records needs an explicit Super Admin override.
 */
final class DayEnd
{
    public static function isClosed(string $branchCode, string $date): bool
    {
        return DayEndBalance::query()
            ->where('BC', $branchCode)
            ->whereDateIndexed('close_date', '>=', $date)
            ->exists();
    }

    public static function closedMessage(string $date): string
    {
        return "Day-end for {$date} is already closed. Only a Super Admin can override this.";
    }

    /** @return bool true when a Super Admin override was used */
    public static function assertOpenOrOverride(string $date, User $user, bool $override): bool
    {
        if (! self::isClosed($user->BC, $date)) {
            return false;
        }
        if ($override && $user->isSuperAdmin()) {
            return true;
        }

        throw ValidationException::withMessages(['day_closed' => self::closedMessage($date)]);
    }
}
