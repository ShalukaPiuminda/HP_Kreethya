<?php

namespace App\Services\Notifications;

use App\Models\DeviceToken;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Sends pushes through Expo's push API (https://exp.host/--/api/v2/push/send).
 * No Firebase/APNs credentials needed on this side — Expo handles that fan-out.
 */
class ExpoPushService
{
    private const ENDPOINT = 'https://exp.host/--/api/v2/push/send';
    private const CHUNK_SIZE = 100;

    /**
     * @param  Collection<int, DeviceToken>  $tokens
     * @param  array<string, mixed>  $data
     */
    public function sendToTokens(Collection $tokens, string $title, string $body, array $data = [], ?string $channelId = null): void
    {
        $tokens->chunk(self::CHUNK_SIZE)->each(function (Collection $chunk) use ($title, $body, $data, $channelId) {
            $messages = $chunk->map(fn (DeviceToken $token) => [
                'to' => $token->expo_push_token,
                'title' => $title,
                'body' => $body,
                'data' => $data,
                ...($channelId ? ['channelId' => $channelId, 'priority' => 'high'] : []),
            ])->values()->all();

            try {
                $response = Http::timeout(10)
                    ->withHeaders(['Accept' => 'application/json', 'Content-Type' => 'application/json'])
                    ->post(self::ENDPOINT, $messages);

                $this->pruneDeadTokens($chunk, $response->json('data', []));
            } catch (Throwable) {
                // Delivery failures for a given run are not retried; the next day's run will try again.
            }
        });
    }

    /**
     * @param  Collection<int, DeviceToken>  $chunk
     * @param  array<int, array{status?: string, details?: array{error?: string}}>  $tickets
     */
    private function pruneDeadTokens(Collection $chunk, array $tickets): void
    {
        $chunk->values()->each(function (DeviceToken $token, int $index) use ($tickets) {
            $ticket = $tickets[$index] ?? null;
            if (($ticket['details']['error'] ?? null) === 'DeviceNotRegistered') {
                $token->delete();
            }
        });
    }
}
