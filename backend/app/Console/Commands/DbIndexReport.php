<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Read-only health check for indexing on the live MySQL database.
 *
 *   php artisan db:index-report            # EXPLAIN the hot queries
 *   php artisan db:index-report --indexes  # also list every index per key table
 *   php artisan db:index-report --bc=HQ    # branch to sample values from
 *
 * For each hot query it prints MySQL's access plan. type=ALL means a full
 * table scan (no usable index) and is flagged. Sample values (item code,
 * supplier, customer, store) are taken from existing rows so the plans are
 * realistic. Nothing is written.
 */
class DbIndexReport extends Command
{
    protected $signature = 'db:index-report {--bc= : Branch code to sample values from} {--indexes : Also list indexes of the key tables}';

    protected $description = 'EXPLAIN hot queries and report full table scans / index usage';

    private const KEY_TABLES = [
        'items', 'item_batches', 't_item_movements', 't_purchases_sums', 't_purchases_details',
        't_purchase_order_sums', 't_purchases_order_details', 't_supplier_payments', 't_sup_purchase_trances',
        't_invoice_sums', 't_invoice_deils', 't_customer_account_trances', 't_customer_payments',
        't_hire_purchase_sums', 't_instalments', 't_account_trans', 't_sup_cheques', 't_cus_cheques',
    ];

    public function handle(): int
    {
        $driver = DB::connection()->getDriverName();
        if (! in_array($driver, ['mysql', 'mariadb'], true)) {
            $this->error("db:index-report needs MySQL/MariaDB (current connection: {$driver}).");

            return self::FAILURE;
        }

        $bc = $this->option('bc') ?: (string) DB::table('t_item_movements')->value('BC');
        $sample = $this->sampleValues($bc);
        $this->line("Branch: <info>{$bc}</info>  sample item: <info>{$sample['item']}</info>  supplier: <info>{$sample['supplier']}</info>  customer: <info>{$sample['customer']}</info>  store: <info>{$sample['store']}</info>");
        $this->newLine();

        $rows = [];
        $scans = 0;
        foreach ($this->hotQueries($bc, $sample) as $label => [$sql, $bindings]) {
            try {
                foreach (DB::select('EXPLAIN '.$sql, $bindings) as $plan) {
                    $plan = (array) $plan;
                    $isScan = strtoupper((string) ($plan['type'] ?? '')) === 'ALL';
                    $scans += $isScan ? 1 : 0;
                    $rows[] = [
                        $label,
                        $plan['table'] ?? '',
                        $isScan ? '<fg=red>ALL (full scan)</>' : ($plan['type'] ?? ''),
                        $plan['key'] ?? '<fg=yellow>none</>',
                        number_format((int) ($plan['rows'] ?? 0)),
                        mb_strimwidth((string) ($plan['Extra'] ?? ''), 0, 40, '…'),
                    ];
                    $label = '';
                }
            } catch (\Throwable $e) {
                $rows[] = [$label, '-', '<fg=red>error</>', '-', '-', mb_strimwidth($e->getMessage(), 0, 60, '…')];
            }
        }

        $this->table(['Query', 'Table', 'Access', 'Index used', 'Est. rows', 'Extra'], $rows);
        $scans === 0
            ? $this->info('No full table scans in the hot queries.')
            : $this->warn("{$scans} full table scan(s). On small tables MySQL may still choose a scan; re-check once the table has real volume, and run `php artisan migrate` if the 2026_12_11_000004 index migration is pending.");

        if ($this->option('indexes')) {
            $this->listIndexes();
        }

        return self::SUCCESS;
    }

    /** @return array<string, string> */
    private function sampleValues(string $bc): array
    {
        $first = fn (string $table, string $column) => Schema::hasTable($table)
            ? (string) (DB::table($table)->where('BC', $bc)->whereNotNull($column)->value($column) ?? '')
            : '';

        return [
            'item' => $first('t_item_movements', 'item_code'),
            'store' => $first('t_item_movements', 'store_id') ?: '0',
            'supplier' => $first('t_purchases_sums', 'supplier_code'),
            'customer' => $first('t_customer_account_trances', 'customer_code'),
            'trance_no' => $first('t_account_trans', 'trance_no'),
        ];
    }

