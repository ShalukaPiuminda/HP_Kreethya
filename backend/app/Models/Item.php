<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Item extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 'items';
    protected $fillable = ['item_code', 'item_description', 'barcode', 'category_id', 'brand_id', 'make_id', 'color_id', 'is_batch', 'default_batch_price_mode', 'is_serialized', 'has_warranty', 'warranty_period', 'warranty_unit', 'supplier_warranty_period', 'supplier_warranty_unit', 'warranty_terms', 'reorder_level', 'sales_criteria_enabled', 'min_sales_qty', 'max_sales_qty', 'min_sales_price', 'max_sales_price', 'wholesale_enabled', 'standard_wholesale_price', 'retail_min_qty', 'retail_max_qty', 'retail_min_price', 'retail_max_price', 'wholesale_min_qty', 'wholesale_max_qty', 'wholesale_min_price', 'wholesale_max_price', 'standard_purchase_price', 'standard_sales_price', 'BC', 'UID'];
    public $timestamps = false;

    protected $casts = [
        'is_batch' => 'boolean',
        'is_serialized' => 'boolean',
        'has_warranty' => 'boolean',
        'warranty_period' => 'integer',
        'supplier_warranty_period' => 'integer',
        'reorder_level' => 'integer',
        'sales_criteria_enabled' => 'boolean',
        'min_sales_qty' => 'integer',
        'max_sales_qty' => 'integer',
        'min_sales_price' => 'decimal:2',
        'max_sales_price' => 'decimal:2',
        'wholesale_enabled' => 'boolean',
        'standard_wholesale_price' => 'decimal:2',
        'retail_min_qty' => 'integer',
        'retail_max_qty' => 'integer',
        'retail_min_price' => 'decimal:2',
        'retail_max_price' => 'decimal:2',
        'wholesale_min_qty' => 'integer',
        'wholesale_max_qty' => 'integer',
        'wholesale_min_price' => 'decimal:2',
        'wholesale_max_price' => 'decimal:2',
        'standard_purchase_price' => 'decimal:2',
        'standard_sales_price' => 'decimal:2',
    ];
    
    /**
     * Wholesale pricing only applies when the developer has enabled the feature for this
     * installation. While it is off every item behaves as retail-only (stored values are kept).
     */
    public function getWholesaleEnabledAttribute($value): bool
    {
        return (bool) $value && \App\Support\Features::enabled(\App\Support\Features::WHOLESALE_PRICING);
    }

    public function category()
    {
        return $this->belongsTo(Category::class);
    }

    public function brand()
    {
        return $this->belongsTo(Brand::class, 'brand_id');
    }

    public function make()
    {
        return $this->belongsTo(Make::class, 'make_id');
    }

    public function color()
    {
        return $this->belongsTo(Color::class, 'color_id');
    }

    public function batches()
    {
        return $this->hasMany(ItemBatch::class, 'item_code', 'item_code');
    }

    public function movements()
    {
        return $this->hasMany(TItemMovement::class, 'item_code', 'item_code');
    }

}
