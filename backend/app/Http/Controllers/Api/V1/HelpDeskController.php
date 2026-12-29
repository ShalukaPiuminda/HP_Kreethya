<?php

namespace App\Http\Controllers\Api\V1;

use App\Rules\SriLankanPhone;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

/**
 * Help desk: forwards support requests to the vendor's Task Manager and
 * reads back their progress. The Task Manager API key stays on the server
 * (config/services.php -> task_manager), never in the browser.
 */
class HelpDeskController extends BaseController
{
    /** Read calls to the external Task Manager must not hold a PHP worker for long. */
    private const READ_TIMEOUT_SECONDS = 5;

    /** Upload calls (attachments) get more time. */
    private const WRITE_TIMEOUT_SECONDS = 20;

    /** How long a failed read (Task Manager unreachable or erroring) is remembered. */
    private const FAILURE_CACHE_SECONDS = 30;

    private const META_CACHE_KEY = 'helpdesk:meta';

    private const REQUESTS_CACHE_KEY = 'helpdesk:requests';

    public function meta(): JsonResponse
    {
        return $this->cachedForward(
            self::META_CACHE_KEY,
            600,
            fn (PendingRequest $http) => $http->get($this->url('/integration/meta'))
        );
    }

    public function index(): JsonResponse
    {
        // The Task Manager is queried with one shared API key (no per-user
        // filter), so every user receives the same list: one shared cache.
        return $this->cachedForward(
            self::REQUESTS_CACHE_KEY,
            60,
            fn (PendingRequest $http) => $http->get($this->url('/integration/requests'))
        );
    }

    private function announcementFeed(): JsonResponse
    {
        $key = hash('sha256', $this->url('|').config('services.task_manager.key'));
        return $this->cachedForward('helpdesk:announcements:'.$key, 30,
            fn (PendingRequest $http) => $http->get($this->url('/integration/announcements')));
    }

    private function announcementSite(array $feed): string
    {
        return hash('sha256', $this->url('|').$feed['site_id']);
    }

    public function announcements(Request $request): JsonResponse
    {
        $response = $this->announcementFeed();
        if (! $response->isSuccessful()) {
            return $response;
        }
        $feed = $response->getData(true)['data'];
        $read = DB::table('announcement_reads')->where('user_id', $request->user()->id)
            ->where('site', $this->announcementSite($feed))->pluck('announcement_id')->flip();
        return $this->successResponse(collect($feed['items'])->map(fn ($item) => [
            ...$item, 'is_read' => $read->has($item['id']),
        ]));
    }

    public function readAnnouncement(Request $request, int $id): JsonResponse
    {
        $response = $this->announcementFeed();
        if (! $response->isSuccessful()) {
            return $response;
        }
        $feed = $response->getData(true)['data'];
        if (! collect($feed['items'])->contains('id', $id)) {
            return $this->errorResponse('Announcement not found.', 404);
        }
        DB::table('announcement_reads')->insertOrIgnore([
            'user_id' => $request->user()->id, 'site' => $this->announcementSite($feed), 'announcement_id' => $id,
        ]);
        return $this->successResponse(null);
    }

