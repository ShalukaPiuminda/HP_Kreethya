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
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use DateTimeInterface;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use OpenSpout\Reader\CSV\Reader as CsvReader;
use OpenSpout\Reader\XLSX\Reader as XlsxReader;

/**
 * Excel / CSV upload for go-live data. Every row goes through the same validation and posting
 * as the matching screen (the controller action is called with the row as its request), all
 * rows inside one transaction: if any row fails, nothing is saved and every failing row is
 * reported with its line number.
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

    /**
     * Imports every row or none. On failure `errors` lists each failing row (file line number
     * and messages) and nothing is saved.
     *
     * @return array{type: string, rows: int, imported: int, errors: array<int, array{row: int, messages: array<int, string>}>}
     */
    public function import(string $type, UploadedFile $file, User $user): array
    {
        $rows = $this->readRows($file);
        if ($rows === []) {
            throw ValidationException::withMessages(['file' => 'The file has no data rows under the header row.']);
        }
        if (count($rows) > self::MAX_ROWS) {
            throw ValidationException::withMessages(['file' => 'At most '.self::MAX_ROWS.' rows can be imported at once. Split the file.']);
        }
        $this->assertColumns($type, array_keys($rows[array_key_first($rows)]));

        $errors = [];
        $originalRequest = app('request');
        DB::beginTransaction();
        try {
            foreach ($rows as $line => $row) {
                try {
                    DB::transaction(fn () => $this->importRow($type, $row, $user));
                } catch (ValidationException $exception) {
                    $errors[] = [
                        'row' => $line,
                        'messages' => collect($exception->errors())->flatten()->unique()->values()->all(),
                    ];
                }
            }
            $errors === [] ? DB::commit() : DB::rollBack();
        } catch (\Throwable $exception) {
            DB::rollBack();
            throw $exception;
        } finally {
            app()->instance('request', $originalRequest);
        }

        return [
            'type' => $type,
            'rows' => count($rows),
            'imported' => $errors === [] ? count($rows) : 0,
            'errors' => $errors,
        ];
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

    private function importRow(string $type, array $row, User $user): void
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
                'customer_code' => $this->customerCode($row, $user),
                'reference_no' => $row['reference_no'] ?? null,
                'invoice_date' => $row['invoice_date'] ?? null,
                'due_date' => $row['due_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'note' => $row['note'] ?? null,
            ])),
            'supplier_balances' => app(OpeningBalanceController::class)->storeSupplier($this->request($user, [
                'supplier_code' => $this->supplierCode($row, $user),
                'reference_no' => $row['reference_no'] ?? null,
                'invoice_date' => $row['invoice_date'] ?? null,
                'due_date' => $row['due_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'note' => $row['note'] ?? null,
            ])),
            'cheques' => app(OpeningBalanceController::class)->storeCheque($this->request($user, [
                'customer_code' => $this->customerCode($row, $user),
                ...$this->bankIds($row, $user),
                'cheque_no' => $row['cheque_no'] ?? null,
                'account_no' => $row['account_no'] ?? null,
                'due_date' => $row['due_date'] ?? null,
                'received_date' => $row['received_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'reference_no' => $row['reference_no'] ?? null,
            ])),
            'advances' => app(OpeningBalanceController::class)->storeAdvance($this->request($user, [
                'customer_code' => $this->customerCode($row, $user),
                'payment_date' => $row['payment_date'] ?? null,
                'amount' => $row['amount'] ?? null,
                'reference_no' => $row['reference_no'] ?? null,
                'note' => $row['note'] ?? null,
            ])),
            'stock' => app(StockController::class)->receive($this->request($user, array_filter([
                'item_code' => $row['item_code'] ?? null,
                'store_id' => $this->storeId($row, $user),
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

    private function customerCode(array $row, User $user): ?string
    {
        if (filled($row['customer_code'] ?? null)) {
            return (string) $row['customer_code'];
        }
        if (filled($row['customer_nic'] ?? null)) {
            $code = Customer::query()->where('BC', $user->BC)->where('NIC', trim((string) $row['customer_nic']))->value('Code');
            if (! $code) {
                throw ValidationException::withMessages(['customer_nic' => "No customer with NIC {$row['customer_nic']}. Import customers first."]);
            }

            return $code;
        }

        throw ValidationException::withMessages(['customer_code' => 'Give the customer_code or customer_nic.']);
    }

    private function supplierCode(array $row, User $user): ?string
    {
        if (filled($row['supplier_code'] ?? null)) {
            return (string) $row['supplier_code'];
        }
        if (filled($row['supplier_name'] ?? null)) {
            $matches = Supplier::query()->where('BC', $user->BC)->where('name', trim((string) $row['supplier_name']))->pluck('Code');
            if ($matches->count() !== 1) {
                throw ValidationException::withMessages(['supplier_name' => $matches->isEmpty()
                    ? "No supplier named {$row['supplier_name']}. Import suppliers first."
                    : "More than one supplier is named {$row['supplier_name']}; use supplier_code."]);
            }

            return $matches->first();
        }

        throw ValidationException::withMessages(['supplier_code' => 'Give the supplier_code or supplier_name.']);
    }

    /** bank_name + branch (code or name) from the Banks & Branches master. */
    private function bankIds(array $row, User $user): array
    {
        $bank = BankDetail::query()
            ->where('BC', $user->BC)
            ->whereRaw('LOWER(bank_name) = ?', [mb_strtolower(trim((string) ($row['bank_name'] ?? '')))])
            ->first();
        if (! $bank) {
            throw ValidationException::withMessages(['bank_name' => "Bank \"{$row['bank_name']}\" is not in Banks & Branches."]);
        }
        $branchValue = mb_strtolower(trim((string) ($row['branch'] ?? '')));
        $branch = BankBranch::query()
            ->where('BC', $user->BC)
            ->where('bank_id', $bank->id)
            ->where(fn ($q) => $q->whereRaw('LOWER(branch_code) = ?', [$branchValue])->orWhereRaw('LOWER(branch_name) = ?', [$branchValue]))
            ->first();
        if (! $branch) {
            throw ValidationException::withMessages(['branch' => "Branch \"{$row['branch']}\" is not set up for {$bank->bank_name}."]);
        }

        return ['bank_id' => $bank->id, 'bank_branch_id' => $branch->id];
    }

    private function storeId(array $row, User $user): ?int
    {
        $value = trim((string) ($row['store'] ?? ''));
        $store = Store::query()
            ->where('BC', $user->BC)
            ->where(fn ($q) => $q->whereRaw('LOWER(name) = ?', [mb_strtolower($value)])->orWhere('id', ctype_digit($value) ? (int) $value : 0))
            ->first();
        if (! $store) {
            throw ValidationException::withMessages(['store' => "Store \"{$value}\" not found."]);
        }

        return $store->id;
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
        $extension = strtolower($file->getClientOriginalExtension());
        $reader = match ($extension) {
            'xlsx' => new XlsxReader(),
            'csv', 'txt' => new CsvReader(),
            default => throw ValidationException::withMessages(['file' => 'Upload an .xlsx or .csv file.']),
        };

        $reader->open($file->getRealPath());
        $header = null;
        $rows = [];
        try {
            foreach ($reader->getSheetIterator() as $sheet) {
                foreach ($sheet->getRowIterator() as $line => $row) {
                    $values = array_map(fn ($value) => $this->cell($value), $row->toArray());
                    if ($header === null) {
                        $header = array_map(fn ($value) => Str::snake(trim(str_replace(['*', '(', ')'], '', (string) $value))), $values);
                        continue;
                    }
                    if (collect($values)->every(fn ($value) => $value === null)) {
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
                break; // First sheet only.
            }
        } finally {
            $reader->close();
        }

        return $rows;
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
