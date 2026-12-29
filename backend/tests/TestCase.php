<?php

namespace Tests;

use App\Models\SystemFeature;
use App\Support\Features;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    /** Switch developer features on for this test (they all default to off). */
    protected function enableFeatures(string ...$keys): void
    {
        foreach ($keys as $key) {
            SystemFeature::query()->updateOrCreate(['key' => $key], ['enabled' => true, 'enabled_at' => now()]);
        }
        Features::forget();
    }

    protected function disableFeatures(string ...$keys): void
    {
        SystemFeature::query()->whereIn('key', $keys)->update(['enabled' => false]);
        Features::forget();
    }
}