    public function show(int $id): JsonResponse
    {
        return $this->forward(fn (PendingRequest $http) => $http->get($this->url("/integration/requests/{$id}")));
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'title' => ['required', 'string', 'max:255'],
            'task_type' => ['required', 'string', 'max:50'],
            'priority' => ['nullable', 'string', 'max:20'],
            'description' => ['required', 'string', 'max:10000'],
            'requester_phone' => ['nullable', 'string', 'max:50', SriLankanPhone::any()],
            'page_url' => ['nullable', 'string', 'max:500'],
            'files' => ['nullable', 'array', 'max:5'],
            'files.*' => ['file', 'mimes:jpg,jpeg,png,gif,webp,pdf', 'max:10240'],
        ]);

        $user = $request->user();
        $payload = array_filter([
            ...collect($validated)->except('files')->all(),
            'requester_name' => $user->BC ? "{$user->username} ({$user->BC})" : $user->username,
            'requester_email' => $user->email,
        ], fn ($value) => $value !== null && $value !== '');

        $response = $this->forward(function (PendingRequest $http) use ($request, $payload) {
            foreach ($request->file('files', []) as $file) {
                $http->attach('files[]', $file->getContent(), $file->getClientOriginalName());
            }

            return $http->post($this->url('/integration/requests'), $payload);
        }, 201, self::WRITE_TIMEOUT_SECONDS);

        if ($response->isSuccessful()) {
            Cache::forget(self::REQUESTS_CACHE_KEY);
            Cache::forget(self::REQUESTS_CACHE_KEY.':failed');
        }

        return $response;
    }

    /**
     * Forward a read call. Successful responses are cached for $ttlSeconds;
     * a failure to reach the Task Manager (502) for FAILURE_CACHE_SECONDS.
     */
    private function cachedForward(string $key, int $ttlSeconds, callable $call): JsonResponse
    {
        $cached = Cache::get($key);
        if (is_array($cached)) {
            return $this->successResponse($cached['data'], $cached['message']);
        }

        // While the Task Manager is down, every open tab polls it. Remember the
        // failure briefly so those polls answer at once instead of each one
        // holding a PHP worker until the connect/read timeout.
        $failureKey = $key.':failed';
        $failure = Cache::get($failureKey);
        if (is_array($failure)) {
            return $this->errorResponse($failure['message'], $failure['status']);
        }

        $response = $this->forward($call);
        if ($response->getStatusCode() === 200) {
            $body = $response->getData(true);
            Cache::put($key, ['data' => $body['data'] ?? null, 'message' => $body['message'] ?? 'Success'], $ttlSeconds);
        } elseif ($response->getStatusCode() === 502) {
            $body = $response->getData(true);
            Cache::put($failureKey, [
                'message' => $body['message'] ?? 'Could not reach the help desk right now. Please try again shortly.',
                'status' => 502,
            ], self::FAILURE_CACHE_SECONDS);
        }

        return $response;
    }

    /**
     * Call the Task Manager and translate its response into this API's
     * { success, message, data } envelope.
     */
    private function forward(callable $call, int $successCode = 200, int $timeout = self::READ_TIMEOUT_SECONDS): JsonResponse
    {
        if (! config('services.task_manager.url') || ! config('services.task_manager.key')) {
            return $this->errorResponse('The help desk is not configured yet. Please contact your system provider.', 503);
        }

        try {
            $client = Http::withHeaders(['X-Api-Key' => config('services.task_manager.key')])
                ->acceptJson()
                ->connectTimeout(3)
                ->timeout($timeout);

            // The API key travels in a header, so the certificate is always checked in production.
            // PHP builds without a CA store (Windows/WAMP) should set TASK_MANAGER_CA_BUNDLE instead.
            if (filled(config('services.task_manager.ca_bundle'))) {
                $client = $client->withOptions(['verify' => config('services.task_manager.ca_bundle')]);
            } elseif (! config('services.task_manager.verify_ssl', true) && ! app()->isProduction()) {
                \Log::warning('HelpDesk: TLS certificate verification is disabled (TASK_MANAGER_VERIFY_SSL=false).');
                $client = $client->withoutVerifying();
            }

            /** @var Response $response */
            $response = $call($client);
        } catch (\Throwable $e) {
            \Log::error('HelpDesk connection error: '.$e->getMessage());
            return $this->errorResponse('Could not reach the help desk right now. Please try again shortly.', 502);
        }

        if ($response->successful()) {
            return $this->successResponse($response->json('data'), $response->json('message') ?? 'Success', $successCode);
        }

        return match ($response->status()) {
            422 => $this->errorResponse($response->json('message') ?? 'Please check the form.', 422, $response->json('errors')),
            404 => $this->errorResponse('Request not found.', 404),
            401 => $this->errorResponse('The help desk connection is not authorised. Please contact your system provider.', 502),
            default => $this->errorResponse('The help desk returned an error. Please try again shortly.', 502),
        };
    }

    private function url(string $path): string
    {
        return rtrim(config('services.task_manager.url'), '/').$path;
    }
}
