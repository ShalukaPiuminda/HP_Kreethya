<?php

namespace App\Services;

use App\Http\Controllers\Api\V1\CustomerController;
use App\Http\Controllers\Api\V1\GuarantorController;
use App\Http\Controllers\Api\V1\OpeningBalanceController;
use App\Http\Controllers\Api\V1\StockController;
use App\Http\Controllers\Api\V1\SupplierController;
use App\Models\BankBranch;
use App\Models\BankDetail;
use App\Models\Customer;
use App\Models\Item;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use DateTimeInterface;
use Illuminate\Contracts\Pagination\LengthAwarePaginator;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Excel / CSV upload for go-live data. The file is read into draft rows that the user reviews
 * (OpeningImportDraftStore) and posted only when they publish. Every row goes through the same
 * validation and posting as the matching screen (the controller action is called with the row
 * as its request), all rows inside one transaction: if any row fails, nothing is saved and
 * every failing row is reported.
 */
class OpeningImportService
{
    public const MAX_ROWS = 5000;

    /**
     * type => [label, columns (first = required marker *), example row].
     * Party columns accept the new system code or, for rows from the old system, the NIC
     * (customers) / exact name (suppliers).
     */
    public const TYPES = [
        'customers' => [
            'label' => 'Customers',
            'columns' => ['name*', 'nic', 'phone', 'phone2', 'address'],
            'example' => ['Nimal Perera', '901234567V', '0771234567', '', 'No 5, Main Street, Kandy'],
        ],
        'guarantors' => [
            'label' => 'Guarantors',
            'columns' => ['name*', 'nic*', 'phone', 'address'],
            'example' => ['Sunil Silva', '881234567V', '0712345678', 'Kandy'],
        ],
        'suppliers' => [
            'label' => 'Suppliers',
            'columns' => ['name*', 'phone', 'address', 'type'],
            'example' => ['ABC Distributors', '0112345678', 'Colombo 10', 'normal'],
        ],
        'customer_balances' => [
            'label' => 'Customer outstanding',
            'columns' => ['customer_code', 'customer_nic', 'reference_no', 'invoice_date*', 'due_date', 'amount*', 'note'],
            'example' => ['', '901234567V', 'OLD-INV-1001', '2026-12-01', '2026-12-31', '15000', ''],
        ],
        'supplier_balances' => [
            'label' => 'Supplier outstanding',
            'columns' => ['supplier_code', 'supplier_name', 'reference_no', 'invoice_date*', 'due_date', 'amount*', 'note'],
            'example' => ['', 'ABC Distributors', 'BILL-778', '2026-12-01', '', '250000', ''],
        ],
        'cheques' => [
            'label' => 'Cheques in hand',
            'columns' => ['customer_code', 'customer_nic', 'bank_name*', 'branch*', 'cheque_no*', 'account_no*', 'due_date*', 'received_date*', 'amount*', 'reference_no'],
            'example' => ['', '901234567V', 'Commercial Bank', '001', '100245', '8001234567', '2027-01-15', '2026-12-01', '20000', 'PDC-12'],
        ],
        'advances' => [
            'label' => 'Customer advances',
            'columns' => ['customer_code', 'customer_nic', 'payment_date*', 'amount*', 'reference_no', 'note'],
            'example' => ['', '901234567V', '2026-12-01', '5000', 'OLD-ADV-3', ''],
        ],
        'stock' => [
            'label' => 'Opening stock',
            'columns' => ['item_code*', 'store*', 'qty*', 'purchase_price*', 'sales_price*', 'wholesale_price', 'batch_no', 'serial_numbers', 'opening_date'],
            'example' => ['TV-32', 'Main Store', '2', '40000', '55000', '', '', 'SN001, SN002', '2026-12-01'],
        ],
    ];

    private const CUSTOMER = ['customer_code' => 'customer', 'customer_nic' => 'customer'];

    /** type => [column => kind of existing record the column must match]. */
    private const REFERENCES = [
        'customer_balances' => self::CUSTOMER,
        'supplier_balances' => ['supplier_code' => 'supplier', 'supplier_name' => 'supplier'],
        'cheques' => [...self::CUSTOMER, 'bank_name' => 'bank', 'branch' => 'branch'],
        'advances' => self::CUSTOMER,
        'stock' => ['item_code' => 'item', 'store' => 'store'],
    ];

    /** Column names of a type, without the required marker. @return array<int, string> */
    public static function columns(string $type): array
    {
        return array_map(fn (string $column) => rtrim($column, '*'), self::TYPES[$type]['columns']);
    }

