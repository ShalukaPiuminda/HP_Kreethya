'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, LoaderCircle, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { ApiError, api, getApiErrorMessage } from '@/lib/api';
import { useConfirm } from '@/components/confirm-dialog';
import { OperationNotice } from '@/components/operation-ui';
import { TablePagination, usePagination } from '@/components/table-pagination';

type Values = Record<string, string | null>;

export type ImportDraft = {
  id: string;
  file_name: string;
  rows: { id: number; line: number | null; values: Values }[];
  row_errors: { id: number; messages: string[] }[];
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
  const [changed, setChanged] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [busy, setBusy] = useState<'check' | 'publish' | 'discard' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [focusKey, setFocusKey] = useState<number | null>(null);

  const fields = useMemo(
    () => columns.map((column) => ({ name: column.replace(/\*$/, ''), required: column.endsWith('*') })),
    [columns]
  );
  // Edited rows stay listed until the next check, so a row does not vanish while it is being fixed.
  const visibleRows = useMemo(
    () => (onlyProblems ? rows.filter((row) => row.messages.length > 0) : rows),
    [onlyProblems, rows]
  );
  const paging = usePagination(visibleRows, 50);
  const problemCount = rows.filter((row) => row.messages.length > 0 && !row.edited).length;
  const url = `/v1/opening-balances/import/${type}/draft`;

  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  function loadChecked(next: ImportDraft) {
    setRows(toRows(next));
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

  function removeRow(key: number) {
    setRows((current) => current.filter((row) => row.key !== key));
    setChanged(true);
  }

  function addRow() {
    const key = ++nextKey;
    setRows((current) => [...current, { key, line: null, values: {}, messages: [], edited: true }]);
    setOnlyProblems(false);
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

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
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

        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left font-semibold text-slate-600">
              <tr>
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
                      <td className="px-3 py-1.5 font-mono text-slate-500">{row.line ?? 'New'}</td>
                      {fields.map((field, index) => (
                        <td key={field.name} className="px-1 py-1.5">
                          <input
                            value={row.values[field.name] ?? ''}
                            onChange={(event) => editCell(row.key, field.name, event.target.value)}
                            disabled={busy !== null}
                            autoFocus={index === 0 && row.key === focusKey}
                            aria-label={`${field.name}, ${rowName}`}
                            className="w-full min-w-32 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                          />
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
                        <td />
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
                  <td colSpan={fields.length + 2} className="px-5 py-10 text-center text-slate-400">
                    {rows.length === 0 ? 'No rows left. Add a row or discard this import.' : 'No rows with problems.'}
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
