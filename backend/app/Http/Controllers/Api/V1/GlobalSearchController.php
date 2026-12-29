<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\Customer;
use App\Models\Item;
use App\Models\MGuarantor;
use App\Models\Supplier;
use App\Models\TCustomerPayment;
use App\Models\THirePurchaseSum;
use App\Models\TInvoiceSum;
use App\Models\TItemSerialMovement;
use App\Models\TPurchaseReturnSum;
use App\Models\TPurchasesSum;
use App\Models\TSalesReturnSum;
use App\Models\User;
use App\Support\Features;
use App\Support\PhoneSearch;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * One search box for the whole system (Ctrl+K palette).
 *
 * Every group is limited to the user's branch and skipped when the user's role
 * cannot read that module, so it never shows what the module pages would hide.
 * Codes, document numbers, NIC, phone and serials are matched by prefix
 * (LIKE 'q%', index friendly); only names and descriptions use LIKE '%q%', and
 * only when the prefix pass did not already fill the group.
 */
class GlobalSearchController extends BaseController
{
    private const MIN_LENGTH = 2;

    private const MAX_LENGTH = 100;

    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['required', 'string', 'min:'.self::MIN_LENGTH, 'max:'.self::MAX_LENGTH],
            'limit' => ['nullable', 'integer', 'min:1', 'max:20'],
        ]);

        $q = trim($validated['q']);
        if (mb_strlen($q) < self::MIN_LENGTH) {
            return $this->successResponse(['query' => $q, 'groups' => []]);
        }

        $user = $request->user();
        $limit = (int) ($validated['limit'] ?? 5);
        $groups = [];

        foreach ($this->groups() as $group) {
            if (! $user->canAccessModule($group['module'])) {
                continue;
            }
            if (isset($group['feature']) && ! $user->isDeveloper() && ! Features::enabled($group['feature'])) {
                continue;
            }

            $items = $group['search']($q, $user, $limit)->values()->all();
            if ($items === []) {
                continue;
            }

            $groups[] = [
                'key' => $group['key'],
                'label' => $group['label'],
                'module' => $group['module'],
                'items' => $items,
            ];
        }

        return $this->successResponse(['query' => $q, 'groups' => $groups]);
    }

    /**
     * @return array<int, array{key: string, label: string, module: string, feature?: string, search: callable(string, User, int): Collection}>
     */
    private function groups(): array
    {
        return [
            [
                'key' => 'customers', 'label' => 'Customers', 'module' => 'customers',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    Customer::class, $user, $q, $limit,
                    select: ['id', 'Code', 'name', 'NIC', 'phone'],
                    prefix: ['Code', 'NIC', 'phone', 'phone2'],
                    contains: ['name'],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->name, $this->join($row->Code, $row->NIC, $row->phone),
                    '/dashboard/customers', $row->Code,
                )),
            ],
            [
                'key' => 'guarantors', 'label' => 'Guarantors', 'module' => 'guarantors',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    MGuarantor::class, $user, $q, $limit,
                    select: ['id', 'Code', 'name', 'NIC', 'phone'],
                    prefix: ['Code', 'NIC', 'phone'],
                    contains: ['name'],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->name, $this->join($row->Code, $row->NIC, $row->phone),
                    '/dashboard/guarantors', $row->Code,
                )),
            ],
            [
                'key' => 'suppliers', 'label' => 'Suppliers', 'module' => 'suppliers',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    Supplier::class, $user, $q, $limit,
                    select: ['id', 'Code', 'name', 'phone'],
                    prefix: ['Code', 'phone'],
                    contains: ['name'],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->name, $this->join($row->Code, $row->phone),
                    '/dashboard/suppliers', $row->Code,
                )),
            ],
            [
                'key' => 'hire_purchase', 'label' => 'HP agreements', 'module' => 'hire-purchase',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    THirePurchaseSum::class, $user, $q, $limit,
                    select: ['id', 'invoice_no', 'agreement_no', 'invoice_date', 'customer_name', 'customer_nic', 'status', 'outstanding_amount'],
                    prefix: ['invoice_no', 'agreement_no', 'reference_no', 'customer_nic', 'customer_phone', 'customer_code'],
                    contains: ['customer_name'],
                )->map(fn ($row) => $this->result(
                    $row->id, $this->join($row->invoice_no, $row->agreement_no),
                    $this->join($row->customer_name, $row->customer_nic, $this->date($row->invoice_date)),
                    '/dashboard/hire-purchase', $row->invoice_no, $row->status,
                )),
            ],
            [
                'key' => 'sales', 'label' => 'Sales invoices', 'module' => 'sales',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    TInvoiceSum::class, $user, $q, $limit,
                    select: ['id', 'Invoice_no', 'Invoice_date', 'Customer_Name', 'Net_Amount', 'status'],
                    prefix: ['Invoice_no', 'reference_no', 'Customer_NIC', 'Customer_Phone', 'customer_code'],
                    contains: ['Customer_Name'],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->Invoice_no,
                    $this->join($row->Customer_Name, $this->date($row->Invoice_date), $this->money($row->Net_Amount)),
                    '/dashboard/sales', $row->Invoice_no, $row->status,
                )),
            ],
            [
                'key' => 'customer_payments', 'label' => 'Customer payments', 'module' => 'sales',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    TCustomerPayment::class, $user, $q, $limit,
                    select: ['id', 'Payment_no', 'Payment_date', 'Customer_Name', 'Payment_Amount'],
                    prefix: ['Payment_no', 'customer_code', 'Customer_NIC'],
                    contains: [],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->Payment_no,
                    $this->join($row->Customer_Name, $this->date($row->Payment_date), $this->money($row->Payment_Amount)),
                    '/dashboard/customer-payments', $row->Payment_no,
                )),
            ],
            [
                'key' => 'sales_returns', 'label' => 'Sales returns', 'module' => 'sales',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    TSalesReturnSum::class, $user, $q, $limit,
                    select: ['id', 'return_no', 'return_date', 'invoice_no', 'net_amount'],
                    prefix: ['return_no', 'invoice_no'],
                    contains: [],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->return_no,
                    $this->join('Invoice '.$row->invoice_no, $this->date($row->return_date), $this->money($row->net_amount)),
                    '/dashboard/sales-returns', $row->return_no,
                )),
            ],
            [
                'key' => 'purchases', 'label' => 'Purchases (GRN)', 'module' => 'purchases',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    TPurchasesSum::class, $user, $q, $limit,
                    select: ['id', 'Invoice_no', 'Ref_no', 'Invoice_date', 'supplier_code', 'Net_Amount'],
                    prefix: ['Invoice_no', 'Ref_no', 'supplier_code', 'purchase_order_no'],
                    contains: [],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->Invoice_no,
                    $this->join($row->supplier_code, $row->Ref_no, $this->date($row->Invoice_date), $this->money($row->Net_Amount)),
                    '/dashboard/purchases', $row->Invoice_no,
                )),
            ],
            [
                'key' => 'purchase_returns', 'label' => 'Purchase returns', 'module' => 'purchases', 'feature' => 'purchase_return',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    TPurchaseReturnSum::class, $user, $q, $limit,
                    select: ['id', 'return_no', 'return_date', 'grn_no', 'supplier_code', 'total_amount'],
                    prefix: ['return_no', 'grn_no'],
                    contains: [],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->return_no,
                    $this->join($row->supplier_code, 'GRN '.$row->grn_no, $this->date($row->return_date)),
                    '/dashboard/purchase-returns', $row->return_no,
                )),
            ],
            [
                'key' => 'items', 'label' => 'Items', 'module' => 'items',
                'search' => fn (string $q, User $user, int $limit) => $this->find(
                    Item::class, $user, $q, $limit,
                    select: ['id', 'item_code', 'item_description', 'barcode', 'standard_sales_price'],
                    prefix: ['item_code', 'barcode'],
                    contains: ['item_description'],
                )->map(fn ($row) => $this->result(
                    $row->id, $row->item_description,
                    $this->join($row->item_code, $row->barcode, $this->money($row->standard_sales_price)),
                    '/dashboard/items', $row->item_code,
                )),
            ],
            [
                'key' => 'serials', 'label' => 'Serial numbers', 'module' => 'warranty-lookup',
                'search' => fn (string $q, User $user, int $limit) => $this->findSerials($user, $q, $limit),
            ],
        ];
    }

    /**
     * Prefix match on the key columns first; fill any remaining slots with a
     * name "contains" match. Newest rows first.
     *
     * @param  class-string<Model>  $model
     * @param  array<int, string>  $select
     * @param  array<int, string>  $prefix
     * @param  array<int, string>  $contains
     */
    private function find(string $model, User $user, string $q, int $limit, array $select, array $prefix, array $contains): Collection
    {
        $terms = PhoneSearch::terms($q);
        // Items, customers, suppliers and guarantors are shared by every branch; documents belong to one.
        $shared = in_array($model, [Item::class, Customer::class, Supplier::class, MGuarantor::class], true);
        $base = fn () => $model::query()->when(! $shared, fn ($query) => $query->where('BC', $user->BC))->select($select)->orderByDesc('id');

        $rows = $base()
            ->where(function ($where) use ($prefix, $terms) {
                foreach ($prefix as $column) {
                    foreach ($terms as $term) {
                        $where->orWhere($column, 'like', $term.'%');
                    }
                }
            })
            ->limit($limit)
            ->get();

        if ($contains !== [] && $rows->count() < $limit) {
            $more = $base()
                ->when($rows->isNotEmpty(), fn ($query) => $query->whereNotIn('id', $rows->pluck('id')))
                ->where(function ($where) use ($contains, $q) {
                    foreach ($contains as $column) {
                        $where->orWhere($column, 'like', '%'.$q.'%');
                    }
                })
                ->limit($limit - $rows->count())
                ->get();

            $rows = $rows->concat($more);
        }

        return $rows;
    }

    private function findSerials(User $user, string $q, int $limit): Collection
    {
        return TItemSerialMovement::query()
            ->where('bc', $user->BC)
            ->where('item_serial_no', 'like', $q.'%')
            ->groupBy('item_serial_no')
            ->orderBy('item_serial_no')
            ->limit($limit)
            ->get([
                'item_serial_no',
                DB::raw('MAX(item_code) as item_code'),
                DB::raw('MAX(item_description) as item_description'),
            ])
            ->map(fn ($row) => [
                'id' => $row->item_serial_no,
                'title' => $row->item_serial_no,
                'subtitle' => $this->join($row->item_code, $row->item_description),
                'href' => '/dashboard/warranty-lookup?serial='.rawurlencode((string) $row->item_serial_no),
                'badge' => null,
            ]);
    }

    /** @return array{id: int|string, title: string, subtitle: string, href: string, badge: ?string} */
    private function result(int|string $id, ?string $title, string $subtitle, string $page, ?string $key, ?string $badge = null): array
    {
        return [
            'id' => $id,
            'title' => (string) ($title ?: $key),
            'subtitle' => $subtitle,
            'href' => $page.'?q='.rawurlencode((string) $key),
            'badge' => $badge ?: null,
        ];
    }

    private function join(mixed ...$parts): string
    {
        return implode(' · ', array_filter(array_map(fn ($part) => trim((string) $part), $parts), fn ($part) => $part !== ''));
    }

    private function date(mixed $value): string
    {
        if (! $value) {
            return '';
        }

        return substr((string) ($value instanceof \DateTimeInterface ? $value->format('Y-m-d') : $value), 0, 10);
    }

    private function money(mixed $value): string
    {
        return $value === null || $value === '' ? '' : 'LKR '.number_format((float) $value, 2);
    }
}
