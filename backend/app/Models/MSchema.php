<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class MSchema extends Model
{
    use \App\Models\Concerns\LogsActivity;

    protected $table = 'm_schemas';

    protected $fillable = [
        'SchemaType',
        'DownpaymentPrecentage',
        'InstallmentRate',
        'NoOfInstallment',
        'DocumentChargeType',
        'DocumentCharagePrecentage',
        'DocumentChargeAmount',
        'PanaltyCharage',
        'GracePeriodDays',
        'IncludeDocumentCharge',
        'DownpaymentRequired',
        'CollectFirstInstallment',
        'InterestOnDocumentCharge',
        'BC',
        'UID',
    ];

    public $timestamps = false;

    protected $attributes = [
        'DocumentChargeType' => 'percentage',
        'DocumentCharagePrecentage' => 0.00,
        'DocumentChargeAmount' => 0.00,
        'IncludeDocumentCharge' => true,
        'DownpaymentRequired' => true,
        'CollectFirstInstallment' => false,
        'InterestOnDocumentCharge' => false,
    ];

    protected $casts = [
        'DocumentChargeAmount' => 'decimal:2',
        'IncludeDocumentCharge' => 'boolean',
        'DownpaymentRequired' => 'boolean',
        'CollectFirstInstallment' => 'boolean',
        'InterestOnDocumentCharge' => 'boolean',
        'is_custom' => 'boolean',
    ];

    /** Fields the HP form may change for one agreement when the Custom scheme is used. */
    public const CUSTOM_OVERRIDABLE = [
        'DownpaymentPrecentage',
        'InstallmentRate',
        'NoOfInstallment',
        'DocumentChargeType',
        'DocumentCharagePrecentage',
        'DocumentChargeAmount',
        'PanaltyCharage',
        'GracePeriodDays',
        'IncludeDocumentCharge',
        'DownpaymentRequired',
        'CollectFirstInstallment',
    ];

    public static function customEnabled(): bool
    {
        return \App\Support\Features::enabled(\App\Support\Features::CUSTOM_HP_SCHEME);
    }

    /** Schemes users may pick: hides the built-in Custom scheme while that feature is off. */
    public function scopeAvailableForHp($query)
    {
        return self::customEnabled() ? $query : $query->where('is_custom', false);
    }

    /**
     * The built-in Custom scheme of a branch, created on first use. Scheme
     * names are unique across branches, so branches other than HQ get a suffix;
     * the UI always shows it as "Custom".
     */
    public static function ensureCustom(string $branchCode, ?string $uid = null): self
    {
        $existing = static::query()->where('BC', $branchCode)->where('is_custom', true)->first();
        if ($existing) {
            return $existing;
        }

        $name = $branchCode === 'HQ' ? 'CUSTOM' : 'CUSTOM-'.$branchCode;
        if (static::query()->where('SchemaType', $name)->exists()) {
            $name = mb_substr('CUSTOM-'.$branchCode.'-'.substr(md5($branchCode), 0, 4), 0, 50);
        }

        $schema = new static([
            'SchemaType' => $name,
            'DownpaymentPrecentage' => 0,
            'InstallmentRate' => 0,
            'NoOfInstallment' => 12,
            'DocumentChargeType' => 'percentage',
            'DocumentCharagePrecentage' => 0,
            'DocumentChargeAmount' => 0,
            'PanaltyCharage' => 0,
            'GracePeriodDays' => 5,
            'IncludeDocumentCharge' => true,
            'DownpaymentRequired' => false,
            'CollectFirstInstallment' => false,
            // Only takes effect while the developer feature is on.
            'InterestOnDocumentCharge' => true,
            'BC' => $branchCode,
            'UID' => $uid ?? 'system',
        ]);
        $schema->is_custom = true;
        $schema->save();

        return $schema;
    }

    /**
     * For the Custom scheme: an unsaved copy with the agreement's own terms
     * applied. Any other scheme is returned unchanged (overrides ignored).
     */
    public function withOverrides(?array $overrides): self
    {
        if (! $this->is_custom || ! $overrides) {
            return $this;
        }

        $copy = $this->replicate();
        $copy->id = $this->id;
        $copy->fill(array_intersect_key($overrides, array_flip(self::CUSTOM_OVERRIDABLE)));
        // Ranges are not offered per agreement.
        if ($copy->DocumentChargeType === 'range') {
            $copy->DocumentChargeType = 'percentage';
        }
        $copy->setRelation('documentChargeRanges', $this->documentChargeRanges()->get());

        return $copy;
    }

    public function documentChargeRanges(): HasMany
    {
        return $this->hasMany(MSchemaDocumentChargeRange::class, 'schema_id')->orderBy('from_amount', 'asc');
    }
}
