<?php

use Laravel\Sanctum\Sanctum;

return [
    /*
     * Browser apps that log in with a session cookie (httpOnly, unreadable by JavaScript)
     * instead of a bearer token. A request counts as coming from the browser app when its
     * Origin/Referer is one of these hosts (with port), or is this API's own host, which
     * covers production where the frontend and API share one domain (e.g. /api).
     * Clients that send no Origin/Referer, like the mobile app, keep using bearer tokens.
     */
    'stateful' => array_values(array_filter(array_map('trim', array_merge(
        explode(',', (string) env('SANCTUM_STATEFUL_DOMAINS', 'localhost:3001,127.0.0.1:3001')),
        [Sanctum::$currentRequestHostPlaceholder]
    )))),
    'guard' => ['web'],
    // Minutes before an API token stops working (default 7 days). The user must then sign in again.
    // Browser logins use the session instead, which ends after SESSION_LIFETIME minutes idle.
    'expiration' => (int) env('SANCTUM_EXPIRATION', 10080) ?: null,
    'token_prefix' => env('SANCTUM_TOKEN_PREFIX', ''),
    // Under /api so it reaches Laravel through the same proxy rule as the API (GET /api/sanctum/csrf-cookie).
    'prefix' => 'api/sanctum',
    'middleware' => [
        'authenticate_session' => Laravel\Sanctum\Http\Middleware\AuthenticateSession::class,
        'encrypt_cookies' => Illuminate\Cookie\Middleware\EncryptCookies::class,
        'validate_csrf_token' => Illuminate\Foundation\Http\Middleware\ValidateCsrfToken::class,
    ],
];
