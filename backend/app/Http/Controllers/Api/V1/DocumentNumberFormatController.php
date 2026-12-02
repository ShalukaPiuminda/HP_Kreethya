<?php

namespace App\Http\Controllers\Api\V1;

use App\Models\DocumentNumberFormat;
use App\Models\DocumentNumberSequence;
use App\Services\DocumentNumberService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Number Formats: the user decides how agreement and invoice numbers are built.
 * A document without an active format keeps the standard numbering.
 */
class DocumentNumberFormatController extends BaseController
{
    public function __construct(private readonly DocumentNumberService $numbers) {}

    public function index(Request $request)
    {
        $branch = (string) $request->user()->BC;
        $formats = DocumentNumberFormat::query()->get()->keyBy('document_key');

        $rows = collect(DocumentNumberService::DOCUMENTS)->map(function (array $doc, string $key) use ($formats, $branch) {
            $format = $formats->get($key);

            return [
                'document_key' => $key,
                'label' => $doc['label'],
                'standard_example' => $this->numbers->legacyExample($key, $branch),
                'format' => $format ? [
                    'pattern' => $format->pattern,
                    'seq_padding' => $format->seq_padding,
                    'reset_period' => $format->reset_period,
                    'start_number' => $format->start_number,
                    'active' => $format->active,
                    'updated_by' => $format->updated_by,
                    'updated_at' => $format->updated_at,
                ] : null,
                'next_example' => $format?->active
                    ? $this->nextExample($key, $format->toArray(), $branch)
                    : $this->numbers->legacyExample($key, $branch),
            ];
        })->values();

        return $this->successResponse([
            'documents' => $rows,
            'tokens' => DocumentNumberService::TOKENS,
            'reset_periods' => DocumentNumberService::RESET_PERIODS,
        ]);
    }

    /** Render the format without saving it. */
    public function preview(Request $request, string $document)
    {
        $this->assertDocument($document);
        $validated = $this->validateFormat($request);

        return $this->successResponse([
            'example' => $this->nextExample($document, $validated, (string) $request->user()->BC),
        ]);
    }

    public function update(Request $request, string $document)
    {
        $this->assertDocument($document);
        $validated = $this->validateFormat($request);

        $format = DocumentNumberFormat::query()->updateOrCreate(
            ['document_key' => $document],
            $validated + ['updated_by' => $request->user()->username]
        );

        return $this->successResponse(
            $format,
            $format->active
                ? 'Number format saved. New documents use this format.'
                : 'Number format saved but switched off. New documents use the standard number.'
        );
    }

    /** Remove the format: new documents go back to the standard number. */
    public function destroy(string $document)
    {
        $this->assertDocument($document);
        DocumentNumberFormat::query()->where('document_key', $document)->delete();

        return $this->successResponse(null, 'Number format removed. New documents use the standard number.');
    }

    private function validateFormat(Request $request): array
    {
        $validated = $request->validate([
            'pattern' => ['required', 'string', 'max:100'],
            'seq_padding' => ['required', 'integer', 'min:1', 'max:10'],
            'reset_period' => ['required', Rule::in(DocumentNumberService::RESET_PERIODS)],
            'start_number' => ['required', 'integer', 'min:1', 'max:999999999'],
            'active' => ['required', 'boolean'],
        ]);
        $validated['pattern'] = trim($validated['pattern']);

        $errors = $this->numbers->validationErrors(
            $validated['pattern'],
            (int) $validated['seq_padding'],
            $validated['reset_period'],
            (string) $request->user()->BC
        );
        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        return $validated;
    }

    /** The number the next document would get in this branch, given the counters so far. */
    private function nextExample(string $document, array $format, string $branch): string
    {
        $date = now();
        $last = (int) DocumentNumberSequence::query()
            ->where('document_key', $document)
            ->where('scope_key', $this->numbers->scopeKey($format['pattern'], $format['reset_period'], $branch, $date))
            ->value('last_number');

        return $this->numbers->render(
            $format['pattern'],
            max($last + 1, (int) $format['start_number']),
            (int) $format['seq_padding'],
            $branch,
            $date
        );
    }

    private function assertDocument(string $document): void
    {
        abort_unless(array_key_exists($document, DocumentNumberService::DOCUMENTS), 404);
    }
}
