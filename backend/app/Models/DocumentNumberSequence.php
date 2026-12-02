<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** The last number issued for one document type within one scope (branch + reset period). */
class DocumentNumberSequence extends Model
{
    protected $fillable = ['document_key', 'scope_key', 'last_number'];

    protected $casts = [
        'last_number' => 'integer',
    ];
}