    /** @return array<string, array{0: string, 1: array<int, mixed>}> */
    private function hotQueries(string $bc, array $s): array
    {
        $from = now()->subMonths(3)->toDateString();
        $to = now()->toDateString();

        return [
            'Stock qty (every sale)' => [
                'SELECT SUM(qun_in - qun_out) FROM t_item_movements WHERE item_code = ? AND store_id = ? AND BC = ?',
                [$s['item'], $s['store'], $bc],
            ],
            'Bin card' => [
                'SELECT * FROM t_item_movements WHERE BC = ? AND item_code = ? AND dDate BETWEEN ? AND ? ORDER BY dDate',
                [$bc, $s['item'], $from, $to],
            ],
            'Batches for item' => [
                'SELECT * FROM item_batches WHERE BC = ? AND item_code = ?',
                [$bc, $s['item']],
            ],
            'Item purchase price history' => [
                'SELECT d.* FROM t_purchases_details d JOIN t_purchases_sums s ON s.Invoice_no = d.Invoice_no
                 WHERE d.Item_code = ? AND d.BC = ? ORDER BY d.Invoice_date DESC, d.id DESC LIMIT 25',
                [$s['item'], $bc],
            ],
            'GRN list (date range)' => [
                'SELECT * FROM t_purchases_sums WHERE BC = ? AND Invoice_date >= ? AND Invoice_date < ? ORDER BY Invoice_date DESC LIMIT 25',
                [$bc, $from, $to],
            ],
            'GRNs by supplier' => [
                'SELECT * FROM t_purchases_sums WHERE BC = ? AND supplier_code = ?',
                [$bc, $s['supplier']],
            ],
            'POs by supplier + status' => [
                'SELECT * FROM t_purchase_order_sums WHERE BC = ? AND supplier_code = ? AND status = ?',
                [$bc, $s['supplier'], 'approved'],
            ],
            'Supplier payments by supplier' => [
                'SELECT * FROM t_supplier_payments WHERE BC = ? AND Supplier_Code = ?',
                [$bc, $s['supplier']],
            ],
            'Supplier statement' => [
                'SELECT * FROM t_sup_purchase_trances WHERE BC = ? AND supplier = ? AND dDate BETWEEN ? AND ?',
                [$bc, $s['supplier'], $from, $to],
            ],
            'Customer statement' => [
                'SELECT * FROM t_customer_account_trances WHERE BC = ? AND customer_code = ? AND dDate BETWEEN ? AND ?',
                [$bc, $s['customer'], $from, $to],
            ],
            'Sales list (date range)' => [
                'SELECT * FROM t_invoice_sums WHERE BC = ? AND Invoice_date >= ? AND Invoice_date < ? ORDER BY Invoice_date DESC LIMIT 25',
                [$bc, $from, $to],
            ],
            'Overdue instalments' => [
                'SELECT * FROM t_instalments WHERE BC = ? AND status = ? AND instalment_date < ?',
                [$bc, 'pending', $to],
            ],
            'GL by document no' => [
                'SELECT * FROM t_account_trans WHERE trance_no = ?',
                [$s['trance_no']],
            ],
            'GL account ledger' => [
                'SELECT * FROM t_account_trans WHERE AccCode = ? AND Ddate BETWEEN ? AND ?',
                [(string) DB::table('t_account_trans')->value('AccCode'), $from, $to],
            ],
        ];
    }

    private function listIndexes(): void
    {
        foreach (self::KEY_TABLES as $table) {
            if (! Schema::hasTable($table)) {
                continue;
            }

            $count = DB::table($table)->count();
            $this->newLine();
            $this->line("<comment>{$table}</comment> (".number_format($count).' rows)');
            $this->table(
                ['Index', 'Columns', 'Unique'],
                collect(Schema::getIndexes($table))->map(fn ($i) => [
                    $i['name'],
                    implode(', ', $i['columns']),
                    $i['primary'] ? 'primary' : ($i['unique'] ? 'yes' : ''),
                ])->all()
            );
        }
    }
}
