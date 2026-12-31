<?php

namespace Database\Seeders;

use App\Models\Brand;
use App\Models\Category;
use App\Models\Department;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Role;
use App\Models\Store;
use App\Models\TAccountTran;
use App\Models\User;
use App\Services\AccountingService;
use App\Services\ActivityLogger;
use App\Services\InventoryLedgerService;
use App\Services\OpeningImportService;
use App\Services\SpreadsheetFileReader;
use App\Support\CodeSequence;
use Illuminate\Database\Seeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * One-time go-live import of the old system's item list and stock in hand report
 * (database/seeders/data): departments, categories, brands, items and opening stock.
 *
 *   php artisan db:seed --class=ItemStockImportSeeder
 *
 * Not part of DatabaseSeeder, which runs on every container start. Everything is saved in one
 * transaction, and the import refuses to run again once its items exist. Every item gets the system's
 * own ITM code; the old system's codes are only used to read the stock report.
 */
class ItemStockImportSeeder extends Seeder
{
    private const ITEM_FILE = 'ITEM_LIST_.xls';
    private const STOCK_FILE = 'STOCK_IN_HAND_REPORT_.xls';
    private const ITEM_HEADER = ['Description', 'Brand', 'Model', 'Max Price', 'Min Price', 'Department', 'Category'];
    private const STOCK_HEADER = ['Item Code', 'Item Name', 'Item Model', 'Qty', 'Purchase Price', 'Last Price', 'Max Price'];

    private const BRANCH = 'HQ';
    private const STORE = 'Main Store';
    private const BATCH = 'OPENING';
    /** Date of the stock in hand report. */
    private const OPENING_DATE = '2026-12-28';

    /** Column sizes in the database. */
    private const ITEM_NAME_LENGTH = 200;
    private const MASTER_NAME_LENGTH = 50;

    public function run(): void
    {
        $user = $this->importUser();
        if (! Store::query()->where('BC', self::BRANCH)->where('name', self::STORE)->exists()) {
            throw new RuntimeException('Store "'.self::STORE.'" was not found in branch '.self::BRANCH.'. Run DatabaseSeeder first.');
        }

        $items = $this->nameItems($this->matchStock($this->itemRows(), $this->stockRows()));
        $this->checkLengths($items);
        foreach (array_chunk(array_column($items, 'name'), 500) as $names) {
            if ($existing = Item::query()->whereIn('item_description', $names)->first(['item_code', 'item_description'])) {
                throw new RuntimeException("Item \"{$existing->item_description}\" already exists as {$existing->item_code}: this import has already been run. Nothing was changed.");
            }
        }

        $masters = fn () => ['departments' => Department::count(), 'categories' => Category::count(), 'brands' => Brand::count()];
        $before = $masters();

        // The opening stock action posts as the signed-in user.
        $previousUser = Auth::user();
        Auth::setUser($user);
        try {
            app(ActivityLogger::class)->withoutLogging(
                fn () => DB::transaction(fn () => $this->import($items, $user))
            );
        } finally {
            $previousUser ? Auth::setUser($previousUser) : Auth::forgetUser();
        }

        $created = [];
        foreach ($masters() as $name => $count) {
            $created[$name] = $count - $before[$name];
        }
        $this->report($items, $created);
    }

