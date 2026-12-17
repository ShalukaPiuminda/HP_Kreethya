'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Link2, LoaderCircle, Plus, RefreshCw, Search, Send, Trash2, X } from 'lucide-react';
import { ApiError, api, getApiErrorMessage } from '@/lib/api';
import { useConfirm } from '@/components/confirm-dialog';
import { OperationNotice } from '@/components/operation-ui';
import { SearchSelect, type SearchSelectLoader } from '@/components/search-select';
import { TablePagination, usePagination } from '@/components/table-pagination';

type Values = Record<string, string | null>;

export type ImportDraft = {
  id: string;
  file_name: string;
  rows: { id: number; line: number | null; values: Values }[];
  /** fields: columns whose value matches no existing record. */
  row_errors: { id: number; messages: string[]; fields: string[] }[];
};

type ReviewRow = {
  key: number;
  /** Line in the uploaded file; null for rows added here. */
  line: number | null;
  values: Values;
  /** Problems found by the last check. */
  messages: string[];
  /** Changed since the last check, so `messages` may no longer apply. */
  edited: boolean;
};

type Notice = { type: 'success' | 'error' | 'warning'; text: string };

const MAX_ROWS = 5000;
let nextKey = 0;

/**
 * Columns that refer to an existing record, so the value can be picked from a list. A customer or
 * supplier is always saved by code, whichever column the file used.
 */
const LINKS: Record<string, { record: string; label: string; target?: string; clears?: string }> = {
  item_code: { record: 'item', label: 'Item code' },
  store: { record: 'store', label: 'Store' },
  customer_code: { record: 'customer', label: 'Customer code', clears: 'customer_nic' },
  customer_nic: { record: 'customer', label: 'Customer NIC', target: 'customer_code', clears: 'customer_nic' },
  supplier_code: { record: 'supplier', label: 'Supplier code', clears: 'supplier_name' },
  supplier_name: { record: 'supplier', label: 'Supplier name', target: 'supplier_code', clears: 'supplier_name' },
  bank_name: { record: 'bank', label: 'Bank' },
  branch: { record: 'branch', label: 'Branch' },
};

/** Same key = same wrong value, so one choice can correct all those rows. Null when there is nothing to match. */
function linkKey(column: string, values: Values): string | null {
  const text = (name: string) => (values[name] ?? '').trim().toLowerCase();
  const { target } = LINKS[column];
  // The NIC or name is not used when the row has a code.
  if (!text(column) || (target && text(target))) return null;
  // The same branch name can be right for one bank and wrong for another.
  return JSON.stringify(column === 'branch' ? [column, text(column), text('bank_name')] : [column, text(column)]);
}

/** Values the last check could not match to a record. */
function unmatchedKeys(draft: ImportDraft): Set<string> {
  const rows = new Map(draft.rows.map((row) => [row.id, row.values]));
  const keys = new Set<string>();
  for (const error of draft.row_errors) {
    for (const column of error.fields) {
      const key = LINKS[column] ? linkKey(column, rows.get(error.id) ?? {}) : null;
      if (key) keys.add(key);
    }
  }
  return keys;
}

/** Keys of the rows containing every word of the search; null when there is no search. */
function searchRows(rows: ReviewRow[], query: string): Set<number> | null {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return null;
  return new Set(
    rows
      .filter((row) => {
        const text = Object.values(row.values).join(' ').toLowerCase();
        return terms.every((term) => text.includes(term));
      })
      .map((row) => row.key)
  );
}

function applyLink(values: Values, column: string, value: string): Values {
  const { target, clears } = LINKS[column];
  return { ...values, ...(clears ? { [clears]: null } : {}), [target ?? column]: value };
}

function toRows(draft: ImportDraft): ReviewRow[] {
  const problems = new Map(draft.row_errors.map((error) => [error.id, error.messages]));
  return draft.rows.map((row) => ({
    key: ++nextKey,
    line: row.line,
    values: row.values,
    messages: problems.get(row.id) ?? [],
    edited: false,
  }));
}

