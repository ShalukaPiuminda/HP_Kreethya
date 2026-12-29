<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\DocumentPrint;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Print log for invoices and receipts, so copies after the first one can be
 * marked "REPRINT" on the sheet.
 */
class DocumentPrintController extends BaseController
{
    public const DOCUMENT_TYPES = [
        'sales-invoice',
        'service-intake',
        'service-handover',
        'warranty-intake',
        'warranty-handover',
        'hp-invoice',
        'hp-downpayment',
        'hp-installment-receipt',
        'purchase-grn',
        'purchase-return',
        'supplier-cheque',
    ];

    /** How many times the document has been printed so far. */
    public function show(Request $request, string $type, string $key): JsonResponse
    {
        $this->assertType($type);

        return $this->successResponse($this->status($request, $type, $key), 'Print status retrieved.');
    }

    /** Logs one print of the document and returns the new status. */
    public function store(Request $request, string $type, string $key): JsonResponse
    {
        $this->assertType($type);
        $user = $request->user();

        DocumentPrint::create([
            'BC' => $user->BC,
            'document_type' => $type,
            'document_key' => $key,
            'printed_by' => $user->username,
            'printed_at' => now(),
        ]);

        return $this->successResponse($this->status($request, $type, $key), 'Print recorded.');
    }

    private function status(Request $request, string $type, string $key): array
    {
        $prints = DocumentPrint::query()
            ->where('BC', $request->user()->BC)
            ->where('document_type', $type)
            ->where('document_key', $key);

        $last = (clone $prints)->orderByDesc('printed_at')->orderByDesc('id')->first();

        return [
            'print_count' => $prints->count(),
            'last_printed_at' => $last?->printed_at?->toIso8601String(),
            'last_printed_by' => $last?->printed_by,
        ];
    }

    private function assertType(string $type): void
    {
        abort_unless(in_array($type, self::DOCUMENT_TYPES, true), 404, 'Unknown document type.');
    }
}