    private function import(array $items, User $user): void
    {
        $owner = ['BC' => self::BRANCH, 'UID' => $user->username];
        $departments = $this->lookup(Department::class);
        $brands = $this->lookup(Brand::class);
        $categories = [];
        foreach (Category::query()->orderBy('id')->get(['id', 'name', 'parent_id']) as $category) {
            $categories[(int) $category->parent_id.'|'.$this->fold($category->name)] ??= $category->id;
        }
        $category = function (string $name, ?int $parentId) use (&$categories, $owner): int {
            return $categories[(int) $parentId.'|'.$this->fold($name)]
                ??= Category::create(['name' => $name, 'parent_id' => $parentId, ...$owner])->id;
        };

        $ledgerBefore = $this->openingStockLedger();
        $codes = [];
        $stockLines = [];
        foreach ($items as $index => $item) {
            $departments[$this->fold($item['department'])] ??= Department::create(['name' => $item['department'], ...$owner])->id;
            $brandId = $item['brand'] === null
                ? null
                : ($brands[$this->fold($item['brand'])] ??= Brand::create(['name' => $item['brand'], ...$owner])->id);

            $stock = $item['stock'];
            $code = CodeSequence::next(Item::class, 'item_code', 'ITM');
            // Same values ItemController stores for a batch item with sales criteria. The purchase price is
            // the starting cost shown on the Items screen; stock is valued at the cost on its batch.
            Item::create([
                'item_code' => $code,
                'item_description' => $item['name'],
                'category_id' => $category($item['category'], $category($item['department'], null)),
                'brand_id' => $brandId,
                'is_batch' => true,
                'default_batch_price_mode' => 'batch',
                'is_serialized' => false,
                'has_warranty' => false,
                'reorder_level' => 0,
                'wholesale_enabled' => false,
                'sales_criteria_enabled' => true,
                'min_sales_price' => $item['min'],
                'max_sales_price' => $item['max'],
                'standard_purchase_price' => $stock['cost'] ?? 0,
                'standard_sales_price' => 0,
                ...$owner,
            ]);

            if ($stock) {
                $codes[] = $code;
                $stockLines[] = ['id' => $index + 1, 'line' => $stock['line'], 'values' => [
                    'item_code' => $code,
                    'store' => self::STORE,
                    'qty' => (string) $stock['qty'],
                    'purchase_price' => (string) $stock['cost'],
                    'sales_price' => (string) $item['max'],
                    'batch_no' => self::BATCH,
                    'opening_date' => self::OPENING_DATE,
                ]];
            }
        }

        // Same posting as the Opening Stock upload: batch, OPS movement and ledger entry.
        $errors = app(OpeningImportService::class)->run('stock', $stockLines, $user, true);
        if ($errors !== []) {
            $messages = array_map(
                fn (array $error) => $items[$error['id'] - 1]['name'].': '.implode(' ', $error['messages']),
                array_slice($errors, 0, 10)
            );
            throw new RuntimeException(count($errors).' stock line(s) could not be posted; nothing was saved. '.implode(' | ', $messages));
        }

        $this->checkTotals($items, $codes, $ledgerBefore);
    }

    /** The quantity and value posted must be those of the stock report; otherwise everything is rolled back. */
    private function checkTotals(array $items, array $codes, float $ledgerBefore): void
    {
        [$qty, $value] = $this->stockTotals($items);
        $postedQty = 0;
        foreach (array_chunk($codes, 500) as $chunk) {
            $postedQty += (int) ItemBatch::query()->where('batch_no', self::BATCH)->whereIn('item_code', $chunk)->sum('qty_in_hand');
        }
        $postedValue = round($this->openingStockLedger() - $ledgerBefore, 2);
        if ($postedQty !== $qty || abs($postedValue - $value) >= 0.01) {
            throw new RuntimeException("Posted {$postedQty} units worth {$postedValue}, but the stock report has {$qty} units worth {$value}. Nothing was saved.");
        }
    }

    private function openingStockLedger(): float
    {
        return (float) TAccountTran::query()
            ->where('BC', self::BRANCH)
            ->where('trance_type', InventoryLedgerService::OPENING_STOCK)
            ->where('AccCode', AccountingService::INVENTORY)
            ->sum('dr_amount');
    }

    /** @return array{0: int, 1: float} units and cost value of the stock report */
    private function stockTotals(array $items): array
    {
        $stock = array_filter(array_column($items, 'stock'));

        return [
            array_sum(array_column($stock, 'qty')),
            round(array_sum(array_map(fn (array $entry) => $entry['qty'] * $entry['cost'], $stock)), 2),
        ];
    }

    private function checkLengths(array $items): void
    {
        foreach ($items as $item) {
            $limits = ['name' => self::ITEM_NAME_LENGTH, 'department' => self::MASTER_NAME_LENGTH, 'category' => self::MASTER_NAME_LENGTH, 'brand' => self::MASTER_NAME_LENGTH];
            foreach ($limits as $field => $limit) {
                if (mb_strlen((string) $item[$field]) > $limit) {
                    throw new RuntimeException("The {$field} \"{$item[$field]}\" is longer than {$limit} characters. Nothing was saved.");
                }
            }
        }
    }

