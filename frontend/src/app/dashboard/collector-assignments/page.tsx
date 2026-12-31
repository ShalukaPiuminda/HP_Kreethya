'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Ban, CalendarClock, Pencil, Repeat } from 'lucide-react';
import {
  LoadingTableRow,
  OperationField,
  OperationHeader,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { TablePagination, usePagination } from '@/components/table-pagination';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { Collector } from '@/lib/collectors';

interface AreaOption {
  id: number;
  name: string;
}

interface RouteOption {
  id: number;
  name: string;
  area_id: number;
}

interface Assignment {
  id: number;
  collector_id: number;
  scope: 'area' | 'route';
  area_id: number;
  route_id: number | null;
  start_date: string;
  end_date: string | null;
  weekdays: number[] | null;
  source: 'normal' | 'replacement';
  replaces_assignment_id: number | null;
  reason: string | null;
  notes: string | null;
  status: 'active' | 'cancelled';
  has_ended: boolean;
  collector?: { id: number; name: string; is_active?: boolean };
  area?: { id: number; name: string };
  route?: { id: number; name: string; area_id: number };
  replaces?: { id: number; collector?: { id: number; name: string } };
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const emptyForm = {
  collector_id: '',
  scope: 'route' as 'area' | 'route',
  area_id: '',
  route_id: '',
  start_date: new Date().toISOString().slice(0, 10),
  end_date: '',
  standing: true,
  weekdays: [] as number[],
  notes: '',
};

function formatRange(a: Assignment) {
  if (!a.end_date) return `${a.start_date} → ongoing`;
  return a.start_date === a.end_date ? a.start_date : `${a.start_date} → ${a.end_date}`;
}

/** Day-of-week (0=Sun..6=Sat) for a "YYYY-MM-DD" date input value, parsed as local calendar date. */
function weekdayOf(dateStr: string): number | null {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [year, month, day] = parts;
  return new Date(year, month - 1, day).getDay();
}

/** True when a date range is short/finite enough to list out, and none of the selected weekdays fall in it. */
function weekdaysMissRange(startDate: string, endDate: string, weekdays: number[]): boolean {
  if (weekdays.length === 0 || !endDate) return false;
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return false;
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    if (weekdays.includes(d.getDay())) return false;
  }
  return true;
}

/** Inclusive day count between two "YYYY-MM-DD" dates. */
function rangeLengthDays(startDate: string, endDate: string): number {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

// Below this many days a weekly pattern can't actually repeat, so the
// weekday picker is hidden in favor of a plain "every day in this range" note.
const MIN_WEEKDAY_RANGE_DAYS = 14;

/** Standing assignments (no end date) are always recurring; a blank end date means "not chosen yet" — allow until it's set. */
function computeCanUseWeekdays(standing: boolean, startDate: string, endDate: string): boolean {
  if (standing || endDate === '') return true;
  return rangeLengthDays(startDate, endDate) >= MIN_WEEKDAY_RANGE_DAYS;
}

function statusInfo(a: Assignment) {
  if (a.status === 'cancelled') return { label: 'cancelled', className: 'bg-slate-100 text-slate-500' };
  if (a.has_ended) return { label: 'ended', className: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200' };
  return { label: 'active', className: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200' };
}

/**
 * A normal assignment can look "active" in its own row while actually being
 * covered by someone else right now — find the active replacement targeting
 * it, if any, so the table can make that connection obvious instead of
 * leaving the admin to notice two separate rows line up.
 */
/**
 * Who's actually covering this assignment right now — following the full
 * replacement chain to its end, not just one hop. A replacement can itself be
 * replaced (e.g. the collector who took over also leaves), so a 'normal' row
 * replaced twice needs to show the second collector, not the first; and the
 * first replacement's own row needs to show the second too, now that it can
 * be replaced in turn.
 */
function activeReplacementFor(assignment: Assignment, all: Assignment[]): Assignment | null {
  const today = new Date().toISOString().slice(0, 10);
  let current = assignment;
  let latest: Assignment | null = null;

  for (;;) {
    const next = all.find(
      (r) =>
        r.source === 'replacement' &&
        r.replaces_assignment_id === current.id &&
        r.status === 'active' &&
        r.start_date <= today &&
        (!r.end_date || r.end_date >= today),
    );
    if (!next) break;
    latest = next;
    current = next;
  }

  return latest;
}

/** "ended 3 months ago" style label for a past end_date, so an ended row doesn't read the same whether it ended yesterday or last year. */
function endedAgo(endDate: string): string {
  const days = Math.round((Date.now() - new Date(endDate).getTime()) / 86_400_000);
  if (days <= 0) return 'ended today';
  if (days === 1) return 'ended yesterday';
  if (days < 30) return `ended ${days} days ago`;
  if (days < 365) return `ended ${Math.round(days / 30)} month${Math.round(days / 30) === 1 ? '' : 's'} ago`;
  return `ended ${Math.round(days / 365)} year${Math.round(days / 365) === 1 ? '' : 's'} ago`;
}

function formatWeekdays(weekdays: number[] | null) {
  if (!weekdays || weekdays.length === 0) return 'Every day';
  return weekdays
    .slice()
    .sort()
    .map((d) => WEEKDAY_LABELS[d])
    .join(', ');
}

export default function CollectorAssignmentsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('collector-assignments', 'can_read');
  const canCreate = hasPermission('collector-assignments', 'can_create');
  const canUpdate = hasPermission('collector-assignments', 'can_update');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [areas, setAreas] = useState<AreaOption[]>([]);
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [filterCollector, setFilterCollector] = useState('');
  const [filterArea, setFilterArea] = useState('');
  const [filterStatus, setFilterStatus] = useState('active');

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [replacing, setReplacing] = useState<Assignment | null>(null);
  const [replaceForm, setReplaceForm] = useState({ collector_id: '', start_date: '', end_date: '', reason: '', notes: '' });

  const pagination = usePagination(assignments);
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>());
  const [highlightedId, setHighlightedId] = useState<number | null>(null);

  const jumpToAssignment = (id: number) => {
    const index = assignments.findIndex((a) => a.id === id);
    if (index === -1) {
      setNotice({ type: 'error', message: 'That assignment isn’t visible under the current filters.' });
      return;
    }
    pagination.setPage(Math.floor(index / pagination.pageSize) + 1);
    setHighlightedId(id);
    window.setTimeout(() => {
      rowRefs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 0);
    window.setTimeout(() => setHighlightedId((current) => (current === id ? null : current)), 2000);
  };

  const fetchLookups = useCallback(async () => {
    const [cRes, aRes, rRes] = await Promise.all([
      api.getAll<Collector>('/v1/collectors'),
      api.getAll<AreaOption>('/v1/areas'),
      api.getAll<RouteOption>('/v1/routes'),
    ]);
    setCollectors(cRes.data || []);
    setAreas(aRes.data || []);
    setRoutes(rRes.data || []);
  }, []);

  const fetchAssignments = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (filterCollector) query.set('collector_id', filterCollector);
      if (filterArea) query.set('area_id', filterArea);
      // "ended" isn't a status the backend knows about — it's a currently-active
      // assignment whose end_date has passed, so ask for "active" and split the
      // two apart client-side below.
      if (filterStatus) query.set('status', filterStatus === 'ended' ? 'active' : filterStatus);
      const res = await api.getAll<Assignment>(`/v1/recovery/admin/assignments?${query}`);
      const rows = res.data || [];
      setAssignments(
        filterStatus === 'ended' ? rows.filter((a) => a.has_ended)
          : filterStatus === 'active' ? rows.filter((a) => !a.has_ended)
          : rows
      );
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead, filterCollector, filterArea, filterStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchLookups().catch(() => {});
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchLookups]);

  useEffect(() => {
    const timer = window.setTimeout(fetchAssignments, 0);
    return () => window.clearTimeout(timer);
  }, [fetchAssignments]);

  const collectorOptions = useMemo(() => collectors.map((c) => ({ value: String(c.id), label: c.name })), [collectors]);
  // Only active collectors can be handed new coverage — a departed collector should
  // still show up in the filter above (for looking at their past assignments) but
  // never be assignable here.
  const activeCollectorOptions = useMemo(
    () => collectors.filter((c) => c.is_active).map((c) => ({ value: String(c.id), label: c.name })),
    [collectors]
  );
  const areaOptions = useMemo(() => areas.map((a) => ({ value: String(a.id), label: a.name })), [areas]);
  const routeOptionsForArea = useMemo(
    () => (form.area_id ? routes.filter((r) => String(r.area_id) === form.area_id) : []).map((r) => ({ value: String(r.id), label: r.name })),
    [routes, form.area_id]
  );

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm);
    setConflict(null);
    setShowForm(true);
  };

  const openEdit = (assignment: Assignment) => {
    setEditingId(assignment.id);
    setForm({
      collector_id: String(assignment.collector_id),
      scope: assignment.scope,
      area_id: String(assignment.area_id),
      route_id: assignment.route_id ? String(assignment.route_id) : '',
      start_date: assignment.start_date,
      end_date: assignment.end_date ?? '',
      standing: !assignment.end_date,
      weekdays: assignment.weekdays ?? [],
      notes: assignment.notes ?? '',
    });
    setConflict(null);
    setShowForm(true);
  };

  const buildPayload = () => ({
    collector_id: Number(form.collector_id),
    scope: form.scope,
    area_id: Number(form.area_id),
    route_id: form.scope === 'route' ? Number(form.route_id) : null,
    start_date: form.start_date,
    end_date: form.standing ? null : form.end_date || null,
    weekdays: form.weekdays.length > 0 ? form.weekdays : null,
    notes: form.notes || null,
  });

  const checkConflict = useCallback(async () => {
    if (!form.collector_id || !form.area_id || (form.scope === 'route' && !form.route_id) || !form.start_date) {
      setConflict(null);
      return;
    }
    try {
      const res = await api.post<{ conflict: { collector_name: string; start_date: string; end_date: string | null } | null }>(
        '/v1/recovery/admin/assignments/check-conflict',
        { ...buildPayload(), excluding_assignment_id: editingId }
      );
      const found = res.data?.conflict;
      setConflict(
        found
          ? `${found.collector_name} is already assigned here from ${found.start_date}${found.end_date ? ` to ${found.end_date}` : ' (ongoing)'}.`
          : null
      );
    } catch {
      setConflict(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, editingId]);

  useEffect(() => {
    const timer = window.setTimeout(checkConflict, 300);
    return () => window.clearTimeout(timer);
  }, [checkConflict]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (weekdaysNeverMatch) {
      setNotice({ type: 'error', message: 'None of the selected day(s) occur within the chosen date range.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      if (editingId) {
        await api.put(`/v1/recovery/admin/assignments/${editingId}`, buildPayload());
        setNotice({ type: 'success', message: 'Assignment updated.' });
      } else {
        await api.post('/v1/recovery/admin/assignments', buildPayload());
        setNotice({ type: 'success', message: 'Assignment created.' });
      }
      setShowForm(false);
      fetchAssignments();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to save the assignment.') });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelAssignment = async (assignment: Assignment) => {
    if (!confirm(`Cancel ${assignment.collector?.name}'s assignment to ${assignment.route?.name ?? assignment.area?.name}?`)) return;
    try {
      await api.post(`/v1/recovery/admin/assignments/${assignment.id}/cancel`, {});
      fetchAssignments();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to cancel the assignment.') });
    }
  };

  const openReplace = (assignment: Assignment) => {
    setReplacing(assignment);
    setReplaceForm({ collector_id: '', start_date: assignment.start_date, end_date: assignment.end_date ?? '', reason: '', notes: '' });
  };

  // The replacement silently inherits the original assignment's weekday
  // restriction (see backend replace()) — warn if the chosen dates would
  // never actually land on one of those days, so a replacement meant to
  // cover "starting now" doesn't silently fail to apply today.
  const replaceWeekdaysNeverMatch = Boolean(
    replacing?.weekdays?.length && weekdaysMissRange(replaceForm.start_date, replaceForm.end_date, replacing.weekdays),
  );

  const handleReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replacing) return;
    if (replaceWeekdaysNeverMatch) {
      setNotice({ type: 'error', message: 'This replacement inherits the original’s weekday restriction, which never falls within the chosen dates.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await api.post(`/v1/recovery/admin/assignments/${replacing.id}/replace`, {
        collector_id: Number(replaceForm.collector_id),
        start_date: replaceForm.start_date,
        end_date: replaceForm.end_date || null,
        reason: replaceForm.reason,
        notes: replaceForm.notes || null,
      });
      setNotice({ type: 'success', message: 'Replacement assignment created.' });
      setReplacing(null);
      fetchAssignments();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to create the replacement.') });
    } finally {
      setSaving(false);
    }
  };

  const toggleWeekday = (day: number) => {
    setForm((current) => ({
      ...current,
      weekdays: current.weekdays.includes(day) ? current.weekdays.filter((d) => d !== day) : [...current.weekdays, day],
    }));
  };

  const weekdayMode = form.weekdays.length > 0;
  const isSingleDay = !form.standing && form.end_date !== '' && form.end_date === form.start_date;
  const canUseWeekdays = computeCanUseWeekdays(form.standing, form.start_date, form.end_date);
  const weekdaysNeverMatch = canUseWeekdays && weekdaysMissRange(form.start_date, form.end_date, form.weekdays);

  function setRecurrenceMode(mode: 'every' | 'weekdays') {
    if (mode === 'every') {
      setForm((current) => ({ ...current, weekdays: [] }));
    } else {
      setForm((current) => {
        if (current.weekdays.length > 0) return current;
        const day = weekdayOf(current.start_date);
        return { ...current, weekdays: day !== null ? [day] : [] };
      });
    }
  }

  if (!canRead) {
    return <OperationNotice type="error">You do not have permission to view collector assignments.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <OperationHeader
          eyebrow="Operations Setup"
          title="Assigned Areas & Routes"
          description="Schedule which collector covers which area or route, and when — daily, weekly, monthly, or as a temporary replacement."
          icon={CalendarClock}
        />
        {canCreate && (
          <button
            onClick={openCreate}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            + New Assignment
          </button>
        )}
      </div>

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <SearchSelect
            value={filterCollector}
            onChange={setFilterCollector}
            options={collectorOptions}
            placeholder="All collectors"
            emptyOption="All collectors"
            searchPlaceholder="Search collectors..."
            wrapperClassName="w-56"
          />
          <SearchSelect
            value={filterArea}
            onChange={setFilterArea}
            options={areaOptions}
            placeholder="All areas"
            emptyOption="All areas"
            searchPlaceholder="Search areas..."
            wrapperClassName="w-56"
          />
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
          >
            <option value="active">Active</option>
            <option value="ended">Ended</option>
            <option value="cancelled">Cancelled</option>
            <option value="">All statuses</option>
          </select>
        </div>

        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Collector</th>
                <th className="px-4 py-3">Area / Route</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Dates</th>
                <th className="px-4 py-3">Weekdays</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={7} label="Loading assignments..." />
              ) : pagination.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center text-slate-400">
                    No assignments found.
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((a) => {
                  const coveredBy = activeReplacementFor(a, assignments);
                  const needsReplacement = a.status === 'active' && !coveredBy && a.collector?.is_active === false;

                  return (
                  <tr
                    key={a.id}
                    ref={(el) => {
                      if (el) rowRefs.current.set(a.id, el);
                      else rowRefs.current.delete(a.id);
                    }}
                    className={`transition-colors ${highlightedId === a.id ? 'bg-indigo-50 ring-1 ring-inset ring-indigo-300' : ''} ${
                      a.status === 'cancelled' ? 'opacity-50' : a.has_ended ? 'opacity-70' : coveredBy ? 'opacity-60' : ''
                    }`}
                  >
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <span className={needsReplacement ? 'text-slate-400 line-through decoration-slate-300' : ''}>
                        {a.collector?.name}
                      </span>
                      {needsReplacement && (
                        <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
                          <AlertTriangle className="h-3 w-3" />
                          Replace this
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {a.scope === 'area' ? `${a.area?.name} (whole area)` : `${a.route?.name} — ${a.area?.name}`}
                    </td>
                    <td className="px-4 py-3">
                      {a.source === 'replacement' ? (
                        <button
                          type="button"
                          onClick={() => a.replaces && jumpToAssignment(a.replaces.id)}
                          title="Jump to the original assignment"
                          className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200 hover:bg-amber-100"
                        >
                          Replacing {a.replaces?.collector?.name ?? '—'}
                        </button>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                          Normal
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatRange(a)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatWeekdays(a.weekdays)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${statusInfo(a).className}`}>
                        {statusInfo(a).label}
                      </span>
                      {a.status === 'active' && a.has_ended && a.end_date && (
                        <div className="mt-1 text-[11px] text-slate-400">{endedAgo(a.end_date)}</div>
                      )}
                      {coveredBy && (
                        <div className="mt-1 text-[11px] font-medium text-amber-600">
                          Currently covered by {coveredBy.collector?.name ?? 'another collector'}
                          {coveredBy.end_date ? ` until ${coveredBy.end_date}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canUpdate && a.status === 'active' && !coveredBy && (
                        <div className="flex justify-end gap-2 text-xs font-medium">
                          <button
                            onClick={() => openEdit(a)}
                            title="Edit assignment"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-indigo-600 hover:bg-indigo-50"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => openReplace(a)}
                            title="Create temporary replacement"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-amber-600 hover:bg-amber-50"
                          >
                            <Repeat className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => handleCancelAssignment(a)}
                            title="Cancel assignment"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-rose-600 hover:bg-rose-50"
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {!loading && assignments.length > 0 && (
          <TablePagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageCount={pagination.pageCount}
            total={pagination.total}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="assignments"
          />
        )}
      </section>

      {showForm && (
        <OperationModal
          title={editingId ? 'Edit Assignment' : 'New Assignment'}
          onClose={() => setShowForm(false)}
          width="max-w-xl"
          icon={CalendarClock}
        >
          <form onSubmit={handleSave} className="space-y-4 p-6">
            {conflict && <OperationNotice type="error">{conflict}</OperationNotice>}

            <OperationField label="Collector" required>
              <SearchSelect
                value={form.collector_id}
                onChange={(v) => setForm({ ...form, collector_id: v })}
                options={activeCollectorOptions}
                placeholder="Select a collector"
                searchPlaceholder="Search collectors..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                required
              />
            </OperationField>

            <OperationField label="Scope" required>
              <div className="flex gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={form.scope === 'route'}
                    onChange={() => setForm({ ...form, scope: 'route' })}
                  />
                  One route
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={form.scope === 'area'}
                    onChange={() => setForm({ ...form, scope: 'area', route_id: '' })}
                  />
                  Whole area
                </label>
              </div>
            </OperationField>

            <OperationField label="Area" required>
              <SearchSelect
                value={form.area_id}
                onChange={(v) => setForm({ ...form, area_id: v, route_id: '' })}
                options={areaOptions}
                placeholder="Select an area"
                searchPlaceholder="Search areas..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                required
              />
            </OperationField>

            {form.scope === 'route' && (
              <OperationField label="Route" required help={!form.area_id ? 'Pick an area first.' : undefined}>
                <SearchSelect
                  value={form.route_id}
                  onChange={(v) => setForm({ ...form, route_id: v })}
                  options={routeOptionsForArea}
                  placeholder="Select a route"
                  searchPlaceholder="Search routes..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  required
                />
              </OperationField>
            )}

            <div className="grid grid-cols-2 gap-3">
              <OperationField label="Start date" required>
                <input
                  type="date"
                  value={form.start_date}
                  onChange={(e) => {
                    const value = e.target.value;
                    setForm((current) => {
                      // Range too short for a weekly pattern to repeat: the weekday
                      // filter is meaningless (and a footgun if the wrong day ends up
                      // selected) — drop it.
                      if (!computeCanUseWeekdays(current.standing, value, current.end_date)) {
                        return { ...current, start_date: value, weekdays: [] };
                      }
                      // Only auto-add the matching weekday once the admin has already
                      // opted into "specific days" mode — otherwise picking a date
                      // would silently narrow an "every day" assignment.
                      if (current.weekdays.length === 0) return { ...current, start_date: value };
                      const day = weekdayOf(value);
                      return {
                        ...current,
                        start_date: value,
                        weekdays: day !== null && !current.weekdays.includes(day) ? [...current.weekdays, day] : current.weekdays,
                      };
                    });
                  }}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  required
                />
              </OperationField>
              <OperationField label="End date" help={form.standing ? 'Ongoing — no end date set.' : undefined}>
                <input
                  type="date"
                  value={form.end_date}
                  min={form.start_date}
                  disabled={form.standing}
                  onChange={(e) => {
                    const value = e.target.value;
                    setForm((current) => ({
                      ...current,
                      end_date: value,
                      // Too short a range for a weekly pattern to repeat — the choice
                      // becomes meaningless (or a footgun if the wrong day is picked),
                      // so collapse back to "every day".
                      weekdays: computeCanUseWeekdays(current.standing, current.start_date, value) ? current.weekdays : [],
                    }));
                  }}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm disabled:bg-slate-100"
                />
              </OperationField>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={form.standing}
                onChange={(e) => setForm({ ...form, standing: e.target.checked, end_date: e.target.checked ? '' : form.end_date })}
              />
              Standing assignment (no end date — this is the collector&apos;s normal, ongoing coverage)
            </label>

            {!canUseWeekdays ? (
              <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                {isSingleDay
                  ? `This is a single-day assignment (${form.start_date}), so there's no “which days” choice to make — it just applies that one day.`
                  : `This range (${form.start_date} → ${form.end_date}) is too short for a weekly pattern to repeat, so it just applies every day in between.`}
              </p>
            ) : (
              <OperationField label="Which days does this apply to?">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-sm">
                  <button
                    type="button"
                    onClick={() => setRecurrenceMode('every')}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                      !weekdayMode ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Every day
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecurrenceMode('weekdays')}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                      weekdayMode ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Only certain days
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {weekdayMode
                    ? 'Pick which day(s) of the week this collector covers this area/route — other days in the range above don’t count.'
                    : 'This collector covers it on every day within the dates above.'}
                </p>
                {weekdayMode && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {WEEKDAY_LABELS.map((label, day) => (
                      <button
                        type="button"
                        key={label}
                        onClick={() => toggleWeekday(day)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          form.weekdays.includes(day) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {weekdaysNeverMatch && (
                  <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2.5 text-xs text-rose-700 ring-1 ring-inset ring-rose-200">
                    None of the selected day(s) fall between {form.start_date} and {form.end_date} — this assignment would never
                    actually apply. Pick a day that occurs in this range, or switch to &ldquo;Every day&rdquo;.
                  </p>
                )}
              </OperationField>
            )}

            <OperationField label="Notes">
              <textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={2}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </OperationField>

            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || Boolean(conflict)}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {saving ? 'Saving...' : 'Save assignment'}
              </button>
            </div>
          </form>
        </OperationModal>
      )}

      {replacing && (
        <OperationModal
          title="Temporary Replacement"
          description={`Covering ${replacing.route?.name ?? replacing.area?.name} in place of ${replacing.collector?.name}`}
          onClose={() => setReplacing(null)}
          width="max-w-lg"
          icon={CalendarClock}
        >
          <form onSubmit={handleReplace} className="space-y-4 p-6">
            <OperationField label="Replacement collector" required>
              <SearchSelect
                value={replaceForm.collector_id}
                onChange={(v) => setReplaceForm({ ...replaceForm, collector_id: v })}
                options={activeCollectorOptions.filter((o) => o.value !== String(replacing.collector_id))}
                placeholder="Select a collector"
                searchPlaceholder="Search collectors..."
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                required
              />
            </OperationField>
            <div className="grid grid-cols-2 gap-3">
              <OperationField label="Start date" required>
                <input
                  type="date"
                  value={replaceForm.start_date}
                  min={replacing.start_date}
                  max={replacing.end_date ?? undefined}
                  onChange={(e) => setReplaceForm({ ...replaceForm, start_date: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  required
                />
              </OperationField>
              <OperationField
                label="End date"
                required={Boolean(replacing.end_date)}
                help={!replacing.end_date ? 'Leave blank for an open-ended replacement.' : undefined}
              >
                <input
                  type="date"
                  value={replaceForm.end_date}
                  min={replaceForm.start_date}
                  max={replacing.end_date ?? undefined}
                  onChange={(e) => setReplaceForm({ ...replaceForm, end_date: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  required={Boolean(replacing.end_date)}
                />
              </OperationField>
            </div>
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
              Applies on: <span className="font-semibold text-slate-700">{formatWeekdays(replacing.weekdays)}</span> — inherited from the original assignment.
            </p>
            {replaceWeekdaysNeverMatch && (
              <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-xs text-rose-700 ring-1 ring-inset ring-rose-200">
                None of the inherited day(s) fall between {replaceForm.start_date} and {replaceForm.end_date} — this replacement would never
                actually apply. Pick dates that include one of those days.
              </p>
            )}
            <OperationField label="Reason" required>
              <select
                value={replaceForm.reason}
                onChange={(e) => setReplaceForm({ ...replaceForm, reason: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                required
              >
                <option value="">Select a reason</option>
                <option>Employee absent</option>
                <option>Sick leave</option>
                <option>Emergency</option>
                <option>Workload distribution</option>
                <option>Special collection requirement</option>
                <option>Other</option>
              </select>
            </OperationField>
            {replaceForm.reason === 'Other' && (
              <OperationField label="Explain" required>
                <textarea
                  value={replaceForm.notes}
                  onChange={(e) => setReplaceForm({ ...replaceForm, notes: e.target.value })}
                  rows={2}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </OperationField>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setReplacing(null)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || replaceWeekdaysNeverMatch}
                className="rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {saving ? 'Saving...' : 'Create replacement'}
              </button>
            </div>
          </form>
        </OperationModal>
      )}
    </div>
  );
}
