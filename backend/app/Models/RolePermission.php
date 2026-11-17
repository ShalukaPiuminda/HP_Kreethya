<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Cache;

class RolePermission extends Model
{
    use \App\Models\Concerns\LogsActivity;

    /** Backstop expiry for manual DB edits; app writes clear the cache immediately. */
    private const CACHE_TTL_SECONDS = 300;

    protected $table = 'role_permissions';
    protected $fillable = ['role_id', 'module', 'can_create', 'can_read', 'can_update', 'can_delete', 'BC', 'UID'];

    protected $casts = [
        'can_create' => 'boolean',
        'can_read' => 'boolean',
        'can_update' => 'boolean',
        'can_delete' => 'boolean',
    ];

    protected static function booted(): void
    {
        $forget = fn (self $permission) => static::forgetCachedForRole($permission->role_id);
        static::saved($forget);
        static::deleted($forget);
    }

    public function role()
    {
        return $this->belongsTo(Role::class);
    }

    /**
     * Permissions of a role keyed by module, cached so the permission
     * middleware does not query the database on every API request.
     *
     * @return array<string, array{can_read: bool, can_create: bool, can_update: bool, can_delete: bool}>
     */
    public static function cachedForRole(?int $roleId): array
    {
        if (! $roleId) {
            return [];
        }

        return Cache::remember(static::cacheKey($roleId), self::CACHE_TTL_SECONDS, fn () => static::query()
            ->where('role_id', $roleId)
            ->get()
            ->mapWithKeys(fn (self $permission) => [$permission->module => [
                'can_read' => (bool) $permission->can_read,
                'can_create' => (bool) $permission->can_create,
                'can_update' => (bool) $permission->can_update,
                'can_delete' => (bool) $permission->can_delete,
            ]])
            ->all());
    }

    public static function forgetCachedForRole(?int $roleId): void
    {
        if ($roleId) {
            Cache::forget(static::cacheKey($roleId));
        }
    }

    private static function cacheKey(int $roleId): string
    {
        return "role_permissions:{$roleId}";
    }
}
