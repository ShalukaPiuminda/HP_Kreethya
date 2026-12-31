<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\DeviceToken;
use Illuminate\Http\Request;

/**
 * Registers/unregisters Expo push tokens for the authenticated user's device.
 */
class DeviceTokenController extends BaseController
{
    public function store(Request $request)
    {
        $validated = $request->validate([
            'expo_push_token' => ['required', 'string', 'max:100'],
            'platform' => ['required', 'string', 'in:ios,android'],
        ]);

        $token = DeviceToken::updateOrCreate(
            ['expo_push_token' => $validated['expo_push_token']],
            ['user_id' => $request->user()->id, 'platform' => $validated['platform'], 'app' => 'admin']
        );

        return $this->successResponse($token, 'Device token registered.');
    }

    public function destroy(Request $request)
    {
        $validated = $request->validate([
            'expo_push_token' => ['required', 'string', 'max:100'],
        ]);

        DeviceToken::where('user_id', $request->user()->id)
            ->where('expo_push_token', $validated['expo_push_token'])
            ->delete();

        return $this->successResponse(null, 'Device token removed.');
    }
}
