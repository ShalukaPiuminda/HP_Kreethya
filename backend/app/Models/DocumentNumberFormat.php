<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A user-defined number format for one document type (see DocumentNumberService). */
class DocumentNumberFormat extends Model
{
    protected $fillable = ['document_key', 'pattern', 'seq_padding', 'reset_period', 'start_number', 'active', 'updated_by'];

    protected $casts = [
        'seq_padding' => 'integer',
        'start_number' => 'integer',
        'active' => 'boolean',
    ];
}
