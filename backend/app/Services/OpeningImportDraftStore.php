<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Bulk import rows waiting for review, kept as one private JSON file per user and import type
 * until they are published or discarded.
 */
class OpeningImportDraftStore
{
    private const DIRECTORY = 'opening-imports';

    /** The user's draft, or null when there is none for their current branch. */
    public function get(User $user, string $type): ?array
    {
        $raw = Storage::disk('local')->get($this->path($user, $type));
        $draft = $raw === null ? null : json_decode($raw, true);

        return is_array($draft) && ($draft['BC'] ?? null) === $user->BC ? $draft : null;
    }

    public function put(User $user, string $type, array $draft): array
    {
        $draft = [...$draft, 'type' => $type, 'BC' => $user->BC, 'updated_at' => now()->toIso8601String()];
        $json = json_encode($draft, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
        // The local disk reports failures by returning false instead of throwing.
        if (! Storage::disk('local')->put($this->path($user, $type), $json)) {
            throw new RuntimeException('The import draft could not be written to storage.');
        }

        return $draft;
    }

    public function delete(User $user, string $type): bool
    {
        return Storage::disk('local')->delete($this->path($user, $type));
    }

    /** @return array{rows: int, file_name: string, updated_at: string}|null */
    public function summary(User $user, string $type): ?array
    {
        $draft = $this->get($user, $type);

        return $draft ? [
            'rows' => count($draft['rows']),
            'file_name' => $draft['file_name'],
            'updated_at' => $draft['updated_at'],
        ] : null;
    }

    /** Deletes drafts nobody has touched for the given number of days. */
    public function prune(int $days): int
    {
        $disk = Storage::disk('local');
        $old = array_filter(
            $disk->allFiles(self::DIRECTORY),
            fn (string $path) => $disk->lastModified($path) < now()->subDays($days)->getTimestamp(),
        );

        return count(array_filter($old, fn (string $path) => $disk->delete($path)));
    }

    private function path(User $user, string $type): string
    {
        return self::DIRECTORY."/{$user->id}/{$type}.json";
    }
}