/** Uploaded rows before they are saved: edit, remove or add rows, then publish them together. */
export function OpeningImportReview({
  type,
  label,
  columns,
  draft,
  onClose,
  onPublished,
}: {
  type: string;
  label: string;
  /** Column names; required ones end with *. */
  columns: string[];
  draft: ImportDraft;
  onClose: () => void;
  onPublished: (message: string) => void;
}) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<ReviewRow[]>(() => toRows(draft));
  const [unmatched, setUnmatched] = useState(() => unmatchedKeys(draft));
  const [changed, setChanged] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [search, setSearch] = useState('');
  // Found when the search text changes, so a row does not vanish while it is being corrected.
  const [found, setFound] = useState<Set<number> | null>(null);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [busy, setBusy] = useState<'check' | 'publish' | 'discard' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [focusKey, setFocusKey] = useState<number | null>(null);

  const fields = useMemo(
    () => columns.map((column) => ({ name: column.replace(/\*$/, ''), required: column.endsWith('*') })),
    [columns]
  );
  // Edited rows stay listed until the next check, so a row does not vanish while it is being fixed.
  const visibleRows = useMemo(
    () => rows.filter((row) => (!onlyProblems || row.messages.length > 0) && (!found || found.has(row.key))),
    [found, onlyProblems, rows]
  );
  const visibleSelected = visibleRows.filter((row) => selected.has(row.key)).length;
  // One picker per kind of record: a customer or supplier is set by code.
  const bulkColumns = fields.map((field) => field.name).filter((name) => LINKS[name] && !LINKS[name].target);
  const selectedBanks = useMemo(
    () => [...new Map(
      rows.filter((row) => selected.has(row.key)).map((row) => [(row.values.bank_name ?? '').trim().toLowerCase(), row.values])
    ).values()],
    [rows, selected]
  );
  const paging = usePagination(visibleRows, 50);
  const linkGroups = useMemo(() => {
    const groups = new Map<string, { key: string; column: string; values: Values; count: number }>();
    if (unmatched.size === 0) return [];
    for (const row of rows) {
      for (const { name: column } of fields) {
        const key = LINKS[column] ? linkKey(column, row.values) : null;
        if (!key || !unmatched.has(key)) continue;
        const group = groups.get(key);
        if (group) group.count += 1;
        else groups.set(key, { key, column, values: row.values, count: 1 });
      }
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }, [fields, rows, unmatched]);
  const linkPaging = usePagination(linkGroups, 10);
  const problemCount = rows.filter((row) => row.messages.length > 0 && !row.edited).length;
  const url = `/v1/opening-balances/import/${type}/draft`;

  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  function loadChecked(next: ImportDraft) {
    const nextRows = toRows(next);
    setRows(nextRows);
    setFound(searchRows(nextRows, search));
    setSelected(new Set()); // The checked rows have new keys.
    setUnmatched(unmatchedKeys(next));
    setChanged(false);
    if (next.row_errors.length === 0) setOnlyProblems(false);
  }

  function payload() {
    return { draft_id: draft.id, rows: rows.map(({ line, values }) => ({ line, values })) };
  }

  function editCell(key: number, column: string, value: string) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, values: { ...row.values, [column]: value }, edited: true } : row))
    );
    setChanged(true);
  }

  function linkLoader(column: string, values: Values): SearchSelectLoader {
    return async (query, page, pageSize) => {
      const params = new URLSearchParams({ search: query, page: String(page), per_page: String(pageSize) });
      if (column === 'branch') params.set('bank_name', values.bank_name ?? '');
      const response = await api.get<{ value: string; label: string; description: string }[]>(
        `/v1/opening-balances/import/${type}/lookup/${column}?${params}`
      );
      return { options: response.data ?? [], total: response.meta?.total ?? 0 };
    };
  }

  function pickLink(rowKey: number, column: string, value: string) {
    setRows((current) =>
      current.map((row) => (row.key === rowKey ? { ...row, values: applyLink(row.values, column, value), edited: true } : row))
    );
    setChanged(true);
  }

  function changeSearch(query: string) {
    setSearch(query);
    setFound(searchRows(rows, query));
    paging.setPage(1);
  }

  function toggleRow(key: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  /** Selects or clears every listed row, on all pages. */
  function toggleVisible(select: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const row of visibleRows) {
        if (select) next.add(row.key);
        else next.delete(row.key);
      }
      return next;
    });
  }

  function pickForSelected(column: string, value: string) {
    setRows((current) =>
      current.map((row) => (selected.has(row.key) ? { ...row, values: applyLink(row.values, column, value), edited: true } : row))
    );
    setChanged(true);
    // The selection stays, so another field can be set for the same rows.
    setNotice({
      type: 'success',
      text: `${LINKS[column].label} set to "${value}" in ${selected.size.toLocaleString()} row(s). Use "Save & check" when you are done.`,
    });
  }

  /** Corrects every row that has the same unmatched value. */
  function pickForGroup(key: string, column: string, value: string) {
    setRows((current) =>
      current.map((row) =>
        linkKey(column, row.values) === key ? { ...row, values: applyLink(row.values, column, value), edited: true } : row
      )
    );
    setChanged(true);
  }

  function removeRow(key: number) {
    setRows((current) => current.filter((row) => row.key !== key));
    setSelected((current) => new Set([...current].filter((selectedKey) => selectedKey !== key)));
    setChanged(true);
  }

  function addRow() {
    const key = ++nextKey;
    setRows((current) => [...current, { key, line: null, values: {}, messages: [], edited: true }]);
    setOnlyProblems(false);
    setSearch('');
    setFound(null);
    paging.setPage(Number.MAX_SAFE_INTEGER); // Clamped to the last page, where the row is added.
    setFocusKey(key);
    setChanged(true);
  }

  async function check() {
    setBusy('check');
    setNotice(null);
    try {
      const response = await api.put<ImportDraft>(url, payload());
      if (response.data) {
        loadChecked(response.data);
        setNotice({ type: response.data.row_errors.length > 0 ? 'warning' : 'success', text: response.message });
      }
    } catch (checkError) {
      setNotice({ type: 'error', text: getApiErrorMessage(checkError) });
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    const accepted = await confirm({
      title: `Publish ${rows.length.toLocaleString()} row(s) to ${label}?`,
      message: 'The rows will be saved to the database. If any row has a problem, nothing is saved.',
      confirmLabel: 'Publish',
      tone: 'primary',
    });
    if (!accepted) return;

    setBusy('publish');
    setNotice(null);
    try {
      const response = await api.post(`${url}/publish`, payload());
      onPublished(response.message);
    } catch (publishError) {
      const checked = publishError instanceof ApiError
        ? (publishError.data as { data?: ImportDraft } | undefined)?.data
        : undefined;
      if (checked?.rows) loadChecked(checked);
      setNotice({ type: 'error', text: getApiErrorMessage(publishError) });
      setBusy(null);
    }
  }

  async function discard() {
    const accepted = await confirm({
      title: 'Discard this import?',
      message: 'All rows on this screen will be removed. Nothing is saved to the database.',
      confirmLabel: 'Discard',
      tone: 'danger',
    });
    if (!accepted) return;

    setBusy('discard');
    try {
      await api.delete(url);
      onClose();
    } catch (discardError) {
      setNotice({ type: 'error', text: getApiErrorMessage(discardError) });
      setBusy(null);
    }
  }

  async function close() {
    if (changed) {
      const accepted = await confirm({
        title: 'Leave without saving your changes?',
        message: 'Use "Save & check" first to keep the changes you made on this screen.',
        confirmLabel: 'Leave',
        cancelLabel: 'Stay',
        tone: 'warning',
      });
      if (!accepted) return;
    }
    onClose();
  }

  const secondaryButton =
    'inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-indigo-200 hover:text-indigo-700 disabled:opacity-60';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <button type="button" onClick={close} disabled={busy !== null} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-indigo-700">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to imports
          </button>
          <h2 className="mt-1 text-lg font-bold text-slate-900">Review: {label}</h2>
          <p className="break-words text-xs text-slate-500">
            {draft.file_name} · {rows.length.toLocaleString()} row(s) · not saved to the database yet
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={discard} disabled={busy !== null} className={secondaryButton}>
            {busy === 'discard' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Discard
          </button>
          <button type="button" onClick={check} disabled={busy !== null || rows.length === 0} className={secondaryButton}>
            {busy === 'check' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {busy === 'check' ? 'Checking…' : 'Save & check'}
          </button>
          <button
            type="button"
            onClick={publish}
            disabled={busy !== null || rows.length === 0 || problemCount > 0}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {busy === 'publish' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {busy === 'publish' ? 'Publishing…' : 'Publish'}
          </button>
        </div>
      </div>

      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}
      {problemCount > 0 && (
        <OperationNotice type="warning">
          {problemCount.toLocaleString()} row(s) have problems. Fix or remove them to publish.
        </OperationNotice>
      )}

      {linkGroups.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm">
          <div className="border-b border-amber-200 bg-amber-50 px-5 py-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-800">
              <Link2 className="h-4 w-4" /> Not matched in the system ({linkGroups.length.toLocaleString()})
            </h3>
            <p className="mt-1 text-xs text-amber-700">
              Choose the correct record once and every row with that value is changed. Then use &quot;Save &amp; check&quot;.
            </p>
          </div>
          <ul className="divide-y divide-slate-100">
            {linkPaging.pageItems.map((group) => {
              const link = LINKS[group.column];
              return (
                <li key={group.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-xs">
                  <span className="min-w-0 break-words text-slate-600">
                    {link.label} <strong className="text-slate-900">&quot;{group.values[group.column]}&quot;</strong>
                    {group.column === 'branch' && group.values.bank_name ? ` of ${group.values.bank_name}` : ''}
                    {' '}· {group.count.toLocaleString()} row(s)
                  </span>
                  <SearchSelect
                    value=""
                    onChange={(value) => pickForGroup(group.key, group.column, value)}
                    loadOptions={linkLoader(group.column, group.values)}
                    title={`Choose the ${link.record} for "${group.values[group.column]}"`}
                    placeholder={`Choose ${link.record}...`}
                    disabled={busy !== null}
                    wrapperClassName="w-full sm:w-64"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  />
                </li>
              );
            })}
          </ul>
          {linkGroups.length > 10 && (
            <TablePagination {...linkPaging} onPageChange={linkPaging.setPage} onPageSizeChange={linkPaging.setPageSize} itemLabel="values" />
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 focus-within:border-indigo-400 focus-within:bg-white sm:w-72">
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              value={search}
              onChange={(event) => changeSearch(event.target.value)}
              placeholder="Search rows..."
              aria-label="Search rows"
              className="min-w-0 flex-1 bg-transparent py-2 text-xs outline-none placeholder:text-slate-400"
            />
            {search && (
              <button type="button" onClick={() => changeSearch('')} aria-label="Clear search" className="rounded-md p-0.5 text-slate-400 hover:text-slate-600">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} />
            Show only rows with problems
          </label>
          <button
            type="button"
            onClick={addRow}
            disabled={busy !== null || rows.length >= MAX_ROWS}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-indigo-200 hover:text-indigo-700 disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" /> Add row
          </button>
        </div>

        {bulkColumns.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-indigo-50/60 px-5 py-3 text-xs">
            {selected.size === 0 ? (
              <p className="text-slate-600">
                Search for a text, tick the rows (the top box ticks all {visibleRows.length.toLocaleString()} listed rows), then choose the correct record for all of them.
              </p>
            ) : (
              <>
                <span className="font-semibold text-indigo-800">
                  {selected.size.toLocaleString()} row(s) selected
                  {selected.size > visibleSelected && ` (${(selected.size - visibleSelected).toLocaleString()} not listed now)`}
                </span>
                {bulkColumns.map((column) => {
                  const mixedBanks = column === 'branch' && selectedBanks.length > 1;
                  return (
                    <SearchSelect
                      key={column}
                      value=""
                      onChange={(value) => pickForSelected(column, value)}
                      loadOptions={linkLoader(column, selectedBanks[0] ?? {})}
                      title={`Set ${LINKS[column].record} for ${selected.size.toLocaleString()} row(s)`}
                      placeholder={mixedBanks ? 'Set branch: select one bank only' : `Set ${LINKS[column].record}...`}
                      noResultsText={column === 'branch' ? 'No branches found. Set the bank first.' : undefined}
                      disabled={busy !== null || mixedBanks}
                      wrapperClassName="w-full sm:w-56"
                      className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                    />
                  );
                })}
                <button type="button" onClick={() => setSelected(new Set())} className="font-semibold text-slate-500 hover:text-indigo-700">
                  Clear selection
                </button>
              </>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left font-semibold text-slate-600">
              <tr>
                {bulkColumns.length > 0 && (
                  <th className="w-8 py-2 pl-5">
                    <input
                      type="checkbox"
                      aria-label={`Select all ${visibleRows.length} listed rows`}
                      title="Select all listed rows, on every page"
                      checked={visibleRows.length > 0 && visibleSelected === visibleRows.length}
                      ref={(element) => { if (element) element.indeterminate = visibleSelected > 0 && visibleSelected < visibleRows.length; }}
                      onChange={(event) => toggleVisible(event.target.checked)}
                      disabled={busy !== null || visibleRows.length === 0}
                    />
                  </th>
                )}
                <th className="px-3 py-2">Line</th>
                {fields.map((field) => (
                  <th key={field.name} className="whitespace-nowrap px-2 py-2">
                    {field.name}{field.required && <span className="text-rose-500"> *</span>}
                  </th>
                ))}
                <th className="px-3 py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paging.pageItems.map((row) => {
                const hasProblem = row.messages.length > 0 && !row.edited;
                const rowName = row.line === null ? 'new row' : `line ${row.line}`;
                return (
                  <Fragment key={row.key}>
                    <tr className={hasProblem ? 'bg-rose-50' : undefined}>
                      {bulkColumns.length > 0 && (
                        <td className="w-8 py-1.5 pl-5">
                          <input
                            type="checkbox"
                            aria-label={`Select ${rowName}`}
                            checked={selected.has(row.key)}
                            onChange={() => toggleRow(row.key)}
                            disabled={busy !== null}
                          />
                        </td>
                      )}
                      <td className="px-3 py-1.5 font-mono text-slate-500">{row.line ?? 'New'}</td>
                      {fields.map((field, index) => (
                        <td key={field.name} className="px-1 py-1.5">
                          <div className="flex items-center gap-1">
                            <input
                              value={row.values[field.name] ?? ''}
                              onChange={(event) => editCell(row.key, field.name, event.target.value)}
                              disabled={busy !== null}
                              autoFocus={index === 0 && row.key === focusKey}
                              aria-label={`${field.name}, ${rowName}`}
                              className="w-full min-w-32 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                            />
                            {LINKS[field.name] && (
                              <SearchSelect
                                value=""
                                onChange={(value) => pickLink(row.key, field.name, value)}
                                loadOptions={linkLoader(field.name, row.values)}
                                title={`Choose the ${LINKS[field.name].record}, ${rowName}`}
                                placeholder="Find"
                                noResultsText={field.name === 'branch' ? 'No branches found. Check the bank name of this row first.' : undefined}
                                disabled={busy !== null}
                                wrapperClassName="shrink-0"
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs outline-none hover:border-indigo-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                              />
                            )}
                          </div>
                        </td>
                      ))}
                      <td className="px-3 py-1.5 text-right">
                        <button type="button" onClick={() => removeRow(row.key)} disabled={busy !== null} aria-label={`Remove ${rowName}`} title="Remove row" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-60">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                    {row.messages.length > 0 && (
                      <tr className={hasProblem ? 'bg-rose-50' : undefined}>
                        <td colSpan={bulkColumns.length > 0 ? 2 : 1} />
                        <td colSpan={fields.length + 1} className={`px-2 pb-2 ${hasProblem ? 'text-rose-700' : 'text-slate-500'}`}>
                          {row.edited ? 'Changed, not checked yet. Was: ' : ''}{row.messages.join(' ')}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={fields.length + 3} className="px-5 py-10 text-center text-slate-400">
                    {rows.length === 0 ? 'No rows left. Add a row or discard this import.' : search ? 'No rows match your search.' : 'No rows with problems.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TablePagination {...paging} onPageChange={paging.setPage} onPageSizeChange={paging.setPageSize} itemLabel="rows" />
      </div>
    </section>
  );
}