    /**
     * Reads the file into draft rows; nothing is saved.
     *
     * @return array<int, array{id: int, line: int|null, values: array<string, string|null>}>
     */
    public function parse(string $type, UploadedFile $file): array
    {
        $rows = $this->readRows($file);
        if ($rows === []) {
            throw ValidationException::withMessages(['file' => 'The file has no data rows under the header row.']);
        }
        if (count($rows) > self::MAX_ROWS) {
            throw ValidationException::withMessages(['file' => 'At most '.self::MAX_ROWS.' rows can be imported at once. Split the file.']);
        }
        $this->assertColumns($type, array_keys($rows[array_key_first($rows)]));

        $draft = $this->draftRows($type, array_map(
            fn (int $line, array $values) => ['line' => $line, 'values' => $values],
            array_keys($rows),
            $rows,
        ));
        if ($draft === []) {
            throw ValidationException::withMessages(['file' => 'The file has no data under the template columns.']);
        }

        return $draft;
    }

    /**
     * Cleans rows from a file or the review screen: known columns only, every value as text (so
     * phone and account numbers stay as typed), blank rows dropped, ids renumbered from 1.
     *
     * @return array<int, array{id: int, line: int|null, values: array<string, string|null>}>
     */
    public function draftRows(string $type, array $rows): array
    {
        $columns = self::columns($type);
        $clean = [];
        foreach ($rows as $row) {
            $given = is_array($row) && is_array($row['values'] ?? null) ? $row['values'] : [];
            $values = [];
            foreach ($columns as $column) {
                $values[$column] = $this->text($given[$column] ?? null);
            }
            if (array_filter($values, fn (?string $value) => $value !== null) === []) {
                continue;
            }
            $line = $row['line'] ?? null;
            $clean[] = ['id' => count($clean) + 1, 'line' => is_int($line) ? $line : null, 'values' => $values];
        }

        return $clean;
    }

    /**
     * Posts every row or none. With $commit false the rows are only checked: they go through the
     * real posting, so duplicates inside the file are found too, and are then rolled back.
     *
     * @param  array<int, array{id: int, line: int|null, values: array<string, string|null>}>  $rows
     * @return array<int, array{id: int, messages: array<int, string>, fields: array<int, string>}> Problem rows;
     *         fields are the columns that match no existing record. Empty when all rows are good.
     */
    public function run(string $type, array $rows, User $user, bool $commit): array
    {
        $process = fn () => $this->process($type, $rows, $user, $commit);

        return $commit ? $process() : app(ActivityLogger::class)->withoutLogging($process);
    }

    private function process(string $type, array $rows, User $user, bool $commit): array
    {
        $errors = [];
        $originalRequest = app('request');
        DB::beginTransaction();
        try {
            foreach ($rows as $row) {
                [$links, $problems] = $this->links($type, $row['values'], $user);
                if ($problems !== []) {
                    $errors[] = ['id' => $row['id'], 'messages' => array_values($problems), 'fields' => array_keys($problems)];
                    continue;
                }
                try {
                    DB::transaction(fn () => $this->importRow($type, $row['values'], $links, $user));
                } catch (ValidationException $exception) {
                    $errors[] = [
                        'id' => $row['id'],
                        'messages' => collect($exception->errors())->flatten()->unique()->values()->all(),
                        'fields' => [],
                    ];
                } catch (ModelNotFoundException) {
                    $errors[] = ['id' => $row['id'], 'messages' => ['A record this row refers to was not found in your branch.'], 'fields' => []];
                }
            }
            $commit && $errors === [] ? DB::commit() : DB::rollBack();
        } catch (\Throwable $exception) {
            DB::rollBack();
            throw $exception;
        } finally {
            app()->instance('request', $originalRequest);
        }

        return $errors;
    }

    /** CSV template: header row and one example row. */
    public function template(string $type): string
    {
        $definition = self::TYPES[$type];
        $escape = fn (string $value) => str_contains($value, ',') || str_contains($value, '"')
            ? '"'.str_replace('"', '""', $value).'"'
            : $value;

        return implode(',', array_map(fn ($column) => rtrim($column, '*'), $definition['columns']))."\n"
            .implode(',', array_map($escape, $definition['example']))."\n";
    }

