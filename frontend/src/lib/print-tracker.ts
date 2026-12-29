'use client';

import { useEffect, useState } from 'react';
import { api } from './api';

export type TrackedDocumentType =
  | 'sales-invoice'
  | 'service-intake'
  | 'service-handover'
  | 'warranty-intake'
  | 'warranty-handover'
  | 'hp-invoice'
  | 'hp-downpayment'
  | 'hp-installment-receipt'
  | 'purchase-grn'
  | 'purchase-return'
  | 'supplier-cheque';

interface PrintStatus {
  print_count: number;
  last_printed_at: string | null;
  last_printed_by: string | null;
}

/**
 * Tracks how many times an invoice/receipt has been printed. Every print
 * (button, auto-print or Ctrl+P) is logged on `afterprint`; once the count is
 * at least 1, the next copy is a reprint.
 */
export function usePrintTracker(type: TrackedDocumentType | null, key: string | null | undefined) {
  const [printCount, setPrintCount] = useState<number | null>(null);
  const enabled = Boolean(type && key);
  const path = enabled ? `/v1/document-prints/${type}/${encodeURIComponent(String(key))}` : null;

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    api
      .get<PrintStatus>(path)
      .then((response) => {
        if (!cancelled) setPrintCount(response.data?.print_count ?? 0);
      })
      .catch(() => {
        if (!cancelled) setPrintCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  useEffect(() => {
    if (!path) return;
    const onAfterPrint = () => {
      // Optimistic so a second print in the same visit is already marked.
      setPrintCount((count) => (count ?? 0) + 1);
      api
        .post<PrintStatus>(path, {})
        .then((response) => {
          if (typeof response.data?.print_count === 'number') setPrintCount(response.data.print_count);
        })
        .catch(() => undefined);
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, [path]);

  return {
    /** True once the previous print count is known (or tracking is off). */
    ready: !enabled || printCount !== null,
    /** Prints made before the copy about to be printed. */
    printCount: printCount ?? 0,
    isReprint: (printCount ?? 0) > 0,
  };
}
