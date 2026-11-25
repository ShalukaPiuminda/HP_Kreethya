<?php

namespace App\Services;

use App\Models\Item;
use App\Models\ItemBatch;
use App\Support\Features;
use Illuminate\Validation\ValidationException;

/**
 * Wholesale / retail price resolution for items that have wholesale pricing enabled.
 * Items without it always price as retail (the existing sales price).
 */
class ItemPricingService
{
    public const RETAIL = 'retail';
    public const WHOLESALE = 'wholesale';

    public function normalizePriceType(Item $item, ?string $type): string
    {
        return $item->wholesale_enabled && $type === self::WHOLESALE
            ? self::WHOLESALE
            : self::RETAIL;
    }

    public function batchPrice(ItemBatch $batch, string $type): float
    {
        if ($type === self::WHOLESALE && $batch->wholesale_price !== null) {
            return (float) $batch->wholesale_price;
        }

        return (float) $batch->sales_price;
    }

    public function standardPrice(Item $item, string $type): float
    {
        if ($type === self::WHOLESALE && $item->standard_wholesale_price !== null) {
            return (float) $item->standard_wholesale_price;
        }

        return (float) $item->standard_sales_price;
    }

    /**
     * Enforces the selected tier's quantity and price range. No-op for items
     * without wholesale pricing (those use the generic sales criteria instead).
     */
    public function assertTierRules(Item $item, string $type, int $qty, float $unitPrice, int|string $index, ?ItemBatch $batch = null): void
    {
        if (! $item->wholesale_enabled) {
            return;
        }

        $label = $type === self::WHOLESALE ? 'wholesale' : 'retail';
        $rangeOwner = $item->is_batch ? $batch : $item;
        if (! $rangeOwner) {
            return;
        }

        $minQty = $rangeOwner->getAttribute("{$type}_min_qty");
        $maxQty = $rangeOwner->getAttribute("{$type}_max_qty");
        $minPrice = $rangeOwner->getAttribute("{$type}_min_price");
        $maxPrice = $rangeOwner->getAttribute("{$type}_max_price");

        if ($minQty !== null && $qty < (int) $minQty) {
            throw ValidationException::withMessages([
                "items.{$index}.qty" => "Minimum {$label} quantity for {$item->item_description} is {$minQty}.",
            ]);
        }

        if ($maxQty !== null && $qty > (int) $maxQty) {
            throw ValidationException::withMessages([
                "items.{$index}.qty" => "Maximum {$label} quantity for {$item->item_description} is {$maxQty}.",
            ]);
        }

        if ($minPrice !== null && $unitPrice < (float) $minPrice) {
            throw ValidationException::withMessages([
                "items.{$index}.unit_price" => "Minimum {$label} price for {$item->item_description} is {$minPrice}.",
            ]);
        }

        if ($maxPrice !== null && $unitPrice > (float) $maxPrice) {
            if (! Features::enabled(Features::SELL_ABOVE_MAX_PRICE)) {
                throw ValidationException::withMessages([
                    "items.{$index}.unit_price" => "Maximum {$label} price for {$item->item_description} is {$maxPrice}.",
                ]);
            }
        }
    }
}
