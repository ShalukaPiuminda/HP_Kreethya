<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * The web app signs in with an httpOnly session cookie; the mobile app keeps bearer tokens.
 */
class SpaCookieAuthTest extends TestCase
{
    use RefreshDatabase;

    private const WEB_ORIGIN = 'https://hp.example.test';

    private User $user;

    protected function setUp(): void
    {
        parent::setUp();

        config(['sanctum.stateful' => ['hp.example.test']]);

        $role = Role::create(['name' => 'Manager', 'description' => 'Branch manager']);
        $this->user = User::create([
            'username' => 'manager',
            'email' => 'manager@erp.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
    }

    private function fromWebApp(): static
    {
        return $this->withHeaders(['Origin' => self::WEB_ORIGIN, 'Referer' => self::WEB_ORIGIN.'/login']);
    }

    public function test_web_login_uses_a_session_cookie_and_returns_no_token(): void
    {
        $response = $this->fromWebApp()->postJson('/api/v1/login', [
            'login' => 'manager',
            'password' => 'password',
        ])->assertOk()
            ->assertJsonPath('data.user.username', 'manager')
            ->assertJsonMissingPath('data.token');

        $this->assertAuthenticatedAs($this->user, 'web');
        $this->assertDatabaseCount('personal_access_tokens', 0);

        $sessionCookie = collect($response->headers->getCookies())
            ->first(fn ($cookie) => $cookie->getName() === config('session.cookie'));
        $this->assertNotNull($sessionCookie);
        $this->assertTrue($sessionCookie->isHttpOnly());
    }

    public function test_web_session_authenticates_api_requests(): void
    {
        $this->fromWebApp()->postJson('/api/v1/login', ['login' => 'manager', 'password' => 'password'])->assertOk();

        $this->fromWebApp()->getJson('/api/v1/user')
            ->assertOk()
            ->assertJsonPath('data.username', 'manager');
    }

    public function test_web_logout_ends_the_session(): void
    {
        $this->fromWebApp()->postJson('/api/v1/login', ['login' => 'manager', 'password' => 'password'])->assertOk();

        $this->fromWebApp()->postJson('/api/v1/logout')->assertOk();

        $this->assertGuest('web');
    }

    public function test_mobile_login_still_gets_a_bearer_token(): void
    {
        $token = $this->postJson('/api/v1/login', [
            'login' => 'manager',
            'password' => 'password',
            'device_name' => 'hp-admin-app',
        ])->assertOk()
            ->assertJsonPath('data.token_type', 'Bearer')
            ->json('data.token');

        $this->assertDatabaseCount('personal_access_tokens', 1);
        $this->assertGuest('web');

        $this->withToken($token)->getJson('/api/v1/user')->assertOk();

        $this->withToken($token)->postJson('/api/v1/logout')->assertOk();
        $this->assertDatabaseCount('personal_access_tokens', 0);
    }

    public function test_csrf_cookie_route_is_served_under_api(): void
    {
        $this->fromWebApp()->get('/api/sanctum/csrf-cookie')
            ->assertNoContent()
            ->assertCookie('XSRF-TOKEN');
    }
}