    /** Rows of the item list, without rows that repeat another row exactly. */
    private function itemRows(): array
    {
        $items = [];
        foreach ($this->read(self::ITEM_FILE, self::ITEM_HEADER) as $line => $row) {
            $row = array_pad($row, 7, null);
            $texts = array_map($this->text(...), [$row[0], $row[1], $row[2], $row[5], $row[6]]);
            [$name, $brand, $model, $department, $category] = $texts;
            if (implode('', $texts) === '') {
                continue;
            }
            if ($name === '' || $department === '' || $category === '') {
                throw new RuntimeException(self::ITEM_FILE." line {$line}: description, department and category are required.");
            }
            // Two rows of the file have the minimum and maximum the wrong way round.
            $prices = [$this->number($row[3], self::ITEM_FILE, $line), $this->number($row[4], self::ITEM_FILE, $line)];
            $item = [
                'name' => $name,
                'brand' => $brand === '' ? null : $brand,
                'model' => $model,
                'min' => min($prices),
                'max' => max($prices),
                'department' => $this->departmentName($department),
                'department_no' => substr($department, 0, 3),
                'category' => $category,
                'stock' => null,
            ];
            $key = mb_strtoupper(implode('|', array_slice($item, 0, 8)));
            $items[$key] ??= $item;
        }

        return array_values($items);
    }

    /**
     * Stock report lines by item code. A line with only a first cell is a category heading; a
     * code listed on several lines is added up.
     */
    private function stockRows(): array
    {
        $stock = [];
        $category = '';
        foreach ($this->read(self::STOCK_FILE, self::STOCK_HEADER) as $line => $row) {
            $row = array_pad($row, 8, null);
            [$code, $name, $model] = array_map($this->text(...), array_slice($row, 0, 3));
            if ($name === '') {
                $category = $code !== '' ? $code : $category;
                continue;
            }
            $qty = $this->number($row[3], self::STOCK_FILE, $line);
            if ($code === '' || $qty <= 0 || floor($qty) !== $qty) {
                throw new RuntimeException(self::STOCK_FILE." line {$line}: an item code and a whole quantity above zero are required.");
            }
            $prices = [$this->number($row[5], self::STOCK_FILE, $line), $this->number($row[6], self::STOCK_FILE, $line)];
            $entry = [
                'code' => $code, 'name' => $name, 'model' => $model, 'category' => $category, 'line' => $line,
                'cost' => $this->number($row[4], self::STOCK_FILE, $line), 'last' => $prices[0], 'min' => min($prices), 'max' => max($prices), 'qty' => 0,
            ];
            if (isset($stock[$code])) {
                foreach (['name', 'cost', 'last', 'min', 'max'] as $field) {
                    if ($stock[$code][$field] !== $entry[$field]) {
                        throw new RuntimeException(self::STOCK_FILE." line {$line}: {$code} is listed twice with a different {$field}.");
                    }
                }
            }
            $stock[$code] ??= $entry;
            $stock[$code]['qty'] += (int) $qty;
        }

        return $stock;
    }

    /** Attaches each stock code to its item: by name, then by model and prices when a name repeats. */
    private function matchStock(array $items, array $stock): array
    {
        $byName = [];
        $departments = [];
        $brands = [];
        foreach ($items as $index => $item) {
            $byName[$this->key($item['name'])][] = $index;
            $departments[$item['department_no']] ??= $item['department'];
            $brands[$this->fold((string) $item['brand'])] ??= $item['brand'];
        }

        foreach ($stock as $entry) {
            $scores = [];
            foreach ($byName[$this->key($entry['name'])] ?? [] as $index) {
                if ($items[$index]['stock'] === null) {
                    $scores[$index] = ($this->key($items[$index]['model']) === $this->key($entry['model']) ? 4 : 0)
                        + ($items[$index]['max'] === $entry['max'] ? 2 : 0)
                        + ($items[$index]['min'] === $entry['min'] ? 1 : 0);
                }
            }
            if ($scores !== []) {
                $best = array_keys($scores, max($scores), true);
                if (count($best) > 1) {
                    throw new RuntimeException("Stock item {$entry['code']} ({$entry['name']}) matches more than one row of the item list.");
                }
                $items[$best[0]]['stock'] = $entry;
                continue;
            }

            // In stock but not in the item list: only the item called "AJ" is known and accepted.
            $department = $departments[substr($entry['code'], 0, 3)] ?? null;
            if ($entry['code'] !== '0010240040013' || $department === null) {
                throw new RuntimeException("Stock item {$entry['code']} ({$entry['name']}) is not in the item list.");
            }
            $items[] = [
                'name' => $entry['name'],
                'brand' => $brands[$this->fold($entry['name'])] ?? null,
                'model' => $entry['model'],
                'min' => $entry['min'],
                'max' => $entry['max'],
                'department' => $department,
                'department_no' => substr($entry['code'], 0, 3),
                'category' => $entry['category'],
                'stock' => $entry,
            ];
        }

        return $items;
    }

