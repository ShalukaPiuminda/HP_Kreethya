<?php

return [
    // Maximum distance (metres) between the customer's registered location and
    // the salesman's captured arrival location before it's flagged as a mismatch.
    'arrival_distance_threshold_m' => (int) env('RECOVERY_ARRIVAL_DISTANCE_THRESHOLD_M', 150),

    // GPS readings less accurate than this (metres) are flagged for review
    // rather than trusted outright.
    'max_gps_accuracy_m' => (int) env('RECOVERY_MAX_GPS_ACCURACY_M', 100),

    // A duplicate "mark arrival" for the same customer within this window is rejected.
    'duplicate_visit_window_minutes' => (int) env('RECOVERY_DUPLICATE_VISIT_WINDOW_MINUTES', 15),
];
