<?php

namespace Tests\Feature;

use App\Models\BranchDel;
use App\Models\BranchTransfer;
use App\Models\Customer;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\Role;
use App\Models\Store;
use App\Models\User;
use App\Models\UserBranch;
use App\Services\AccountingService as A;
use App\Services\StockService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BranchTransferTest extends TestCase
{
    use RefreshDatabase;

    private User $user;
    private Store $hqStore;
    private Store $kandyStore;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Administrator']);
        BranchDel::create(['bccode' => 'HQ', 'name' => 'Head Office', 'phone' => '0112345678']);
        BranchDel::create(['bccode' => 'KDY', 'name' => 'Kandy', 'phone' => '0812345678']);
        $this->user = User::create([
            'username' => 'admin', 'email' => 'admin@example.com', 'password' => 'password',
            'role_id' => $role->id, 'BC' => 'HQ',
        ]);
        UserBranch::create(['user_id' => $this->user->id, 'BC' => 'HQ']);
        UserBranch::create(['user_id' => $this->user->id, 'BC' => 'KDY']);

        $this->hqStore = Store::create(['name' => 'Main Store', 'BC' => 'HQ', 'UID' => 'admin']);
        $this->kandyStore = Store::create(['name' => 'Kandy Store', 'BC' => 'KDY', 'UID' => 'admin']);

        Item::create([
            'item_code' => 'ITEM-001', 'item_description' => 'Rice cooker', 'is_batch' => false, 'is_serialized' => false,
            'reorder_level' => 0, 'standard_purchase_price' => 1000, 'standard_sales_price' => 1500, 'BC' => 'HQ', 'UID' => 'admin',
        ]);
        Item::create([
            'item_code' => 'TV-1', 'item_description' => 'Television', 'is_batch' => true, 'is_serialized' => true,
            'reorder_level' => 0, 'standard_purchase_price' => 40000, 'standard_sales_price' => 55000, 'BC' => 'HQ', 'UID' => 'admin',
        ]);

        $stock = app(StockService::class);
        $stock->receiveStock('OPS-1', 'OPS', 'ITEM-001', null, $this->hqStore->id, 2, 1000, 1500, 'HQ', 'admin');
        $stock->receiveStock('OPS-2', 'OPS', 'TV-1', 'B1', $this->hqStore->id, 2, 40000, 56000, 'HQ', 'admin', ['SN-1', 'SN-2']);

        Sanctum::actingAs($this->user);
    }

    private function switchTo(string $bc): void
    {
        $this->postJson('/api/v1/switch-branch', ['bc' => $bc])->assertOk();
        $this->user->refresh();
        Sanctum::actingAs($this->user);
    }

    private function balance(string $bc, string $account): float
    {
        return round((float) DB::table('t_account_trans')->where('BC', $bc)->where('AccCode', $account)
            ->sum(DB::raw('dr_amount - cr_amount')), 2);
    }

    private function qty(string $bc, string $itemCode): int
    {
        return (int) DB::table('t_item_movements')->where('BC', $bc)->where('item_code', $itemCode)->sum(DB::raw('qun_in - qun_out'));
    }

    private function send(array $lines): array
    {
        return $this->postJson('/api/v1/branch-transfers', [
            'to_bc' => 'KDY', 'from_store_id' => $this->hqStore->id, 'note' => 'Customer waiting in Kandy', 'lines' => $lines,
        ])->assertCreated()->json('data');
    }

    public function test_kandy_sees_hq_stock_then_receives_a_transfer_and_sells_it(): void
    {
        // Kandy has no ITEM-001; HQ has 2.
        $this->switchTo('KDY');
        $this->getJson('/api/v1/stock?search=ITEM-001')->assertOk()->assertJsonPath('data.0.total_qty', 0);
        $this->getJson('/api/v1/stock/ITEM-001/branches')
            ->assertOk()
            ->assertJsonPath('data.0.bccode', 'HQ')
            ->assertJsonPath('data.0.qty_in_hand', 2)
            ->assertJsonPath('data.0.phone', '0112345678');

        // HQ sends one: it leaves HQ and is in transit.
        $this->switchTo('HQ');
        $transfer = $this->send([['item_code' => 'ITEM-001', 'qty' => 1]]);
        $this->assertSame('in_transit', $transfer['status']);
        $this->assertSame(1, $this->qty('HQ', 'ITEM-001'));
        $this->assertSame(0, $this->qty('KDY', 'ITEM-001'));
        $this->assertSame(1000.0, $this->balance('HQ', A::STOCK_IN_TRANSIT));

        // HQ cannot receive its own transfer.
        $this->postJson("/api/v1/branch-transfers/{$transfer['id']}/receive", ['to_store_id' => $this->hqStore->id])
            ->assertUnprocessable();

        $this->switchTo('KDY');
        $this->getJson('/api/v1/branch-transfers/options')->assertOk()->assertJsonPath('data.incoming_in_transit', 1);
        $this->getJson('/api/v1/stock/ITEM-001/branches')->assertJsonPath('data.0.qty_in_hand', 1);
        $this->postJson("/api/v1/branch-transfers/{$transfer['id']}/receive", ['to_store_id' => $this->hqStore->id])
            ->assertUnprocessable()->assertJsonValidationErrors('to_store_id');
        $this->postJson("/api/v1/branch-transfers/{$transfer['id']}/receive", ['to_store_id' => $this->kandyStore->id])
            ->assertOk()
            ->assertJsonPath('data.status', 'received');
        $this->postJson("/api/v1/branch-transfers/{$transfer['id']}/receive", ['to_store_id' => $this->kandyStore->id])
            ->assertUnprocessable();

        $this->assertSame(1, $this->qty('KDY', 'ITEM-001'));
        // Each branch's books balance; the inter-branch account nets to zero.
        $this->assertSame(0.0, $this->balance('HQ', A::STOCK_IN_TRANSIT));
        $this->assertSame(1000.0, $this->balance('HQ', A::INTER_BRANCH));
        $this->assertSame(-1000.0, $this->balance('KDY', A::INTER_BRANCH));
        $this->assertSame(1000.0, $this->balance('KDY', A::INVENTORY));

        // Kandy sells it to a customer registered at HQ.
        Customer::create(['Code' => 'CUS-1', 'name' => 'Nimal', 'NIC' => '901234567V', 'advance_balance' => 0, 'BC' => 'HQ', 'UID' => 'admin']);
        $this->postJson('/api/v1/sales-invoices', [
            'invoice_date' => now()->toDateString(),
            'customer_code' => 'CUS-1',
            'store_id' => $this->kandyStore->id,
            'cash_payment' => 1500,
            'items' => [['item_code' => 'ITEM-001', 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame(0, $this->qty('KDY', 'ITEM-001'));
    }

    public function test_batch_and_serials_carry_their_prices_and_cannot_be_sold_while_in_transit(): void
    {
        $transfer = $this->send([['item_code' => 'TV-1', 'batch_no' => 'B1', 'qty' => 1, 'serial_numbers' => ['SN-2']]]);
        $this->assertSame(40000.0, (float) $transfer['total_cost']);

        // SN-2 has left HQ, so it cannot be sent (or sold) again.
        $this->postJson('/api/v1/branch-transfers', [
            'to_bc' => 'KDY', 'from_store_id' => $this->hqStore->id,
            'lines' => [['item_code' => 'TV-1', 'batch_no' => 'B1', 'qty' => 1, 'serial_numbers' => ['SN-2']]],
        ])->assertUnprocessable();

        $this->switchTo('KDY');
        $this->postJson("/api/v1/branch-transfers/{$transfer['id']}/receive", ['to_store_id' => $this->kandyStore->id])->assertOk();

        $batch = ItemBatch::where('BC', 'KDY')->where('item_code', 'TV-1')->where('batch_no', 'B1')->firstOrFail();
        $this->assertSame(1, (int) $batch->qty_in_hand);
        $this->assertSame(40000.0, (float) $batch->purchase_price);
        $this->assertSame(56000.0, (float) $batch->sales_price);
        $this->assertSame(1, (int) DB::table('t_item_serial_movements')->where('bc', 'KDY')->where('item_serial_no', 'SN-2')->sum(DB::raw('qun_in - qun_out')));
        $this->assertSame(0, (int) DB::table('t_item_serial_movements')->where('bc', 'HQ')->where('item_serial_no', 'SN-2')->sum(DB::raw('qun_in - qun_out')));
    }

    public function test_cancel_and_reject_return_the_stock_to_the_sending_store(): void
    {
        $first = $this->send([['item_code' => 'ITEM-001', 'qty' => 1]]);
        $second = $this->send([['item_code' => 'ITEM-001', 'qty' => 1]]);
        $this->assertSame(0, $this->qty('HQ', 'ITEM-001'));

        $this->postJson("/api/v1/branch-transfers/{$first['id']}/cancel", ['reason' => 'Customer bought elsewhere'])
            ->assertOk()->assertJsonPath('data.status', 'cancelled');
        // The receiver cannot cancel; the sender cannot reject.
        $this->postJson("/api/v1/branch-transfers/{$second['id']}/reject", ['reason' => 'no'])->assertUnprocessable();

        $this->switchTo('KDY');
        $this->postJson("/api/v1/branch-transfers/{$second['id']}/cancel", ['reason' => 'no'])->assertUnprocessable();
        $this->postJson("/api/v1/branch-transfers/{$second['id']}/reject", ['reason' => 'Wrong item sent'])
            ->assertOk()->assertJsonPath('data.status', 'rejected');
        $this->postJson("/api/v1/branch-transfers/{$first['id']}/receive", ['to_store_id' => $this->kandyStore->id])
            ->assertUnprocessable();

        $this->assertSame(2, $this->qty('HQ', 'ITEM-001'));
        $this->assertSame(0, $this->qty('KDY', 'ITEM-001'));
        $this->assertSame(0.0, $this->balance('HQ', A::STOCK_IN_TRANSIT));
        $this->assertSame(0.0, $this->balance('HQ', A::INTER_BRANCH));
        $this->assertSame(0.0, $this->balance('KDY', A::INVENTORY));
        $this->assertSame(2, BranchTransfer::query()->whereIn('status', ['cancelled', 'rejected'])->count());
    }

    public function test_send_is_validated(): void
    {
        $this->postJson('/api/v1/branch-transfers', [
            'to_bc' => 'HQ', 'from_store_id' => $this->hqStore->id, 'lines' => [['item_code' => 'ITEM-001', 'qty' => 1]],
        ])->assertUnprocessable()->assertJsonValidationErrors('to_bc');
        $this->postJson('/api/v1/branch-transfers', [
            'to_bc' => 'KDY', 'from_store_id' => $this->kandyStore->id, 'lines' => [['item_code' => 'ITEM-001', 'qty' => 1]],
        ])->assertUnprocessable()->assertJsonValidationErrors('from_store_id');
        $this->postJson('/api/v1/branch-transfers', [
            'to_bc' => 'KDY', 'from_store_id' => $this->hqStore->id, 'lines' => [['item_code' => 'ITEM-001', 'qty' => 5]],
        ])->assertUnprocessable()->assertJsonValidationErrors('lines.0.qty');

        // A failed send leaves nothing behind.
        $this->assertSame(2, $this->qty('HQ', 'ITEM-001'));
        $this->assertSame(0, BranchTransfer::query()->count());
    }
}
