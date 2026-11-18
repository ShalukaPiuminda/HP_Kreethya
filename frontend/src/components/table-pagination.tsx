'use client';

import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

/**
 * Client-side paging for lists that are already loaded in memory.
 * Only the current page is rendered, so large master lists stay fast.
 */
export function usePagination<T>(items: T[], initialPageSize: number = DEFAULT_PAGE_SIZE) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);

  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // Clamp without an effect: if the list shrinks (search, delete) stay on a valid page.
  const currentPage = Math.min(page, pageCount);

  const pageItems = useMemo(
    () => items.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [items, currentPage, pageSize]
  );

  const setPageSize = (size: number) => {
    setPageSizeState(size);
    setPage(1);
  };

  return { page: currentPage, pageSize, pageCount, total, pageItems, setPage, setPageSize };
}

type TablePaginationProps = {
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  disabled?: boolean;
  /** e.g. "customers"; defaults to "records". */
  itemLabel?: string;
};

export function TablePagination({
  page,
  pageSize,
  pageCount,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
  itemLabel = 'records',
}: TablePaginationProps) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  const pages = pageWindow(page, pageCount);
  const go = (target: number) => onPageChange(Math.min(pageCount, Math.max(1, target)));

  const navButton =
    'inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-600 transition hover:border-indigo-200 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="flex flex-col gap-3 border-t border-slate-200 px-5 py-3 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium">
          {total === 0 ? `No ${itemLabel}` : `Showing ${start.toLocaleString()}–${end.toLocaleString()} of ${total.toLocaleString()} ${itemLabel}`}
        </span>
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5">
            <span>Rows</span>
            <select
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              disabled={disabled}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      <nav className="flex items-center gap-1" aria-label="Pagination">
        <button type="button" className={navButton} onClick={() => go(1)} disabled={disabled || page <= 1} aria-label="First page">
          <ChevronsLeft className="h-3.5 w-3.5" />
        </button>
        <button type="button" className={navButton} onClick={() => go(page - 1)} disabled={disabled || page <= 1} aria-label="Previous page">
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        {pages.map((item, index) =>
          item === 'gap' ? (
            <span key={`gap-${index}`} className="px-1 text-slate-400">…</span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => go(item)}
              disabled={disabled}
              aria-current={item === page ? 'page' : undefined}
              className={item === page ? `${navButton} border-indigo-600 bg-indigo-600 text-white hover:text-white` : navButton}
            >
              {item}
            </button>
          )
        )}
        <button type="button" className={navButton} onClick={() => go(page + 1)} disabled={disabled || page >= pageCount} aria-label="Next page">
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button type="button" className={navButton} onClick={() => go(pageCount)} disabled={disabled || page >= pageCount} aria-label="Last page">
          <ChevronsRight className="h-3.5 w-3.5" />
        </button>
      </nav>
    </div>
  );
}

/** 1 … 4 5 [6] 7 8 … 20 */
function pageWindow(page: number, pageCount: number): Array<number | 'gap'> {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const from = Math.max(2, page - 1);
  const to = Math.min(pageCount - 1, page + 1);
  const result: Array<number | 'gap'> = [1];
  if (from > 2) result.push('gap');
  for (let p = from; p <= to; p++) result.push(p);
  if (to < pageCount - 1) result.push('gap');
  result.push(pageCount);
  return result;
}
