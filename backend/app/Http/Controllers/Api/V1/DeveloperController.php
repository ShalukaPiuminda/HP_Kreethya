<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\SystemFeature;
use App\Rules\SriLankanPhone;
use App\Services\Sms\SmsService;
use App\Support\Features;
use App\Support\PrintSettings;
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
            'description' => Features::DESCRIPTIONS[$key] ?? null,
            'premium' => in_array($key, Features::PREMIUM, true),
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
        abort_unless(array_key_exists($key, Features::ALL) || $key === Features::HP_EXTRAS, 404);
        $validated = $request->validate(['enabled' => ['required', 'boolean']]);

        $feature = SystemFeature::firstOrCreate(['key' => $key]);
        $feature->enabled = $validated['enabled'];
        $feature->enabled_at = $validated['enabled'] ? now() : null;
        $feature->enabled_by = $request->user()->username;
        $feature->save();
        Features::forget();

        $label = Features::ALL[$key] ?? 'Hire Purchase Extras';

        return $this->successResponse(
            $feature,
            $label.($validated['enabled'] ? ' enabled.' : ' disabled.')
        );
    }

    /** Paper size per document, read by every print page. */
    public function printSettings()
    {
        return $this->successResponse(array_values(PrintSettings::all()));
    }

    public function updatePrintSettings(Request $request)
    {
        $validated = $request->validate([
            'documents' => ['required', 'array'],
            'documents.*' => ['array'],
            'documents.*.width_mm' => ['nullable', 'numeric', 'min:30', 'max:1000'],
            // 0 = continuous roll (height follows the content)
            'documents.*.height_mm' => ['nullable', 'numeric', 'min:0', 'max:2000'],
            'documents.*.margin_y_mm' => ['nullable', 'numeric', 'min:0', 'max:50'],
            'documents.*.margin_x_mm' => ['nullable', 'numeric', 'min:0', 'max:50'],
        ]);

        $unknown = array_diff(array_keys($validated['documents']), array_keys(PrintSettings::DEFAULTS));
        if ($unknown !== []) {
            return $this->errorResponse('Unknown document: '.implode(', ', $unknown), 422);
        }

        foreach ($validated['documents'] as $doc => $fields) {
            $height = $fields['height_mm'] ?? null;
            if ($height !== null && (float) $height > 0 && (float) $height < 30) {
                return $this->errorResponse("Paper height for {$doc} must be 0 (continuous) or at least 30 mm.", 422);
            }
        }

        return $this->successResponse(
            array_values(PrintSettings::save($validated['documents'], $request->user()->username)),
            'Print settings saved.'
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
            'phone' => ['required', 'string', 'max:20', SriLankanPhone::mobile()],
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