    /** Adds the model to names that lack it, and "(2)" to a second item left with the same name. */
    private function nameItems(array $items): array
    {
        $used = [];
        foreach ($items as &$item) {
            $model = $this->key($item['model']);
            if ($model !== '' && ! str_contains($this->key($item['name']), $model)) {
                $item['name'] .= ' - '.$item['model'];
            }
            $count = $used[$this->fold($item['name'])] = ($used[$this->fold($item['name'])] ?? 0) + 1;
            if ($count > 1) {
                $item['name'] .= " ({$count})";
            }
        }

        return $items;
    }

    /** Data rows of a file keyed by line number, after checking its header. */
    private function read(string $file, array $header): array
    {
        $path = __DIR__.'/data/'.$file;
        if (! is_file($path)) {
            throw new RuntimeException("File not found: {$path}");
        }
        $rows = app(SpreadsheetFileReader::class)->rows(new UploadedFile($path, $file, null, null, true));
        $line = array_key_first($rows);
        if ($line === null || array_slice(array_map($this->text(...), $rows[$line]), 0, count($header)) !== $header) {
            throw new RuntimeException("{$file}: the columns are not the expected ones (".implode(', ', $header).').');
        }
        unset($rows[$line]);

        return $rows;
    }

    private function importUser(): User
    {
        $users = fn () => User::query()->where('BC', self::BRANCH);

        return $users()->where('username', 'admin')->first()
            ?? $users()->whereHas('role', fn ($query) => $query->where('name', Role::SUPER_ADMIN))->orderBy('id')->first()
            ?? throw new RuntimeException('No administrator was found in branch '.self::BRANCH.'. Run DatabaseSeeder first.');
    }

    /** @return array<string, int> id of the oldest row for each name, ignoring case */
    private function lookup(string $modelClass): array
    {
        $ids = [];
        foreach ($modelClass::query()->orderBy('id')->get(['id', 'name']) as $row) {
            $ids[$this->fold($row->name)] ??= $row->id;
        }

        return $ids;
    }

    /** "001 - ELECTRONICS" => "ELECTRONICS" */
    private function departmentName(string $value): string
    {
        return (string) preg_replace('/^\d+\s*-\s*/', '', $value);
    }

    private function text(mixed $value): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', (string) $value));
    }

    private function fold(string $value): string
    {
        return mb_strtolower($this->text($value));
    }

    /** Letters and digits only, for comparing names typed with different spacing. */
    private function key(string $value): string
    {
        return (string) preg_replace('/[^A-Z0-9]/', '', mb_strtoupper($value));
    }

    private function number(mixed $value, string $file, int $line): float
    {
        $value = is_string($value) ? str_replace(',', '', trim($value)) : $value;
        if (! is_numeric($value) || $value < 0) {
            throw new RuntimeException("{$file} line {$line}: \"{$value}\" is not a valid number.");
        }

        return round((float) $value, 2);
    }

    private function report(array $items, array $created): void
    {
        $stocked = array_filter($items, fn (array $item) => $item['stock'] !== null);
        [$qty, $value] = $this->stockTotals($items);
        $this->command?->info("Created {$created['departments']} departments, {$created['categories']} categories and {$created['brands']} brands.");
        $this->command?->info(sprintf(
            'Imported %s items; opening stock for %s items, %s units, value %s.',
            number_format(count($items)),
            number_format(count($stocked)),
            number_format($qty),
            number_format($value, 2)
        ));
        foreach ($stocked as $item) {
            ['cost' => $cost, 'last' => $last, 'qty' => $units] = $item['stock'];
            if ($cost > 0 && $cost <= $last) {
                continue;
            }
            $code = Item::query()->where('item_description', $item['name'])->value('item_code');
            $this->command?->warn($cost <= 0
                ? "Cost is 0, correct it with a price revision: {$code} {$item['name']} ({$units} units)"
                : "Cost {$cost} is above the last price {$last}, please check: {$code} {$item['name']} ({$units} units)");
        }
    }
}
