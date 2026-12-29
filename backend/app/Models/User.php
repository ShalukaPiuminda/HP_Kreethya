<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use \App\Models\Concerns\LogsActivity;

    /** @use HasFactory<\Database\Factories\UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    /**
     * The attributes that are mass assignable.
     *
     * @var list<string>
     */
    protected $fillable = [
        'username',
        'email',
        'password',
        'role_id',
        'collector_id',
        'BC',
    ];

    /**
     * The attributes that should be hidden for serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'password',
        'remember_token',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'is_developer' => 'boolean',
        ];
    }

    /**
     * Get the role that owns the user.
     */
    public function role()
    {
        return $this->belongsTo(Role::class, 'role_id');
    }

    public function collector()
    {
        return $this->belongsTo(Collector::class, 'collector_id');
    }

    public function isSuperAdmin(): bool
    {
        if (!$this->relationLoaded('role')) {
            $this->load('role');
        }

        return $this->role?->name === Role::SUPER_ADMIN;
    }

    /**
     * Whether this user's role grants the given action on a permission module.
     * Same rule as the role.permission middleware: super admins can do everything.
     */
    public function canAccessModule(string $module, string $action = 'can_read'): bool
    {
        if ($this->isSuperAdmin()) {
            return true;
        }

        return ! empty(RolePermission::cachedForRole($this->role_id)[$module][$action] ?? null);
    }

    /**
     * The hidden vendor account that switches paid features on and off.
     */
    public function isDeveloper(): bool
    {
        return (bool) $this->is_developer;
    }

    /**
     * Hide the developer account from client user lists.
     */
    public function scopeVisibleToClients($query)
    {
        return $query->where('is_developer', false);
    }

    /**
     * Scope a query to only include users whose active branch is the given one.
     */
    public function scopeBranch($query, $bc)
    {
        return $query->where('BC', $bc);
    }

    /**
     * Branch codes this user may work in. users.BC is the active one of these.
     */
    public function branchAccess()
    {
        return $this->hasMany(UserBranch::class);
    }

    /**
     * Scope to users who may work in the given branch (active there or not).
     */
    public function scopeWithBranchAccess($query, string $bc)
    {
        return $query->where(function ($inner) use ($bc) {
            $inner->where('BC', $bc)
                ->orWhereHas('branchAccess', fn ($access) => $access->where('BC', $bc));
        });
    }

    /**
     * @return array<int, string>
     */
    public function branchCodes(): array
    {
        $codes = $this->relationLoaded('branchAccess')
            ? $this->branchAccess->pluck('BC')->all()
            : $this->branchAccess()->pluck('BC')->all();

        // A super admin may work in every branch, including ones created before branch access existed.
        if ($this->isSuperAdmin()) {
            $codes = array_merge($codes, BranchDel::query()->pluck('bccode')->all());
        }

        // A user created before branch access existed can always use their own branch.
        if ($this->BC && ! in_array($this->BC, $codes, true)) {
            $codes[] = $this->BC;
        }

        return array_values(array_unique($codes));
    }

    public function canAccessBranch(string $bc): bool
    {
        return in_array($bc, $this->branchCodes(), true);
    }

    /**
     * Active branches this user may switch to, for the branch switcher.
     *
     * @return array<int, array{bccode: string, name: string}>
     */
    public function availableBranches(): array
    {
        $codes = $this->branchCodes();
        $branches = BranchDel::query()->whereIn('bccode', $codes)->get(['bccode', 'name', 'is_active'])->keyBy('bccode');

        // A code with no branch record (older installs, tests) stays usable rather than locking the user out.
        return collect($codes)
            ->filter(fn (string $code) => ! $branches->has($code) || $branches[$code]->is_active !== false)
            ->sort()
            ->map(fn (string $code) => ['bccode' => $code, 'name' => $branches[$code]->name ?? $code])
            ->values()
            ->all();
    }
}
