'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowRight, ArrowUp, Calculator, Eye, ListTree, Lock, Pencil, RefreshCw, Search, Target, Unlock, UserMinus } from 'lucide-react';
import {
  LoadingTableRow,
  OperationField,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { TablePagination, usePagination } from '@/components/table-pagination';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { Collector } from '@/lib/collectors';
import { money } from '@/lib/hp';
import { MONTH_LABELS, targetYears } from '@/lib/targets';

interface ListRow {
  collector_id: number;
  collector_name: string;
  is_active: boolean;
  target_year: number;
  amount: number;
  locked: boolean;
  updated_at: string | null;
}

interface MonthDetail {
  month: number;
  collection: number;
  achieved: number;
  locked: boolean;
}

interface CollectorTargetPayload {
  collector_id: number;
  collector_name: string;
  year: number;
  months: MonthDetail[];
  updated_at: string | null;
}

interface MonthRow {
  month: number;
  collection: string;
  locked: boolean;
}

interface BreakdownAgreement {
  agreement_no: string;
  customer_name: string | null;
  amount: number;
}

interface BreakdownPayload {
  total: number;
  agreements: BreakdownAgreement[];
}

const emptyMonths = (): MonthRow[] => Array.from({ length: 12 }, (_, index) => ({ month: index + 1, collection: '', locked: false }));

function achievedTone(percent: number) {
  return percent >= 100 ? 'bg-emerald-500' : percent >= 50 ? 'bg-amber-500' : 'bg-rose-500';
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

function timeAgo(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

type SortColumn = 'collector_name' | 'amount' | 'updated_at';

export default function RecoveryTargetsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('hp-recovery', 'can_read');
  const canUpdate = hasPermission('hp-recovery', 'can_update');
  const canDelete = hasPermission('hp-recovery', 'can_delete');
  const canOffboard = hasPermission('collectors', 'can_update');

  const [year, setYear] = useState(new Date().getFullYear());
  const [monthFilter, setMonthFilter] = useState('');

  const [rows, setRows] = useState<ListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string; action?: { label: string; href: string } } | null>(null);

  const [search, setSearch] = useState('');
  const [sortColumn, setSortColumn] = useState<SortColumn>('collector_name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const [showBulkForm, setShowBulkForm] = useState(false);
  const [bulkYear, setBulkYear] = useState(new Date().getFullYear());
  const [bulkSaving, setBulkSaving] = useState(false);

  const [viewing, setViewing] = useState<CollectorTargetPayload | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const [editing, setEditing] = useState<{ collectorId: number; collectorName: string; year: number } | null>(null);
  const [editMonths, setEditMonths] = useState<MonthRow[]>(emptyMonths);
  const [editLoading, setEditLoading] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [resumingMonth, setResumingMonth] = useState<number | null>(null);

  const [breakdownFor, setBreakdownFor] = useState<{ collectorId: number; collectorName: string; year: number; month: number } | null>(null);
  const [breakdown, setBreakdown] = useState<BreakdownPayload | null>(null);
  const [breakdownLoading, setBreakdownLoading] = useState(false);

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [offboarding, setOffboarding] = useState<ListRow | null>(null);
  const [offboardForm, setOffboardForm] = useState({ replacement_collector_id: '', reason: '' });
  const [offboardSaving, setOffboardSaving] = useState(false);

  const yearOptions = targetYears();

  const fetchData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const query = monthFilter ? `year=${year}&month=${monthFilter}` : `year=${year}`;
      const response = await api.get<ListRow[]>(`/v1/recovery/admin/collector-targets/list?${query}`);
      setRows(response.data || []);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead, year, monthFilter]);

  useEffect(() => {
    const timer = window.setTimeout(fetchData, 0);
    return () => window.clearTimeout(timer);
  }, [fetchData]);

  useEffect(() => {
    if (!canOffboard) return;
    const timer = window.setTimeout(() => {
      api
        .getAll<Collector>('/v1/collectors')
        .then((response) => setCollectors(response.data || []))
        .catch(() => {});
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canOffboard]);

  const replacementOptions = useMemo(
    () =>
      collectors
        .filter((c) => c.is_active && c.id !== offboarding?.collector_id)
        .map((c) => ({ value: String(c.id), label: c.name })),
    [collectors, offboarding]
  );
  // offboarding is a ListRow (a target row), not a Collector — look up the
  // full record from the already-fetched list for its agreement preview.
  const offboardingCollector = useMemo(
    () => collectors.find((c) => c.id === offboarding?.collector_id),
    [collectors, offboarding]
  );

  const openOffboard = (row: ListRow) => {
    setOffboarding(row);
    setOffboardForm({ replacement_collector_id: '', reason: '' });
  };

  const handleOffboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offboarding || offboardSaving) return;
    setOffboardSaving(true);
    setNotice(null);
    try {
      const res = await api.post<{
        exception_agreements_transferred: number;
      }>(`/v1/collectors/${offboarding.collector_id}/offboard`, {
        replacement_collector_id: Number(offboardForm.replacement_collector_id),
        reason: offboardForm.reason || undefined,
      });
      const summary = res.data;
      setNotice({
        type: 'success',
        message:
          `${offboarding.collector_name} marked as left. Target saved and `
          + `${summary?.exception_agreements_transferred ?? 0} exception agreement(s) transferred. `
          + `Go to Assigned Areas & Routes to replace their area and route.`,
        action: { label: 'Go to Assigned Areas & Routes', href: '/dashboard/collector-assignments' },
      });
      setOffboarding(null);
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to mark this collector as left.') });
    } finally {
      setOffboardSaving(false);
    }
  };

  const openBulkForm = () => {
    setBulkYear(year);
    setShowBulkForm(true);
  };

  const handleBulkCalculate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkSaving(true);
    setNotice(null);
    try {
      const response = await api.post<{ collectors: number }>('/v1/recovery/admin/collector-targets/bulk-calculate', { year: bulkYear });
      setNotice({ type: 'success', message: `Targets calculated for ${response.data?.collectors ?? 0} collector(s).` });
      setShowBulkForm(false);
      setYear(bulkYear);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setBulkSaving(false);
    }
  };

  const openView = async (row: ListRow) => {
    setViewLoading(true);
    setViewing(null);
    try {
      const response = await api.get<CollectorTargetPayload>(
        `/v1/recovery/admin/collector-targets?collector_id=${row.collector_id}&year=${year}`
      );
      if (response.data) setViewing(response.data);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setViewLoading(false);
    }
  };

  const handleRecalculate = async () => {
    if (!viewing) return;
    setRecalculating(true);
    setNotice(null);
    try {
      const response = await api.post<CollectorTargetPayload>('/v1/recovery/admin/collector-targets/calculate', {
        collector_id: viewing.collector_id,
        year: viewing.year,
      });
      if (response.data) setViewing(response.data);
      setNotice({ type: 'success', message: 'Recalculated from assigned agreements.' });
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setRecalculating(false);
    }
  };

  const loadEditMonths = useCallback(async (collectorId: number, targetYear: number) => {
    setEditLoading(true);
    try {
      const response = await api.get<CollectorTargetPayload>(
        `/v1/recovery/admin/collector-targets?collector_id=${collectorId}&year=${targetYear}`
      );
      const data = response.data;
      setEditMonths(
        emptyMonths().map((row) => {
          const match = data?.months.find((item) => item.month === row.month);
          return { month: row.month, collection: match ? String(match.collection) : '', locked: match?.locked ?? false };
        })
      );
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setEditLoading(false);
    }
  }, []);

  const openEdit = (row: ListRow) => {
    setEditing({ collectorId: row.collector_id, collectorName: row.collector_name, year });
    setEditMonths(emptyMonths());
    loadEditMonths(row.collector_id, year);
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditSaving(true);
    setNotice(null);
    try {
      await api.put('/v1/recovery/admin/collector-targets', {
        collector_id: editing.collectorId,
        year: editing.year,
        months: editMonths.map((row) => ({ month: row.month, collection: Number(row.collection || 0) })),
      });
      setNotice({ type: 'success', message: 'Targets saved — edited months are now locked and will no longer auto-update.' });
      setEditing(null);
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setEditSaving(false);
    }
  };

  const handleResumeAuto = async (month: number) => {
    if (!editing) return;
    setResumingMonth(month);
    setNotice(null);
    try {
      const response = await api.post<CollectorTargetPayload>('/v1/recovery/admin/collector-targets/resume-auto', {
        collector_id: editing.collectorId,
        year: editing.year,
        month,
      });
      const data = response.data;
      const match = data?.months.find((item) => item.month === month);
      if (match) {
        setEditMonths((current) => current.map((row) => (row.month === month ? { month, collection: String(match.collection), locked: false } : row)));
      }
      setNotice({ type: 'success', message: `${MONTH_LABELS[month - 1]} is back on auto-calculation.` });
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setResumingMonth(null);
    }
  };

  const handleDeleteYear = async () => {
    if (!editing) return;
    if (!confirm(`Delete all of ${editing.collectorName}'s ${editing.year} targets?`)) return;
    try {
      await api.delete(`/v1/recovery/admin/collector-targets?collector_id=${editing.collectorId}&year=${editing.year}`);
      setNotice({ type: 'success', message: 'Targets deleted.' });
      setEditing(null);
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to delete the target.') });
    }
  };

  const openBreakdown = useCallback(async (collectorId: number, collectorName: string, breakdownYear: number, month: number) => {
    setBreakdownFor({ collectorId, collectorName, year: breakdownYear, month });
    setBreakdown(null);
    setBreakdownLoading(true);
    try {
      const response = await api.get<BreakdownPayload>(
        `/v1/recovery/admin/collector-targets/breakdown?collector_id=${collectorId}&year=${breakdownYear}&month=${month}`
      );
      if (response.data) setBreakdown(response.data);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setBreakdownLoading(false);
    }
  }, []);

  // Deep-link support: the "target adjusted" notification sends the admin
  // straight to one month's breakdown via ?collector_id=&year=&month= (see
  // notification-bell.tsx). The params are stripped right after opening so
  // they don't re-trigger or linger in the URL.
  const searchParams = useSearchParams();
  const router = useRouter();
  useEffect(() => {
    const collectorId = searchParams.get('collector_id');
    const paramYear = searchParams.get('year');
    const month = searchParams.get('month');
    if (!collectorId || !paramYear || !month) return;
    const timer = window.setTimeout(() => {
      void openBreakdown(Number(collectorId), 'Collector', Number(paramYear), Number(month));
      router.replace('/dashboard/recovery-targets');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchParams, openBreakdown, router]);

  const inputClass =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-800 tabular-nums focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

  function toggleSort(column: SortColumn) {
    if (sortColumn === column) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumn(column);
      setSortDirection(column === 'collector_name' ? 'asc' : 'desc');
    }
  }

  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = term ? rows.filter((row) => row.collector_name.toLowerCase().includes(term)) : rows;
    return [...filtered].sort((a, b) => {
      let diff = 0;
      if (sortColumn === 'collector_name') diff = a.collector_name.localeCompare(b.collector_name);
      else if (sortColumn === 'amount') diff = a.amount - b.amount;
      else diff = (a.updated_at ? new Date(a.updated_at).getTime() : 0) - (b.updated_at ? new Date(b.updated_at).getTime() : 0);
      return sortDirection === 'asc' ? diff : -diff;
    });
  }, [rows, search, sortColumn, sortDirection]);

  const pagination = usePagination(filteredRows);

  const summary = useMemo(
    () => ({
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      collectorCount: rows.length,
      lockedCount: rows.filter((row) => row.locked).length,
    }),
    [rows]
  );

  const sortIcon = (column: SortColumn) =>
    sortColumn === column ? (sortDirection === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : null;

  if (!canRead) {
    return <OperationNotice type="error">You do not have permission to view collector targets.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <OperationHeader
          eyebrow="Hire Purchase"
          title="Collector Targets"
          description="Monthly collection targets, calculated from each collector's assigned agreements and kept in sync automatically."
          icon={Target}
        />
        {canUpdate && (
          <button
            onClick={openBulkForm}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            <Calculator className="h-4 w-4" /> Set up all collectors
          </button>
        )}
      </div>

      {notice && (
        <OperationNotice type={notice.type}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{notice.message}</span>
            {notice.action && (
              <Link
                href={notice.action.href}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 shadow-sm ring-1 ring-inset ring-emerald-200 transition hover:bg-emerald-50"
              >
                {notice.action.label}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </OperationNotice>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <OperationMetric
          label={monthFilter ? `${MONTH_LABELS[Number(monthFilter) - 1]} ${year} total` : `${year} total`}
          value={money(summary.totalAmount)}
          tone="indigo"
        />
        <OperationMetric label="Collectors tracked" value={String(summary.collectorCount)} tone="slate" />
        <OperationMetric
          label="Manually overridden"
          value={String(summary.lockedCount)}
          tone={summary.lockedCount > 0 ? 'amber' : 'emerald'}
          help={summary.lockedCount > 0 ? 'Locked months won’t auto-update' : 'Everything is on auto-calculation'}
        />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <OperationField label="Year">
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
          >
            {yearOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </OperationField>
        <OperationField label="Month">
          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
          >
            <option value="">All months (year total)</option>
            {MONTH_LABELS.map((label, index) => (
              <option key={label} value={index + 1}>
                {label}
              </option>
            ))}
          </select>
        </OperationField>
        <OperationField label="Search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search collector..."
              className="rounded-xl border border-slate-300 py-2.5 pl-9 pr-3.5 text-sm"
            />
          </div>
        </OperationField>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">
                  <button type="button" onClick={() => toggleSort('collector_name')} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-800">
                    Collector {sortIcon('collector_name')}
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button type="button" onClick={() => toggleSort('amount')} className="ml-auto inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-800">
                    {monthFilter ? `${MONTH_LABELS[Number(monthFilter) - 1]} target` : `${year} total`} {sortIcon('amount')}
                  </button>
                </th>
                <th className="px-4 py-3">
                  <button type="button" onClick={() => toggleSort('updated_at')} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-800">
                    Last updated {sortIcon('updated_at')}
                  </button>
                </th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={4} label="Loading targets..." />
              ) : pagination.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-14 text-center text-slate-400">
                    {search ? 'No collectors match your search.' : 'No collectors found.'}
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((row) => (
                  <tr key={row.collector_id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-semibold text-indigo-700">
                          {initials(row.collector_name)}
                        </span>
                        <span className="font-semibold text-slate-900">{row.collector_name}</span>
                        {!row.is_active && (
                          <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-inset ring-slate-200">
                            Left
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className={`font-semibold ${row.is_active ? 'text-slate-900' : 'text-slate-400 line-through decoration-slate-300'}`}>
                        {money(row.amount)}
                      </span>
                      {row.locked && (
                        <Lock className="ml-2 inline-block h-3.5 w-3.5 text-amber-500" aria-label="Manually overridden" />
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {row.updated_at ? timeAgo(row.updated_at) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-medium">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => openView(row)}
                          title="View monthly targets"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-indigo-600 hover:bg-indigo-50"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canUpdate && (
                          <button
                            onClick={() => openEdit(row)}
                            title="Edit monthly targets"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-amber-600 hover:bg-amber-50"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {canOffboard && row.is_active && (
                          <button
                            onClick={() => openOffboard(row)}
                            title="Mark as left"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100"
                          >
                            <UserMinus className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {!loading && filteredRows.length > 0 && (
              <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                <tr>
                  <td className="px-4 py-3 font-semibold text-slate-700">
                    {filteredRows.length} {filteredRows.length === 1 ? 'collector' : 'collectors'}
                    {search ? ` matching "${search}"` : ''}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900">
                    {money(filteredRows.reduce((sum, row) => sum + row.amount, 0))}
                  </td>
                  <td className="px-4 py-3"></td>
                  <td className="px-4 py-3"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {!loading && filteredRows.length > 0 && (
          <TablePagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageCount={pagination.pageCount}
            total={pagination.total}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="collectors"
          />
        )}
      </section>

      {showBulkForm && (
        <OperationModal title="Set up all collectors" onClose={() => setShowBulkForm(false)} width="max-w-md" icon={Calculator}>
          <form onSubmit={handleBulkCalculate} className="space-y-4 p-6">
            <p className="text-sm text-slate-600">
              Calculates a 12-month target for every collector in the branch from their assigned agreements, and saves it immediately.
              Collectors with nothing assigned show Rs. 0 — they&apos;ll be picked up automatically once something&apos;s assigned to them.
              Any month an admin has manually edited is left untouched.
            </p>
            <OperationField label="Year" required>
              <select
                value={bulkYear}
                onChange={(e) => setBulkYear(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              >
                {yearOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </OperationField>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setShowBulkForm(false)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                Cancel
              </button>
              <button
                type="submit"
                disabled={bulkSaving}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {bulkSaving ? 'Calculating...' : 'Calculate for all collectors'}
              </button>
            </div>
          </form>
        </OperationModal>
      )}

      {(viewing || viewLoading) && (
        <OperationModal
          title={viewing ? `${viewing.collector_name} — ${viewing.year}` : 'Loading...'}
          onClose={() => setViewing(null)}
          width="max-w-2xl"
          icon={Target}
        >
          <div className="space-y-4 p-6">
            {viewLoading || !viewing ? (
              <div className="py-10 text-center text-sm text-slate-400">Loading...</div>
            ) : (
              <>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleRecalculate}
                    disabled={recalculating}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${recalculating ? 'animate-spin' : ''}`} />
                    {recalculating ? 'Recalculating...' : 'Recalculate this collector'}
                  </button>
                </div>
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-2">Month</th>
                        <th className="px-4 py-2 text-right">Target</th>
                        <th className="px-4 py-2 text-right">Achieved</th>
                        <th className="px-4 py-2">Progress</th>
                        <th className="px-4 py-2 text-right"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {viewing.months.map((row, index) => {
                        const percent = row.collection > 0 ? Math.round((row.achieved / row.collection) * 1000) / 10 : null;
                        const clamped = percent !== null ? Math.min(100, Math.max(0, percent)) : 0;
                        return (
                          <tr key={row.month}>
                            <td className="px-4 py-2.5 font-medium text-slate-700">
                              {MONTH_LABELS[index]}
                              {row.locked && <Lock className="ml-1.5 inline-block h-3 w-3 text-amber-500" aria-label="Manually overridden" />}
                            </td>
                            <td className="px-4 py-2.5 text-right text-slate-600">{money(row.collection)}</td>
                            <td className="px-4 py-2.5 text-right text-slate-600">{money(row.achieved)}</td>
                            <td className="px-4 py-2.5">
                              {row.collection > 0 ? (
                                <div className="flex items-center gap-2">
                                  <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100">
                                    <div className={`h-2 rounded-full ${achievedTone(percent ?? 0)}`} style={{ width: `${clamped}%` }} />
                                  </div>
                                  <span className="text-xs font-semibold text-slate-500">{percent}%</span>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">No target</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => openBreakdown(viewing.collector_id, viewing.collector_name, viewing.year, row.month)}
                                title="View agreements behind this figure"
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
                              >
                                <ListTree className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                      <tr>
                        <td className="px-4 py-3 font-semibold text-slate-700">Total</td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900">
                          {money(viewing.months.reduce((sum, row) => sum + row.collection, 0))}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900">
                          {money(viewing.months.reduce((sum, row) => sum + row.achieved, 0))}
                        </td>
                        <td className="px-4 py-3"></td>
                        <td className="px-4 py-3"></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </div>
        </OperationModal>
      )}

      {editing && (
        <OperationModal title={`Edit — ${editing.collectorName} — ${editing.year}`} onClose={() => setEditing(null)} width="max-w-2xl" icon={Pencil}>
          <form onSubmit={handleEditSave} className="space-y-4 p-6">
            <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-700">
              Auto-calculation might get a month wrong occasionally — type a corrected value below and it locks that month so it stops
              auto-updating. Use &ldquo;Resume&rdquo; on a locked month to hand it back to auto-calculation.
            </p>
            <div className="overflow-hidden rounded-2xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Month</th>
                    <th className="px-4 py-2 text-right">Collection target</th>
                    <th className="px-4 py-2 text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {editMonths.map((row, index) => (
                    <tr key={row.month}>
                      <td className="px-4 py-2 font-medium text-slate-700">
                        {MONTH_LABELS[index]}
                        {row.locked && <Lock className="ml-1.5 inline-block h-3 w-3 text-amber-500" aria-label="Manually overridden" />}
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          aria-label={`${MONTH_LABELS[index]} collection target`}
                          value={row.collection}
                          disabled={editLoading}
                          onChange={(e) =>
                            setEditMonths((current) =>
                              current.map((item) => (item.month === row.month ? { ...item, collection: e.target.value } : item))
                            )
                          }
                          className={inputClass}
                        />
                      </td>
                      <td className="px-4 py-2 text-right">
                        {row.locked && (
                          <button
                            type="button"
                            onClick={() => handleResumeAuto(row.month)}
                            disabled={resumingMonth === row.month}
                            title="Resume auto-calculation for this month"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-600 hover:bg-emerald-50 disabled:opacity-50"
                          >
                            <Unlock className="h-3.5 w-3.5" /> {resumingMonth === row.month ? '...' : 'Resume'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              {canDelete ? (
                <button type="button" onClick={handleDeleteYear} className="text-xs font-medium text-rose-600 hover:text-rose-800">
                  Delete this year&apos;s targets
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-3">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving || editLoading}
                  className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {editSaving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </form>
        </OperationModal>
      )}

      {offboarding && (
        <OperationModal
          title={`Mark ${offboarding.collector_name} as left`}
          description="Their collection target is recalculated and any exception-assigned agreements move to the replacement you pick below. Their login is disabled immediately. Route/area coverage isn't changed here — use Replace on the Assigned Areas & Routes page for each one."
          onClose={() => setOffboarding(null)}
          width="max-w-md"
          icon={UserMinus}
        >
          <form onSubmit={handleOffboard} className="space-y-4 p-6">
            <OperationField label="Replacement collector" required>
              <SearchSelect
                value={offboardForm.replacement_collector_id}
                onChange={(value) => setOffboardForm({ ...offboardForm, replacement_collector_id: value })}
                options={replacementOptions}
                placeholder="Select a collector"
                searchPlaceholder="Search collectors..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                required
              />
            </OperationField>
            <OperationField label="Reason">
              <textarea
                value={offboardForm.reason}
                onChange={(e) => setOffboardForm({ ...offboardForm, reason: e.target.value })}
                rows={2}
                placeholder="Collector left the company"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </OperationField>
            {(offboardingCollector?.agreements_count ?? 0) > 0 && (
              <p className="rounded-xl bg-indigo-50 px-3 py-2.5 text-xs text-indigo-700 ring-1 ring-inset ring-indigo-200">
                {offboardingCollector?.agreements_count} exception-assigned agreement{offboardingCollector?.agreements_count === 1 ? '' : 's'} totaling {money(offboardingCollector?.agreements_outstanding_total ?? 0)} will also move to the collector you choose.
              </p>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setOffboarding(null)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                Cancel
              </button>
              <button
                type="submit"
                disabled={offboardSaving || !offboardForm.replacement_collector_id}
                className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {offboardSaving ? 'Transferring...' : 'Mark as left & transfer'}
              </button>
            </div>
          </form>
        </OperationModal>
      )}

      {breakdownFor && (
        <OperationModal
          title={`${breakdownFor.collectorName} — ${MONTH_LABELS[breakdownFor.month - 1]} ${breakdownFor.year}`}
          description="Agreements behind this month's calculated target"
          onClose={() => setBreakdownFor(null)}
          width="max-w-xl"
          icon={ListTree}
        >
          <div className="space-y-4 p-6">
            {breakdownLoading || !breakdown ? (
              <div className="py-10 text-center text-sm text-slate-400">Loading...</div>
            ) : breakdown.agreements.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-400">
                No agreements contribute to this month.
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Agreement</th>
                      <th className="px-4 py-2">Customer</th>
                      <th className="px-4 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {breakdown.agreements.map((row) => (
                      <tr key={row.agreement_no}>
                        <td className="px-4 py-2.5 font-medium text-slate-700">{row.agreement_no}</td>
                        <td className="px-4 py-2.5 text-slate-600">{row.customer_name ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right text-slate-600">{money(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                    <tr>
                      <td colSpan={2} className="px-4 py-3 font-semibold text-slate-700">
                        Total
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900">{money(breakdown.total)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </OperationModal>
      )}
    </div>
  );
}
