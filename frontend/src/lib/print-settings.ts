'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { api } from '@/lib/api';

/** Printed documents whose paper size the developer can set per installation. */
export type PrintDocumentKey =
  | 'sales_invoice'
  | 'sales_delivery_order'
  | 'hp_document'
  | 'hp_downpayment_receipt'
  | 'hp_delivery_order'
  | 'installment_receipt'
  | 'after_sales_receipt'
  | 'reminder_letter'
  | 'purchase_grn'
  | 'purchase_return'
  | 'cheque';

export interface PrintSize {
  key: PrintDocumentKey;
  label: string;
  width_mm: number;
  /** 0 = continuous roll: height follows the content. */
  height_mm: number;
  /** Top / bottom margin. */
  margin_y_mm: number;
  /** Left / right margin. */
  margin_x_mm: number;
  customised?: boolean;
}

/**
 * Same defaults as the backend (App\Support\PrintSettings::DEFAULTS), so a page prints
 * correctly even before the settings request finishes or if it fails.
 */
export const DEFAULT_PRINT_SIZES: Record<PrintDocumentKey, PrintSize> = {
  sales_invoice: { key: 'sales_invoice', label: 'Sales invoice', width_mm: 140, height_mm: 245, margin_y_mm: 8, margin_x_mm: 8 },
  sales_delivery_order: { key: 'sales_delivery_order', label: 'Sales delivery order', width_mm: 210, height_mm: 297, margin_y_mm: 12, margin_x_mm: 12 },
  hp_document: { key: 'hp_document', label: 'HP agreement / invoice / statement', width_mm: 210, height_mm: 297, margin_y_mm: 10, margin_x_mm: 10 },
  hp_downpayment_receipt: { key: 'hp_downpayment_receipt', label: 'HP down payment receipt', width_mm: 210, height_mm: 148.5, margin_y_mm: 8, margin_x_mm: 8 },
  hp_delivery_order: { key: 'hp_delivery_order', label: 'HP delivery order', width_mm: 210, height_mm: 297, margin_y_mm: 12, margin_x_mm: 12 },
  installment_receipt: { key: 'installment_receipt', label: 'Installment receipt', width_mm: 140, height_mm: 0, margin_y_mm: 18, margin_x_mm: 18 },
  after_sales_receipt: { key: 'after_sales_receipt', label: 'Service / warranty receipt', width_mm: 245, height_mm: 140, margin_y_mm: 8, margin_x_mm: 8 },
  reminder_letter: { key: 'reminder_letter', label: 'Reminder letter', width_mm: 210, height_mm: 297, margin_y_mm: 15, margin_x_mm: 15 },
  purchase_grn: { key: 'purchase_grn', label: 'Purchase GRN', width_mm: 210, height_mm: 297, margin_y_mm: 10, margin_x_mm: 10 },
  purchase_return: { key: 'purchase_return', label: 'Purchase return', width_mm: 210, height_mm: 297, margin_y_mm: 10, margin_x_mm: 10 },
  cheque: { key: 'cheque', label: 'Cheque', width_mm: 178, height_mm: 89, margin_y_mm: 0, margin_x_mm: 0 },
};

/** Common paper sizes offered in the developer settings (width x height in mm). */
export const PAPER_PRESETS: { id: string; label: string; width_mm: number; height_mm: number }[] = [
  { id: 'a4_portrait', label: 'A4 portrait (210 × 297)', width_mm: 210, height_mm: 297 },
  { id: 'a4_landscape', label: 'A4 landscape (297 × 210)', width_mm: 297, height_mm: 210 },
  { id: 'a5_portrait', label: 'A5 portrait (148 × 210)', width_mm: 148, height_mm: 210 },
  { id: 'a5_landscape', label: 'A5 landscape (210 × 148)', width_mm: 210, height_mm: 148 },
  { id: 'half_a4', label: 'Half A4 (210 × 148.5)', width_mm: 210, height_mm: 148.5 },
  { id: 'letter', label: 'Letter (216 × 279)', width_mm: 215.9, height_mm: 279.4 },
  { id: 'invoice_140x245', label: 'Invoice form portrait (140 × 245)', width_mm: 140, height_mm: 245 },
  { id: 'continuous_245x140', label: 'Continuous form 24.5 × 14 cm (245 × 140)', width_mm: 245, height_mm: 140 },
  { id: 'continuous_241x140', label: 'Continuous form 9.5 × 5.5 in (241 × 140)', width_mm: 241.3, height_mm: 139.7 },
  { id: 'cheque_178x89', label: 'Cheque leaf (178 × 89)', width_mm: 178, height_mm: 89 },
  { id: 'cheque_203x89', label: 'Cheque leaf 8 × 3.5 in (203 × 89)', width_mm: 203.2, height_mm: 88.9 },
  { id: 'roll_80', label: 'Receipt roll 80 mm (continuous)', width_mm: 80, height_mm: 0 },
  { id: 'roll_140', label: 'Receipt roll 140 mm (continuous)', width_mm: 140, height_mm: 0 },
];

export function presetFor(size: Pick<PrintSize, 'width_mm' | 'height_mm'>): string {
  return (
    PAPER_PRESETS.find((p) => Math.abs(p.width_mm - size.width_mm) < 0.05 && Math.abs(p.height_mm - size.height_mm) < 0.05)?.id ??
    'custom'
  );
}

/** Landscape-shaped sheet (wider than tall), e.g. a 245 × 140 continuous form. */
export function isLandscape(size: PrintSize): boolean {
  return size.height_mm > 0 && size.width_mm > size.height_mm;
}

/**
 * CSS for inside `@media print { ... }`: the page size and the margins applied as padding
 * on .print-sheet. The 0.01mm page margin keeps the browser header/footer off (see globals.css).
 */
export function printPageCss(size: PrintSize): string {
  const paper = size.height_mm > 0 ? `${size.width_mm}mm ${size.height_mm}mm` : `${size.width_mm}mm auto`;
  return `@page { size: ${paper}; margin: 0.01mm; }
          :root { --print-margin: ${size.margin_y_mm}mm ${size.margin_x_mm}mm; }`;
}

/**
 * CSS variables for the on-screen preview sheet. Use them through classes such as
 * `w-[var(--sheet-w)] p-[var(--sheet-pad)] print:w-full print:p-0` so print styles still win.
 */
export function sheetVars(size: PrintSize): CSSProperties {
  return {
    '--sheet-w': `${size.width_mm}mm`,
    '--sheet-h': size.height_mm > 0 ? `${size.height_mm}mm` : 'auto',
    '--sheet-pad': `${size.margin_y_mm}mm ${size.margin_x_mm}mm`,
  } as CSSProperties;
}

let cache: Promise<PrintSize[]> | null = null;

export function fetchPrintSettings(force = false): Promise<PrintSize[]> {
  if (!cache || force) {
    cache = api
      .get<PrintSize[]>('/v1/print-settings')
      .then((res) => res.data ?? [])
      .catch(() => {
        cache = null;
        return [];
      });
  }
  return cache;
}

/** Paper size for one document. Starts with the default and updates once loaded (cached per session). */
export function usePrintSize(doc: PrintDocumentKey): PrintSize {
  const [size, setSize] = useState<PrintSize>(DEFAULT_PRINT_SIZES[doc]);

  useEffect(() => {
    let active = true;
    void fetchPrintSettings().then((rows) => {
      const row = rows.find((r) => r.key === doc);
      if (active && row) setSize({ ...DEFAULT_PRINT_SIZES[doc], ...row });
    });
    return () => {
      active = false;
    };
  }, [doc]);

  return size;
}
