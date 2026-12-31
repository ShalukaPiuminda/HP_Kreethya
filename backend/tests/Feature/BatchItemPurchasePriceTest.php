<?php

namespace Tests\Feature;

use App\Models\Item;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BatchItemPurchasePriceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $role = Role::create(['name' => Role::SUPER_ADMIN, 'description' => 'Test administrator']);
        Sanctum::actingAs(User::create([
            'username' => 'hq-admin',
            'email' => 'hq@example.com',
            'password' => 'password',
            'role_id' => $role->id,
            'BC' => 'HQ',
        ]));
    }

    public function test_editing_a_batch_item_keeps_its_purchase_price(): void
    {
        $id = $this->createItem(['is_batch' => true, 'standard_purchase_price' => 500]);
        $this->assertSame('0.00', Item::findOrFail($id)->standard_purchase_price);

        // As the opening import stores it.
        Item::whereKey($id)->update(['standard_purchase_price' => 6575]);

        // The item form always sends 0 for batch items.
        $this->putJson("/api/v1/items/{$id}", [
            'item_description' => 'Renamed fan',
            'is_batch' => true,
            'standard_purchase_price' => 0,
            'standard_sales_price' => 0,
        ])->assertOk();

        $item = Item::findOrFail($id);
        $this->assertSame(['Renamed fan', '6575.00', '0.00'], [$item->item_description, $item->standard_purchase_price, $item->standard_sales_price]);
    }

    public function test_switching_an_item_to_batch_clears_its_purchase_price(): void
    {
        $id = $this->createItem(['standard_purchase_price' => 100, 'standard_sales_price' => 150]);

        $this->putJson("/api/v1/items/{$id}", ['item_description' => 'Fan', 'is_batch' => true])->assertOk();

        $this->assertSame('0.00', Item::findOrFail($id)->standard_purchase_price);
    }

    private function createItem(array $values): int
    {
        return $this->postJson('/api/v1/items', ['item_description' => 'Fan', ...$values])->assertCreated()->json('data.id');
    }
}
