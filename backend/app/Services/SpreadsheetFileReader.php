<?php

namespace App\Services;

use Generator;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\ValidationException;
use OpenSpout\Reader\CSV\Options as CsvOptions;
use OpenSpout\Reader\CSV\Reader as CsvReader;
use OpenSpout\Reader\ODS\Reader as OdsReader;
use OpenSpout\Reader\ReaderInterface;
use OpenSpout\Reader\XLSX\Reader as XlsxReader;
use PhpOffice\PhpSpreadsheet\Cell\Cell;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Reader\Xls as XlsReader;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use Throwable;
use ZipArchive;

/**
 * Reads the first sheet of an uploaded spreadsheet. The format is taken from the file's content,
 * not its name: other systems often export text or .xlsx data under an .xls name.
 */
class SpreadsheetFileReader
{
    public const EXTENSIONS = ['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv', 'txt'];

    private const OLE_SIGNATURE = "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1";

    /**
     * Cell values of every row, keyed by line number. Date cells are DateTimeInterface.
     *
     * @return array<int, array<int, mixed>>
     */
    public function rows(UploadedFile $file): array
    {
        $path = $file->getRealPath();
        $start = (string) file_get_contents($path, false, null, 0, 8);

        try {
            return match (true) {
                $start === self::OLE_SIGNATURE => $this->xlsRows($path),
                str_starts_with($start, "PK\x03\x04") => iterator_to_array($this->streamRows($this->zipReader($path), $path)),
                default => $this->textRows($path),
            };
        } catch (ValidationException $exception) {
            throw $exception;
        } catch (Throwable $exception) {
            report($exception);
            $this->refuse('The file could not be read. It may be damaged or password protected. Open it in Excel, save it as .xlsx without a password and upload it again.');
        }
    }

    private function zipReader(string $path): ReaderInterface
    {
        $zip = new ZipArchive();
        if ($zip->open($path, ZipArchive::RDONLY) !== true) {
            $this->refuse('The file is damaged. Save it again in Excel and upload it.');
        }
        $isXlsx = $zip->locateName('xl/workbook.xml') !== false;
        $isOds = str_contains((string) $zip->getFromName('mimetype'), 'opendocument.spreadsheet');
        $zip->close();

        return match (true) {
            $isXlsx => new XlsxReader(),
            $isOds => new OdsReader(),
            default => $this->refuse('This type of file is not supported. Save it as .xlsx and upload it again.'),
        };
    }

    private function streamRows(ReaderInterface $reader, string $path): Generator
    {
        $reader->open($path);
        try {
            foreach ($reader->getSheetIterator() as $sheet) {
                foreach ($sheet->getRowIterator() as $line => $row) {
                    yield $line => $row->toArray();
                }
                break; // First sheet only.
            }
        } finally {
            $reader->close();
        }
    }

    /** Excel 97-2003 workbook. */
    private function xlsRows(string $path): array
    {
        $reader = new XlsReader();
        $names = $reader->listWorksheetNames($path);
        $reader->setLoadSheetsOnly([$names[0]]);
        $reader->setReadEmptyCells(false);
        $workbook = $reader->load($path);

        $rows = [];
        foreach ($workbook->getSheet(0)->getRowIterator() as $line => $row) {
            $cells = $row->getCellIterator();
            $cells->setIterateOnlyExistingCells(true);
            $values = [];
            foreach ($cells as $column => $cell) {
                $values[Coordinate::columnIndexFromString($column) - 1] = $this->xlsValue($cell);
            }
            if ($values !== []) {
                $rows[$line] = array_replace(array_fill(0, max(array_keys($values)) + 1, null), $values);
            }
        }
        $workbook->disconnectWorksheets();

        return $rows;
    }

    private function xlsValue(Cell $cell): mixed
    {
        // The result Excel saved, so formulas are never evaluated here.
        $value = $cell->isFormula() ? $cell->getOldCalculatedValue() : $cell->getValue();
        if ((is_int($value) || is_float($value)) && ExcelDate::isDateTimeFormat($cell->getStyle()->getNumberFormat())) {
            return ExcelDate::excelToDateTimeObject($value);
        }

        return is_object($value) ? (string) $value : $value;
    }

    /** CSV or tab / semicolon / pipe separated text, in UTF-8, UTF-16 or Windows encoding. */
    private function textRows(string $path): array
    {
        $content = (string) file_get_contents($path);
        $utf8 = match (true) {
            str_starts_with($content, "\xFF\xFE") => mb_convert_encoding(substr($content, 2), 'UTF-8', 'UTF-16LE'),
            str_starts_with($content, "\xFE\xFF") => mb_convert_encoding(substr($content, 2), 'UTF-8', 'UTF-16BE'),
            str_contains($content, "\0") => $this->refuse('This type of file is not supported. Save it as .xlsx and upload it again.'),
            ! mb_check_encoding($content, 'UTF-8') => mb_convert_encoding($content, 'UTF-8', 'Windows-1252'),
            default => $content,
        };
        $text = ltrim($utf8, "\xEF\xBB\xBF \t\r\n");
        if (str_starts_with($text, '<')) {
            $this->refuse('This file is a web page saved with a spreadsheet name. Open it in Excel, save it as .xlsx and upload it again.');
        }

        $options = new CsvOptions();
        $options->FIELD_DELIMITER = $this->delimiter(strtok($text, "\r\n") ?: '');
        if ($utf8 === $content) {
            return iterator_to_array($this->streamRows(new CsvReader($options), $path));
        }

        $converted = tempnam(sys_get_temp_dir(), 'import');
        try {
            file_put_contents($converted, $utf8);

            return iterator_to_array($this->streamRows(new CsvReader($options), $converted));
        } finally {
            @unlink($converted);
        }
    }

    /** The separator used most in the header row; a comma when there is only one column. */
    private function delimiter(string $header): string
    {
        $header = (string) preg_replace('/"[^"]*"/', '', $header);
        $counts = [];
        foreach ([',', ';', "\t", '|'] as $delimiter) {
            $counts[$delimiter] = substr_count($header, $delimiter);
        }

        return max($counts) > 0 ? (string) array_search(max($counts), $counts, true) : ',';
    }

    private function refuse(string $message): never
    {
        throw ValidationException::withMessages(['file' => $message]);
    }
}
