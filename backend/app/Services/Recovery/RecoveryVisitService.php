<?php

namespace App\Services\Recovery;

use App\Models\Customer;
use App\Models\RecoveryVisit;
use App\Models\User;

class RecoveryVisitService
{
    /**
     * One arrival per customer per salesman per day. A second attempt for
     * the same day (whatever idempotency key it carries) returns the visit
     * already on file instead of creating another one.
     */
    public function recordArrival(Customer $customer, array $data, User $user, ?int $assignmentId = null): RecoveryVisit
    {
        $existing = $this->findTodaysVisit($customer, $user);
        // A location-mismatched arrival is the one case worth retrying — a
        // collector who was flagged as too far away can walk to the right
        // spot and try again. Anything else (verified, or no registered
        // location to check against) is final for the day, same as before.
        if ($existing && $existing->visit_status !== 'location_mismatch') {
            return $existing;
        }

        $customerLat = $customer->latitude !== null ? (float) $customer->latitude : null;
        $customerLng = $customer->longitude !== null ? (float) $customer->longitude : null;
        $actualLat = (float) $data['latitude'];
        $actualLng = (float) $data['longitude'];
        $accuracy = isset($data['accuracy']) ? (float) $data['accuracy'] : null;

        $distance = ($customerLat !== null && $customerLng !== null)
            ? $this->haversineMetres($customerLat, $customerLng, $actualLat, $actualLng)
            : null;

        $status = $this->resolveStatus($customerLat, $customerLng, $distance, $accuracy);

        $attributes = [
            'customer_latitude' => $customerLat,
            'customer_longitude' => $customerLng,
            'actual_latitude' => $actualLat,
            'actual_longitude' => $actualLng,
            'gps_accuracy' => $accuracy,
            'distance_from_customer' => $distance,
            'arrived_at' => now(),
            'visit_status' => $status,
            'notes' => $data['notes'] ?? null,
            'UID' => $user->username,
        ];

        if ($existing) {
            $existing->update($attributes);

            return $existing->fresh();
        }

        return RecoveryVisit::create($attributes + [
            'user_id' => $user->id,
            'assignment_id' => $assignmentId,
            'customer_id' => $customer->id,
            'hp_agreement_id' => $data['hp_agreement_id'] ?? null,
            'reference_number' => $this->nextReference($user->BC),
            'idempotency_key' => $data['idempotency_key'],
            'BC' => $user->BC,
        ]);
    }

    private function findTodaysVisit(Customer $customer, User $user): ?RecoveryVisit
    {
        return RecoveryVisit::query()
            ->where('customer_id', $customer->id)
            ->where('user_id', $user->id)
            ->whereDate('created_at', today())
            ->latest('id')
            ->first();
    }

    private function resolveStatus(?float $customerLat, ?float $customerLng, ?float $distanceMetres, ?float $accuracy): string
    {
        if ($customerLat === null || $customerLng === null) {
            return 'location_unavailable';
        }

        $maxAccuracy = (float) config('recovery.max_gps_accuracy_m');
        if ($accuracy !== null && $accuracy > $maxAccuracy) {
            return 'location_mismatch';
        }

        $threshold = (float) config('recovery.arrival_distance_threshold_m');
        if ($distanceMetres !== null && $distanceMetres > $threshold) {
            return 'location_mismatch';
        }

        return 'arrived';
    }

    /**
     * Based on the highest sequence number actually in use today, not a row
     * count — a count drifts out of sync (and collides with an existing
     * reference_number) the moment any one of today's visits is deleted or
     * its insert is rolled back, since the count drops but the earlier
     * numbers already handed out don't shift back down.
     */
    private function nextReference(string $bc): string
    {
        $prefix = 'RVIS-'.$bc.'-'.now()->format('Ymd').'-';
        $lastSequence = (int) RecoveryVisit::query()
            ->where('BC', $bc)
            ->where('reference_number', 'like', $prefix.'%')
            ->selectRaw('MAX(CAST(SUBSTRING(reference_number, ?) AS UNSIGNED)) as max_seq', [strlen($prefix) + 1])
            ->value('max_seq');

        return $prefix.str_pad((string) ($lastSequence + 1), 4, '0', STR_PAD_LEFT);
    }

    /** Great-circle distance between two coordinates, in metres. */
    private function haversineMetres(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadiusM = 6371000;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);

        $a = sin($dLat / 2) ** 2
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) ** 2;
        $c = 2 * atan2(sqrt($a), sqrt(1 - $a));

        return round($earthRadiusM * $c, 2);
    }
}
