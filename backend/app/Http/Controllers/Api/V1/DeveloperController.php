<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\SystemFeature;
use App\Services\Sms\SmsService;
use App\Support\Features;
use Illuminate\Http\Request;

/**
 * Vendor-only controls: switch paid features on/off and configure SMS.
 */
class DeveloperController extends BaseController
{
    public function __construct(private readonly SmsService $sms)
    {
    }

    /**
     * Enabled state for every logged-in user, so the UI can show lock badges.
     */
    public function enabledFeatures()
    {
        return $this->successResponse(Features::all() + [
            'sms_setup' => Features::smsSetupVisible(),
        ]);
    }

    public function features()
    {
        $stored = SystemFeature::query()->get()->keyBy('key');

        return $this->successResponse(collect(Features::ALL)->map(fn ($label, $key) => [
            'key' => $key,
            'label' => $label,
            'enabled' => (bool) ($stored[$key]->enabled ?? false),
            'enabled_at' => $stored[$key]->enabled_at ?? null,
            'enabled_by' => $stored[$key]->enabled_by ?? null,
            'client_setup' => $key === Features::SMS
                ? (bool) (Features::settings(Features::SMS)[Features::SMS_CLIENT_SETUP] ?? false)
                : null,
        ])->values());
    }

    /**
     * Let client users (with sms update permission) open the SMS setup page.
     */
    public function updateSmsClientSetup(Request $request)
    {
        $validated = $request->validate(['enabled' => ['required', 'boolean']]);
        $this->sms->setClientSetup($validated['enabled']);

        return $this->successResponse(
            ['client_setup' => $validated['enabled']],
            $validated['enabled'] ? 'SMS setup is now visible to users.' : 'SMS setup is hidden from users.'
        );
    }

    public function updateFeature(Request $request, string $key)
    {
        abort_unless(array_key_exists($key, Features::ALL), 404);
        $validated = $request->validate(['enabled' => ['required', 'boolean']]);

        $feature = SystemFeature::firstOrCreate(['key' => $key]);
        $feature->enabled = $validated['enabled'];
        $feature->enabled_at = $validated['enabled'] ? now() : null;
        $feature->enabled_by = $request->user()->username;
        $feature->save();
        Features::forget();

        return $this->successResponse(
            $feature,
            Features::ALL[$key].($validated['enabled'] ? ' enabled.' : ' disabled.')
        );
    }

    public function smsSettings()
    {
        return $this->successResponse([
            'settings' => $this->sms->settings(),
            'placeholders' => SmsService::PLACEHOLDERS,
            'gateway_configured' => $this->sms->isConfigured(),
        ]);
    }

    public function updateSmsSettings(Request $request)
    {
        $validated = SmsService::normaliseInput($request->validate(SmsService::validationRules()));

        return $this->successResponse($this->sms->saveSettings($validated), 'SMS settings saved.');
    }

    public function testSms(Request $request)
    {
        $validated = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'message' => ['required', 'string', 'max:480'],
        ]);

        $status = $this->sms->send('test', $validated['phone'], $validated['message'], [], $request->user(), true);

        return $status === 'sent'
            ? $this->successResponse(['status' => $status], 'Test SMS sent.')
            : $this->errorResponse(
                $status === 'skipped' ? 'Invalid phone number.' : 'Test SMS failed. Check the SMS log response for the gateway error.',
                422
            );
    }
}
