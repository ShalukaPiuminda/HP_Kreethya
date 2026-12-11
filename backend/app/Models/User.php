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
     * Scope a query to only include users of a given branch.
     */
    public function scopeBranch($query, $bc)
    {
        return $query->where('BC', $bc);
    }
}
