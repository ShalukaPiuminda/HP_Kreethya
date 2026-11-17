<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DocumentPrint extends Model
{
    protected $table = 'document_prints';
    protected $fillable = ['BC', 'document_type', 'document_key', 'printed_by', 'printed_at'];
    public $timestamps = false;

    protected $casts = [
        'printed_at' => 'datetime',
    ];
}
