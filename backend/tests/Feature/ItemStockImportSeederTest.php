<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\Item;
use App\Models\ItemBatch;
use App\Models\TAccountTran;
use App\Models\TItemMovement;
use App\Services\AccountingService;
use App\Services\InventoryLedgerService;
use Database\Seeders\DatabaseSeeder;
use Database\Seeders\ItemStockImportSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Tests\TestCase;

class ItemStockImportSeederTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        // The workbooks hold cost prices and may be kept out of the repository.
        foreach (['ITEM_LIST_.xls', 'STOCK_IN_HAND_REPORT_.xls'] as $file) {
            if (! is_file(database_path("seeders/data/{$file}"))) {
                $this->markTestSkipped("{$file} is not available.");
            }
        }
    }

    public function test_it_imports_masters_items_and_opening_stock_once(): void
    {
        $this->seed(DatabaseSeeder::class);
        DB::table('m_brands')->insert(['name' => 'Samsung', 'BC' => 'HQ', 'UID' => 'admin']);

        $this->seed(ItemStockImportSeeder::class);

        $this->assertSame(2894, Item::count());
        $this->assertSame(2894, Item::where('item_code', 'like', 'ITM%')->count());
        $this->assertSame('ITM0001', Item::where('item_description', 'ABANS 300L HARD TOP DEEP FREEZER - AFC-300AEL')->value('item_code'));
        $this->assertSame(2894, Item::distinct()->count('item_description'));
        $this->assertSame(0, Item::whereNull('category_id')->orWhereNull('brand_id')->count());
        $this->assertSame(0, Item::whereColumn('min_sales_price', '>', 'max_sales_price')->count());
        $this->assertSame(12, DB::table('departments')->count());
        $this->assertSame(203, DB::table('m_brands')->count());
        $this->assertSame(12, Category::whereNull('parent_id')->count());
        $this->assertSame(2, Category::where('name', 'GRINDER')->count());

        $this->assertSame(1485, ItemBatch::where('batch_no', 'OPENING')->count());
        $this->assertSame(10648, (int) ItemBatch::sum('qty_in_hand'));
        $this->assertSame(10648, (int) TItemMovement::where('trans_code', 'OPS')->sum('qun_in'));
        $this->assertSame(1485, TItemMovement::distinct()->count('trans_no'));
        $this->assertSame('2026-12-28', TItemMovement::firstOrFail()->dDate->format('Y-m-d'));

        $ledger = fn (string $account, string $side) => round((float) TAccountTran::where('trance_type', InventoryLedgerService::OPENING_STOCK)
            ->where('AccCode', $account)->sum($side), 2);
        $this->assertSame(165122116.78, $ledger(AccountingService::INVENTORY, 'dr_amount'));
        $this->assertSame(165122116.78, $ledger(AccountingService::OPENING_BALANCE_EQUITY, 'cr_amount'));

        // Listed on two lines of the report: 128 + 1.
        $fan = Item::with('category.parent', 'brand')->where('item_description', 'SIMSU 16" 50W 5 BLADE STAND FAN SUSF-1642')->firstOrFail();
        $this->assertSame(['FAN', 'ELECTRONICS', 'SIMSU'], [$fan->category->name, $fan->category->parent->name, $fan->brand->name]);
        $this->assertSame(['7490.00', '9990.00'], [$fan->min_sales_price, $fan->max_sales_price]);
        $batch = ItemBatch::where('item_code', $fan->item_code)->firstOrFail();
        $this->assertSame([129, '6575.00', '9990.00'], [$batch->qty_in_hand, $batch->purchase_price, $batch->sales_price]);

        try {
            $this->seed(ItemStockImportSeeder::class);
            $this->fail('A second import must be refused.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString('already been run', $exception->getMessage());
        }
        $this->assertSame(2894, Item::count());
        $this->assertSame(10648, (int) ItemBatch::sum('qty_in_hand'));
    }
}
