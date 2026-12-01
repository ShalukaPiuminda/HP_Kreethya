<?php

namespace App\Http\Controllers\Api\V1\Recovery;

use App\Http\Controllers\Api\V1\BaseController;
use App\Models\DeviceToken;
use Illuminate\Http\Request;

class RecoveryDeviceController extends BaseController
{
    public function store(Request $request)
    {
        $data = $request->validate([
            'token' => ['required', 'string', 'max:100'],
            'platform' => ['required', 'in:android,ios'],
        ]);
        DeviceToken::updateOrCreate(['expo_push_token' => $data['token']], [
            'user_id' => $request->user()->id, 'platform' => $data['platform'], 'app' => 'recovery',
        ]);
        return $this->successResponse(null, 'Device token registered.');
    }

    public function destroy(Request $request)
    {
        $data = $request->validate(['token' => ['required', 'string', 'max:100']]);
        DeviceToken::where('user_id', $request->user()->id)->where('app', 'recovery')
            ->where('expo_push_token', $data['token'])->delete();
        return $this->successResponse(null, 'Device token removed.');
    }
}