    private function importRow(string $type, array $row, array $links, User $user): void
    {
        $response = match ($type) {
            'customers' => app(CustomerController::class)->store($this->request($user, [
                'name' => $row['name'] ?? null,
                'NIC' => $row['nic'] ?? null,
                'phone' => $row['phone'] ?? null,
                'phone2' => $row['phone2'] ?? null,
                'address' => $row['address'] ?? null,
            ])),
            'guarantors' => app(GuarantorController::class)->store($this->request($user, [
                'name' => $row['name'] ?? null,
                'NIC' => $row['nic'] ?? null,
                'phone' => $row['phone'] ?? null,
                'address' => $row['address'] ?? null,
            ])),
            'suppliers' => app(SupplierController::class)->store($this->request($user, [
                'name' => $row['name'] ?? null,
                'phone' => $row['phone'] ?? null,
                'address' => $row['address'] ?? null,
                'type' => $row['type'] ?? 'normal',
            ])),
            'customer_balances' => app(OpeningBalanceController::class)->storeCustomer($this->request($user, [
                ...$links,
                'reference_no' => $row['reference_no'] ?? null,
                'invoice_date' => $row['invoice_date'] ?? null,
                'due_date' => $row['due_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'note' => $row['note'] ?? null,
            ])),
            'supplier_balances' => app(OpeningBalanceController::class)->storeSupplier($this->request($user, [
                ...$links,
                'reference_no' => $row['reference_no'] ?? null,
                'invoice_date' => $row['invoice_date'] ?? null,
                'due_date' => $row['due_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'note' => $row['note'] ?? null,
            ])),
            'cheques' => app(OpeningBalanceController::class)->storeCheque($this->request($user, [
                ...$links,
                'cheque_no' => $row['cheque_no'] ?? null,
                'account_no' => $row['account_no'] ?? null,
                'due_date' => $row['due_date'] ?? null,
                'received_date' => $row['received_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'reference_no' => $row['reference_no'] ?? null,
            ])),
            'advances' => app(OpeningBalanceController::class)->storeAdvance($this->request($user, [
                ...$links,
                'payment_date' => $row['payment_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'reference_no' => $row['reference_no'] ?? null,
                'note' => $row['note'] ?? null,
            ])),
            'stock' => app(StockController::class)->receive($this->request($user, array_filter([
                ...$links,
                'qty' => $row['qty'] ?? null,
                'purchase_price' => $row['purchase_price'] ?? null,
                'sales_price' => $row['sales_price'] ?? null,
                'wholesale_price' => $row['wholesale_price'] ?? null,
                'batch_no' => $row['batch_no'] ?? null,
                'serial_numbers' => filled($row['serial_numbers'] ?? null)
                    ? array_values(array_filter(array_map('trim', preg_split('/[,;|]/', (string) $row['serial_numbers']))))
                    : null,
                'opening_date' => $row['opening_date'] ?? null,
            ], fn ($value) => $value !== null))),
        };

        if ($response instanceof JsonResponse && $response->getStatusCode() >= 400) {
            throw ValidationException::withMessages(['row' => $response->getData(true)['message'] ?? 'The row could not be saved.']);
        }
    }

    private function request(User $user, array $data): Request
    {
        $request = Request::create('/', 'POST', $data);
        $request->setUserResolver(fn () => $user);
        app()->instance('request', $request);

        return $request;
    }

    /**
     * Finds the existing records a row refers to. All problems of the row are returned together,
     * keyed by the column that has to be corrected.
     *
     * @return array{0: array<string, mixed>, 1: array<string, string>} [request values, problems]
     */
    private function links(string $type, array $row, User $user): array
    {
        $resolvers = [
            'customer' => fn () => ['customer_code' => $this->customerCode($row, $user)],
            'supplier' => fn () => ['supplier_code' => $this->supplierCode($row, $user)],
            'item' => fn () => ['item_code' => $this->itemCode($row, $user)],
            'store' => fn () => ['store_id' => $this->storeId($row, $user)],
            'bank' => fn () => $this->bankIds($row, $user),
        ];
        $links = [];
        $problems = [];
        // The bank resolver also finds the branch.
        foreach (array_intersect_key($resolvers, array_flip(self::REFERENCES[$type] ?? [])) as $resolve) {
            try {
                $links += $resolve();
            } catch (ValidationException $exception) {
                $problems += array_map(fn (array $messages) => $messages[0], $exception->errors());
            }
        }

        return [$links, $problems];
    }

    /**
     * Existing records a column can refer to, for the picker on the review screen. "value" is what
     * goes in the row: the code of a customer, supplier, item or branch; the name of a store or bank.
     */
    public function lookup(string $type, string $column, User $user, string $search, string $bankName, int $perPage): LengthAwarePaginator
    {
        $kind = self::REFERENCES[$type][$column] ?? null;
        abort_if($kind === null, 404);

        [$query, $columns] = match ($kind) {
            'customer' => [Customer::query()->orderBy('name')->orderBy('id'), ['Code', 'name', 'NIC', 'phone']],
            'supplier' => [Supplier::query()->orderBy('name')->orderBy('id'), ['Code', 'name', 'phone']],
            'item' => [Item::query()->orderBy('item_code'), ['item_code', 'item_description']],
            'store' => [Store::query()->orderBy('name'), ['name', 'location']],
            // One bank can have several accounts; the row only holds its name.
            'bank' => [BankDetail::query()->select('bank_name')->groupBy('bank_name')->orderBy('bank_name'), ['bank_name']],
            'branch' => [
                BankBranch::query()->select('branch_code', 'branch_name')->groupBy('branch_code', 'branch_name')
                    ->whereIn('bank_id', $this->bankIdsNamed($bankName, $user))
                    ->orderBy('branch_name')->orderBy('branch_code'),
                ['branch_code', 'branch_name'],
            ],
        };

        return $query
            // Customers, suppliers and items are shared by every branch; stores and banks are not.
            ->when(! in_array($kind, ['customer', 'supplier', 'item'], true), fn ($q) => $q->where('BC', $user->BC))
            ->when($search !== '', fn ($q) => $q->where(function ($q) use ($columns, $search) {
                foreach ($columns as $name) {
                    $q->orWhere($name, 'like', "%{$search}%");
                }
            }))
            ->paginate($perPage)
            ->through(fn ($record) => match ($kind) {
                'customer' => $this->option($record->Code, $record->name, [$record->Code, $record->NIC, $record->phone]),
                'supplier' => $this->option($record->Code, $record->name, [$record->Code, $record->phone]),
                'item' => $this->option($record->item_code, $record->item_code, [$record->item_description]),
                'store' => $this->option($record->name, $record->name, [$record->location]),
                'bank' => $this->option($record->bank_name, $record->bank_name, []),
                'branch' => $this->option($record->branch_code, $record->branch_name, [$record->branch_code]),
            });
    }

    /** @return array{value: string, label: string, description: string} */
    private function option(string $value, string $label, array $details): array
    {
        return ['value' => $value, 'label' => $label, 'description' => implode(' · ', array_filter($details, 'filled'))];
    }

    private function customerCode(array $row, User $user): string
    {
        if (filled($row['customer_code'] ?? null)) {
            return Customer::query()->where('Code', $row['customer_code'])->value('Code')
                ?? $this->unmatched('customer_code', "No customer with code {$row['customer_code']}.");
        }
        if (filled($row['customer_nic'] ?? null)) {
            return Customer::query()->where('NIC', $row['customer_nic'])->value('Code')
                ?? $this->unmatched('customer_nic', "No customer with NIC {$row['customer_nic']}. Import customers first or choose the customer.");
        }

        $this->unmatched('customer_code', 'Give the customer_code or customer_nic.');
    }

    private function supplierCode(array $row, User $user): string
    {
        if (filled($row['supplier_code'] ?? null)) {
            return Supplier::query()->where('Code', $row['supplier_code'])->value('Code')
                ?? $this->unmatched('supplier_code', "No supplier with code {$row['supplier_code']}.");
        }
        if (filled($row['supplier_name'] ?? null)) {
            $matches = Supplier::query()->where('name', $row['supplier_name'])->pluck('Code');
            if ($matches->count() !== 1) {
                $this->unmatched('supplier_name', $matches->isEmpty()
                    ? "No supplier named {$row['supplier_name']}. Import suppliers first or choose the supplier."
                    : "More than one supplier is named {$row['supplier_name']}; choose the right one or use supplier_code.");
            }

            return $matches->first();
        }

        $this->unmatched('supplier_code', 'Give the supplier_code or supplier_name.');
    }

    private function itemCode(array $row, User $user): string
    {
        $value = (string) ($row['item_code'] ?? '');
        if ($value === '') {
            $this->unmatched('item_code', 'Give the item_code.');
        }

        return Item::query()->where('item_code', $value)->value('item_code')
            ?? $this->unmatched('item_code', "No item with code {$value}.");
    }

    /** bank_name + branch (code or name) from the Banks & Branches master. */
    private function bankIds(array $row, User $user): array
    {
        $bankName = (string) ($row['bank_name'] ?? '');
        $branchName = (string) ($row['branch'] ?? '');
        $bankIds = $this->bankIdsNamed($bankName, $user);
        if ($bankIds === []) {
            $this->unmatched('bank_name', $bankName === '' ? 'Give the bank_name.' : "Bank \"{$bankName}\" is not in Banks & Branches.");
        }
        if ($branchName === '') {
            $this->unmatched('branch', 'Give the branch.');
        }

        $branches = fn (string $column) => BankBranch::query()
            ->where('BC', $user->BC)
            ->whereIn('bank_id', $bankIds)
            ->whereRaw("LOWER({$column}) = ?", [mb_strtolower($branchName)])
            ->orderBy('id')
            ->get();
        $matches = $branches('branch_code');
        if ($matches->isEmpty()) {
            $matches = $branches('branch_name');
        }
        if ($matches->isEmpty()) {
            $this->unmatched('branch', "Branch \"{$branchName}\" is not set up for {$bankName}.");
        }
        // The same code under two accounts of one bank is the same branch; different codes are not.
        if ($matches->unique(fn (BankBranch $branch) => mb_strtolower($branch->branch_code))->count() > 1) {
            $this->unmatched('branch', "{$bankName} has more than one branch named \"{$branchName}\"; choose the right one or use the branch code.");
        }

        return ['bank_id' => $matches->first()->bank_id, 'bank_branch_id' => $matches->first()->id];
    }

    /** A bank is listed once for each of its accounts. @return array<int, int> */
    private function bankIdsNamed(string $name, User $user): array
    {
        return BankDetail::query()
            ->where('BC', $user->BC)
            ->whereRaw('LOWER(bank_name) = ?', [mb_strtolower(trim($name))])
            ->pluck('id')
            ->all();
    }

    private function storeId(array $row, User $user): int
    {
        $value = (string) ($row['store'] ?? '');
        if ($value === '') {
            $this->unmatched('store', 'Give the store.');
        }
        $stores = fn () => Store::query()->where('BC', $user->BC);

        // A store may have a number as its name, so the name is tried before the id.
        return $stores()->whereRaw('LOWER(name) = ?', [mb_strtolower($value)])->value('id')
            ?? (ctype_digit($value) ? $stores()->whereKey((int) $value)->value('id') : null)
            ?? $this->unmatched('store', "Store \"{$value}\" not found.");
    }

    private function unmatched(string $column, string $message): never
    {
        throw ValidationException::withMessages([$column => $message]);
    }

    private function assertColumns(string $type, array $present): void
    {
        $required = collect(self::TYPES[$type]['columns'])
            ->filter(fn (string $column) => str_ends_with($column, '*'))
            ->map(fn (string $column) => rtrim($column, '*'));
        $missing = $required->diff($present)->values();
        if ($missing->isNotEmpty()) {
            throw ValidationException::withMessages([
                'file' => 'Missing column(s): '.$missing->implode(', ').'. Download the template for the expected header row.',
            ]);
        }
    }

    /**
     * Rows keyed by their line number in the file (header = line 1), each as column => value.
     * Blank rows are skipped. Excel dates become Y-m-d strings.
     *
     * @return array<int, array<string, mixed>>
     */
    private function readRows(UploadedFile $file): array
    {
        $header = null;
        $rows = [];
        foreach (app(SpreadsheetFileReader::class)->rows($file) as $line => $row) {
            $values = array_map(fn ($value) => $this->cell($value), $row);
            if (collect($values)->every(fn ($value) => $value === null)) {
                continue;
            }
            if ($header === null) {
                $header = array_map(fn ($value) => Str::snake(trim(str_replace(['*', '(', ')'], '', (string) $value))), $values);
                continue;
            }
            $assoc = [];
            foreach ($header as $index => $column) {
                if ($column !== '') {
                    $assoc[$column] = $values[$index] ?? null;
                }
            }
            $rows[$line] = $assoc;
        }

        return $rows;
    }

    private function text(mixed $value): ?string
    {
        if (is_float($value) && floor($value) === $value && abs($value) < 1e15) {
            $value = number_format($value, 0, '', '');
        }
        $value = is_scalar($value) ? trim((string) $value) : '';

        return $value === '' ? null : $value;
    }

    private function cell(mixed $value): mixed
    {
        if ($value instanceof DateTimeInterface) {
            return $value->format('Y-m-d');
        }
        if (is_string($value)) {
            $value = trim($value);

            return $value === '' ? null : $value;
        }

        return $value;
    }
}
