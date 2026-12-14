<?php

namespace Tests\Feature;

use App\Services\CustomReportService;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class CustomReportSqlGuardTest extends TestCase
{
    public static function rejectedQueries(): array
    {
        return [
            'users table' => ['SELECT password FROM users'],
            'api tokens' => ['SELECT token FROM personal_access_tokens'],
            'activity log' => ['SELECT ip, changes FROM activity_logs'],
            'push tokens' => ['SELECT expo_push_token FROM device_tokens'],
            'feature settings' => ['SELECT settings FROM system_features'],
            'notifications' => ['SELECT n.body FROM customers c JOIN app_notifications n ON n.id = c.id'],
            'backticked table' => ['SELECT * FROM `device_tokens`'],
            'system schema' => ['SELECT * FROM information_schema.tables'],
            'write statement' => ['DELETE FROM customers'],
            'two statements' => ['SELECT 1; SELECT 2'],
            'select into file' => ["SELECT * FROM customers INTO OUTFILE '/tmp/x'"],
        ];
    }

    #[DataProvider('rejectedQueries')]
    public function test_unsafe_queries_are_rejected(string $sql): void
    {
        $this->expectException(ValidationException::class);

        app(CustomReportService::class)->compile($sql);
    }

    public function test_business_tables_are_allowed(): void
    {
        [$sql] = app(CustomReportService::class)->compile(
            'SELECT c.name, COUNT(s.id) AS sent FROM customers c LEFT JOIN sms_logs s ON s.customer_code = c.code GROUP BY c.name'
        );

        $this->assertStringStartsWith('SELECT', $sql);
    }
}
