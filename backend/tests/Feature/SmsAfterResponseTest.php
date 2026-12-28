<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\SmsLog;
use App\Models\User;
use App\Services\Sms\SmsService;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Bulk and payment SMS are handed to the gateway after the response is sent,
 * so the request never waits on the SMS provider.
 */
class SmsAfterResponseTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'services.notifylk.url' => 'https://sms.test/send',
            'services.notifylk.user_id' => 'u',
            'services.notifylk.api_key' => 'k',
            'services.notifylk.sender_id' => 'SHOP',
        ]);
        $this->enableFeatures(Features::SMS);

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        Sanctum::actingAs(User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]));
    }

    public function test_custom_sms_is_sent_after_the_response_and_logged(): void
    {
        Http::fake(['sms.test/*' => Http::response(['status' => 'success'])]);

        $this->postJson('/api/v1/sms/custom', [
            'message' => 'Hello {customer_name}',
            'phones' => ['0771234567', 'not-a-phone'],
        ])
            ->assertOk()
            ->assertJsonPath('data.queued', 1)
            ->assertJsonPath('data.skipped', 1)
            ->assertJsonPath('message', 'Custom SMS: 1 being sent, 0 sent, 0 failed, 1 skipped (invalid number). Results appear in the SMS log.');

        // The test client terminates the app like PHP-FPM does, which runs the deferred send.
        Http::assertSentCount(1);
        $this->assertSame(1, SmsLog::query()->where('status', 'sent')->count());
        $this->assertSame(1, SmsLog::query()->where('status', 'skipped')->count());
    }

    public function test_outside_a_request_the_sms_is_sent_immediately(): void
    {
        Http::fake(['sms.test/*' => Http::response(['status' => 'success'])]);

        $status = app(SmsService::class)->sendAfterResponse('custom', '0771234567', 'Hi', ['BC' => 'HQ']);

        $this->assertSame('sent', $status);
        Http::assertSentCount(1);
    }
}
