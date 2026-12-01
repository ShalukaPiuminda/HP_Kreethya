<?php

namespace Tests\Feature;

use App\Models\Item;
use App\Models\Role;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\TItemMovement;
use App\Models\TPurchasesSum;
use App\Models\User;
use App\Support\Features;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PurchaseReturnTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Supplier $supplier;
    private Store $store;
    private Item $standardItem;
    private Item $serialItem;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        $this->user = User::create([
            'username' => 'admin',
            'email' => 'admin@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]);
        $this->supplier = Supplier::create([
            'Code' => 'SUP0001', 'name' => 'Main Supplier', 'phone' => '0112000000',
            'address' => 'Colombo', 'type' => 'normal', 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->store = Store::create(['name' => 'Main Store', 'location' => 'HQ', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->standardItem = Item::create([
            'item_code' => 'ITM-STANDARD', 'item_description' => 'Standard Item', 'is_batch' => false,
            'is_serialized' => false, 'reorder_level' => 0, 'standard_purchase_price' => 100,
            'standard_sales_price' => 150, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        $this->serialItem = Item::create([
            'item_code' => 'ITM-SERIAL', 'item_description' => 'Serial Item', 'is_batch' => false,
            'is_serialized' => true, 'reorder_level' => 0, 'standard_purchase_price' => 1000,
            'standard_sales_price' => 1500, 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        Sanctum::actingAs($this->user);
    }

    private function createGrn(array $overrides = []): TPurchasesSum
    {
        $grnNo = $this->postJson('/api/v1/purchase-receipts', array_merge([
            'invoice_date' => '2026-12-01',
            'supplier_code' => $this->supplier->Code,
            'store_id' => $this->store->id,
            'items' => [
                ['item_code' => $this->standardItem->item_code, 'qty' => 10, 'free_qty' => 0, 'unit_price' => 100, 'sales_price' => 150],
                ['item_code' => $this->serialItem->item_code, 'qty' => 2, 'unit_price' => 1000, 'sales_price' => 1500, 'serial_numbers' => ['SN-1', 'SN-2']],
            ],
        ], $overrides))->assertCreated()->json('data.Invoice_no');

        return TPurchasesSum::query()->with('details')->where('Invoice_no', $grnNo)->firstOrFail();
    }

    private function detailId(TPurchasesSum $grn, string $itemCode): int
    {
        return (int) $grn->details->firstWhere('Item_code', $itemCode)->id;
    }

    private function stockOf(string $itemCode): int
    {
        return (int) TItemMovement::query()->where('item_code', $itemCode)->sum('qun_in')
            - (int) TItemMovement::query()->where('item_code', $itemCode)->sum('qun_out');
    }

    public function test_routes_are_locked_until_feature_is_enabled(): void
    {
        $this->getJson('/api/v1/purchase-returns')
            ->assertForbidden()
            ->assertJsonPath('feature_locked', true)
            ->assertJsonPath('feature', Features::PURCHASE_RETURN);

        $this->postJson('/api/v1/purchase-returns', [])
            ->assertForbidden()
            ->assertJsonPath('feature', Features::PURCHASE_RETURN);
    }

    public function test_partial_return_reduces_stock_and_supplier_payable(): void
    {
        $this->enableFeatures(Features::PURCHASE_RETURN);
        $grn = $this->createGrn();

        $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-12-02',
            'grn_no' => $grn->Invoice_no,
            'reason' => 'Damaged',
            'items' => [
                ['purchase_detail_id' => $this->detailId($grn, 'ITM-STANDARD'), 'qty' => 3],
                ['purchase_detail_id' => $this->detailId($grn, 'ITM-SERIAL'), 'qty' => 1, 'serial_numbers' => ['SN-2']],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.total_amount', '1300.00')
            ->assertJsonPath('data.payable_adjustment', '1300.00')
            ->assertJsonPath('data.refund_amount', '0.00');

        $this->assertSame(7, $this->stockOf('ITM-STANDARD'));
        $this->assertSame(1, $this->stockOf('ITM-SERIAL'));
        $this->assertDatabaseHas('t_item_movements', ['trans_code' => 'PUR-RET', 'item_code' => 'ITM-STANDARD', 'qun_out' => 3]);
        $this->assertEqualsWithDelta(1300, (float) $grn->fresh()->returned_amount, 0.001);
        $this->assertDatabaseHas('t_sup_purchase_trances', ['trance_type' => 'PURCHASE_RETURN', 'dr_amount' => 1300]);

        $this->getJson("/api/v1/supplier-payments/outstanding?supplier_code={$this->supplier->Code}")
            ->assertOk()
            ->assertJsonPath('data.total_outstanding', 1700);
    }

    public function test_cannot_return_more_than_received_or_foreign_serials(): void
    {
        $this->enableFeatures(Features::PURCHASE_RETURN);
        $grn = $this->createGrn();
        $standardLine = $this->detailId($grn, 'ITM-STANDARD');

        $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-12-02',
            'grn_no' => $grn->Invoice_no,
            'items' => [['purchase_detail_id' => $standardLine, 'qty' => 6]],
        ])->assertCreated();

        $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-12-02',
            'grn_no' => $grn->Invoice_no,
            'items' => [['purchase_detail_id' => $standardLine, 'qty' => 5]],
        ])->assertUnprocessable()->assertJsonValidationErrors('items.0.qty');

        $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-12-02',
            'grn_no' => $grn->Invoice_no,
            'items' => [['purchase_detail_id' => $this->detailId($grn, 'ITM-SERIAL'), 'qty' => 1, 'serial_numbers' => ['SN-OTHER']]],
        ])->assertUnprocessable()->assertJsonValidationErrors('items.0.serial_numbers');
    }

    public function test_grn_and_return_print_data_and_designs_are_available(): void
    {
        $this->enableFeatures(Features::PURCHASE_RETURN);
        $grn = $this->createGrn();

        $this->getJson("/api/v1/purchase-receipts/{$grn->id}/print-data")
            ->assertOk()
            ->assertJsonPath('data.receipt.Invoice_no', $grn->Invoice_no)
            ->assertJsonPath('data.receipt.supplier.name', 'Main Supplier')
            ->assertJsonCount(2, 'data.receipt.details');

        $returnId = $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-12-02',
            'grn_no' => $grn->Invoice_no,
            'reason' => 'Damaged',
            'items' => [['purchase_detail_id' => $this->detailId($grn, 'ITM-STANDARD'), 'qty' => 3]],
        ])->assertCreated()->json('data.id');

        $this->getJson("/api/v1/purchase-returns/{$returnId}/print-data")
            ->assertOk()
            ->assertJsonPath('data.purchase_return.grn_no', $grn->Invoice_no)
            ->assertJsonPath('data.purchase_return.purchase.Invoice_no', $grn->Invoice_no)
            ->assertJsonPath('data.purchase_return.details.0.item.item_description', 'Standard Item');

        $this->getJson('/api/v1/print-designs/purchase_grn')->assertOk()->assertJsonPath('data.template', null);
        $this->getJson('/api/v1/print-designs/purchase_return')->assertOk()->assertJsonPath('data.template', null);
    }

    public function test_return_on_fully_paid_grn_records_supplier_refund(): void
    {
        $this->enableFeatures(Features::PURCHASE_RETURN);
        $grn = $this->createGrn([
            'cash_payment' => 1000,
            'items' => [['item_code' => $this->standardItem->item_code, 'qty' => 10, 'unit_price' => 100, 'sales_price' => 150]],
        ]);

        $this->postJson('/api/v1/purchase-returns', [
            'return_date' => '2026-12-02',
            'grn_no' => $grn->Invoice_no,
            'refund_method' => 'bank_transfer',
            'items' => [['purchase_detail_id' => $this->detailId($grn, 'ITM-STANDARD'), 'qty' => 2]],
        ])->assertCreated()
            ->assertJsonPath('data.payable_adjustment', '0.00')
            ->assertJsonPath('data.refund_amount', '200.00')
            ->assertJsonPath('data.refund_method', 'bank_transfer');

        $this->assertDatabaseHas('t_sup_purchase_trances', ['trance_type' => 'PUR_RETURN_REFUND', 'cr_amount' => 200]);
        $this->assertSame('paid', $grn->fresh()->payment_status);
    }
}
