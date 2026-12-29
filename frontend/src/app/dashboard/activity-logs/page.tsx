'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, History, LoaderCircle, RefreshCcw, Search } from 'lucide-react';
import {
  LoadingTableRow,
  OperationField,
  OperationHeader,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { dateInputValue } from '@/lib/purchases';
import { useAuth } from '@/lib/auth-context';

type ActivityRow = {
  id: number;
  event: string;
  module: string;
  subject_type: string | null;
  subject_id: string | null;
  subject_label: string | null;
  user_id: number | null;
  username: string | null;
  BC: string | null;
  ip: string | null;
  route: string | null;
  created_at: string;
};

type ActivityDetail = ActivityRow & {
  changes: { old?: Record<string, unknown>; new?: Record<string, unknown>; truncated?: boolean; fields?: string[] } & Record<string, unknown> | null;
};

type ListResponse = {
  items: ActivityRow[];
  page: number;
  per_page: number;
  has_more: boolean;
};

type FilterOptions = {
  modules: string[];
  events: string[];
  users: Array<{ id: number; username: string; BC: string | null }>;
  branches: string[];
};

type Filters = {
  from: string;
  to: string;
  user_id: string;
  bc: string;
  module: string;
  event: string;
  search: string;
};


const INPUT =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';

export default function ActivityLogsPage() {
  const { isSuperAdmin, loading: authLoading } = useAuth();
  const router = useRouter();
  const [filters, setFilters] = useState<Filters>({ from: dateInputValue(), to: dateInputValue(), user_id: '', bc: '', module: '', event: '', search: '' });
  const [applied, setApplied] = useState<Filters>(filters);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<FilterOptions | null>(null);
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async (query: Filters, pageNo: number) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNo) });
      Object.entries(query).forEach(([key, value]) => {
        if (value.trim() !== '') params.set(key, value.trim());
      });
      const response = await api.get<ListResponse>(`/v1/activity-logs?${params.toString()}`);
      setRows(response.data?.items ?? []);
      setHasMore(Boolean(response.data?.has_more));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load the activity log.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (authLoading) return;
      if (!isSuperAdmin) {
        router.replace('/dashboard');
        return;
      }
      void load(applied, page);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authLoading, isSuperAdmin, router, load, applied, page]);

  useEffect(() => {
    if (authLoading || !isSuperAdmin) return;
    api.get<FilterOptions>('/v1/activity-logs/filters')
      .then((response) => setOptions(response.data ?? null))
      .catch(() => setOptions(null));
  }, [authLoading, isSuperAdmin]);

  function applyFilters(event?: React.FormEvent) {
    event?.preventDefault();
    setPage(1);
    setApplied({ ...filters });
  }

  async function openDetail(row: ActivityRow) {
    setDetail({ ...row, changes: null });
    setDetailLoading(true);
    try {
      const response = await api.get<ActivityDetail>(`/v1/activity-logs/${row.id}`);
      if (response.data) setDetail(response.data);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load log details.'));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }

  const set = (key: keyof Filters) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters((current) => ({ ...current, [key]: event.target.value }));

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Administration"
        title="Activity Log"
        description="Who created, changed, cancelled or deleted records across the system. Click a row to see exactly what changed."
        icon={History}
      />

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      <form onSubmit={applyFilters} className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
        <OperationField label="From">
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={set('from')} className={INPUT} />
        </OperationField>
        <OperationField label="To">
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={set('to')} className={INPUT} />
        </OperationField>
        <OperationField label="User">
          <select value={filters.user_id} onChange={set('user_id')} className={INPUT}>
            <option value="">All users</option>
            {options?.users.map((user) => (
              <option key={user.id} value={user.id}>{user.username}{user.BC ? ` (${user.BC})` : ''}</option>
            ))}
          </select>
        </OperationField>
        <OperationField label="Branch">
          <select value={filters.bc} onChange={set('bc')} className={INPUT}>
            <option value="">All branches</option>
            {options?.branches.map((bc) => <option key={bc} value={bc}>{bc}</option>)}
          </select>
        </OperationField>
        <OperationField label="Module">
          <select value={filters.module} onChange={set('module')} className={INPUT}>
            <option value="">All modules</option>
            {options?.modules.map((module) => <option key={module} value={module}>{humanize(module)}</option>)}
          </select>
        </OperationField>
        <OperationField label="Action">
          <select value={filters.event} onChange={set('event')} className={INPUT}>
            <option value="">All actions</option>
            {(options?.events ?? ['created', 'updated', 'cancelled', 'deleted', 'receipt_edited', 'receipt_cancelled']).map((event) => (
              <option key={event} value={event}>{humanize(event)}</option>
            ))}
          </select>
        </OperationField>
        <OperationField label="Record no.">
          <input type="search" value={filters.search} onChange={set('search')} placeholder="e.g. INV-HQ-…" className={INPUT} />
        </OperationField>
        <div className="flex items-end gap-2">
          <button type="submit" className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700">
            <Search className="h-4 w-4" /> Search
          </button>
          <button
            type="button"
            onClick={() => void load(applied, page)}
            className="rounded-xl border border-slate-200 p-2 text-slate-500 transition hover:bg-slate-50 hover:text-indigo-600"
            aria-label="Refresh"
          >
            <RefreshCcw className="h-4 w-4" />
          </button>
        </div>
      </form>

      <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Time</th>
                <th className="px-5 py-3.5">User</th>
                <th className="px-5 py-3.5">Branch</th>
                <th className="px-5 py-3.5">Module</th>
                <th className="px-5 py-3.5">Action</th>
                <th className="px-5 py-3.5">Record</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <LoadingTableRow columns={6} label="Loading activity..." />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-14 text-center text-slate-400">No activity found for these filters.</td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => void openDetail(row)}
                    className="cursor-pointer border-t border-slate-100 transition hover:bg-indigo-50/50"
                  >
                    <td className="whitespace-nowrap px-5 py-3 text-slate-700">{formatDateTime(row.created_at)}</td>
                    <td className="px-5 py-3 font-medium text-slate-900">{row.username ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{row.BC ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-600">{humanize(row.module)}</td>
                    <td className="px-5 py-3"><EventPill event={row.event} /></td>
                    <td className="px-5 py-3 text-slate-700">
                      <div className="font-medium">{row.subject_label ?? (row.subject_id ? `#${row.subject_id}` : '—')}</div>
                      {row.subject_type && <div className="text-xs text-slate-400">{row.subject_type}</div>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-sm text-slate-500">
          <span>Page {page}</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" /> Previous
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {detail && (
        <OperationModal
          title={`${humanize(detail.event)} · ${detail.subject_label ?? detail.subject_type ?? 'Record'}`}
          description={`${detail.username ?? 'Unknown user'} · ${detail.BC ?? '—'} · ${formatDateTime(detail.created_at)}${detail.ip ? ` · ${detail.ip}` : ''}`}
          onClose={() => setDetail(null)}
          width="max-w-3xl"
          icon={History}
        >
          <div className="space-y-4 p-6">
            {detail.route && <p className="font-mono text-xs text-slate-400">{detail.route}</p>}
            {detailLoading ? (
              <div className="py-10 text-center text-slate-400">
                <LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" /> Loading changes...
              </div>
            ) : (
              <ChangesTable changes={detail.changes} />
            )}
          </div>
        </OperationModal>
      )}
    </div>
  );
}

function ChangesTable({ changes }: { changes: ActivityDetail['changes'] }) {
  if (!changes) return <p className="text-sm text-slate-400">No field details were recorded.</p>;
  if (changes.truncated) {
    return (
      <OperationNotice type="warning" details={changes.fields}>
        This change was too large to store in full. Fields that changed:
      </OperationNotice>
    );
  }

  const oldValues = changes.old ?? {};
  const newValues = changes.new ?? {};
  const hasDiff = 'old' in changes || 'new' in changes;
  const source = hasDiff ? { ...oldValues, ...newValues } : changes;
  const fields = Object.keys(source);

  if (fields.length === 0) return <p className="text-sm text-slate-400">No field details were recorded.</p>;

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2.5">Field</th>
            {hasDiff ? (
              <>
                <th className="px-4 py-2.5">Before</th>
                <th className="px-4 py-2.5">After</th>
              </>
            ) : (
              <th className="px-4 py-2.5">Value</th>
            )}
          </tr>
        </thead>
        <tbody>
          {fields.map((field) => (
            <tr key={field} className="border-t border-slate-100 align-top">
              <td className="px-4 py-2 font-medium text-slate-700">{field}</td>
              {hasDiff ? (
                <>
                  <td className="break-all px-4 py-2 text-rose-700">{formatValue(oldValues[field], field in oldValues)}</td>
                  <td className="break-all px-4 py-2 text-emerald-700">{formatValue(newValues[field], field in newValues)}</td>
                </>
              ) : (
                <td className="break-all px-4 py-2 text-slate-700">{formatValue((changes as Record<string, unknown>)[field], true)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EventPill({ event }: { event: string }) {
  const styles: Record<string, string> = {
    created: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    updated: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
    cancelled: 'bg-amber-50 text-amber-700 ring-amber-200',
    deleted: 'bg-rose-50 text-rose-700 ring-rose-200',
    receipt_edited: 'bg-violet-50 text-violet-700 ring-violet-200',
    receipt_cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ring-inset ${styles[event] ?? 'bg-slate-100 text-slate-600 ring-slate-200'}`}>
      {humanize(event)}
    </span>
  );
}

function formatValue(value: unknown, present: boolean) {
  if (!present) return <span className="text-slate-300">—</span>;
  if (value === null || value === undefined || value === '') return <span className="italic text-slate-400">empty</span>;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function humanize(value: string) {
  return value.replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value));
}
