'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Target } from 'lucide-react';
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
import { money } from '@/lib/hp';
import { MONTH_LABELS, targetYears } from '@/lib/targets';
import type { Collector } from '@/lib/collectors';

interface TargetSet {
  collector_id: number;
  target_year: number;
  total: string;
  updated_at: string | null;
  collector?: { id: number; name: string };
}

interface MonthDetail {
  month: number;
  collection: number;
  achieved: number;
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
}

const emptyMonths = (): MonthRow[] => Array.from({ length: 12 }, (_, index) => ({ month: index + 1, collection: '' }));

function achievedTone(percent: number) {
  return percent >= 100 ? 'bg-emerald-500' : percent >= 50 ? 'bg-amber-500' : 'bg-rose-500';
}

export default function RecoveryTargetsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('hp-recovery', 'can_read');
  const canUpdate = hasPermission('hp-recovery', 'can_update');
  const canDelete = hasPermission('hp-recovery', 'can_delete');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [targetSets, setTargetSets] = useState<TargetSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [formCollectorId, setFormCollectorId] = useState('');
  const [formYear, setFormYear] = useState(new Date().getFullYear());
  const [formMonths, setFormMonths] = useState<MonthRow[]>(emptyMonths);
  const [formLoading, setFormLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [viewing, setViewing] = useState<CollectorTargetPayload | null>(null);
  const [viewLoading, setViewLoading] = useState(false);

  const pagination = usePagination(targetSets);

  const fetchData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [cRes, tRes] = await Promise.all([
        api.getAll<Collector>('/v1/collectors'),
        api.get<TargetSet[]>('/v1/recovery/admin/collector-targets/list'),
      ]);
      setCollectors(cRes.data || []);
      setTargetSets(tRes.data || []);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead]);

  useEffect(() => {
    const timer = window.setTimeout(fetchData, 0);
    return () => window.clearTimeout(timer);
  }, [fetchData]);

  const collectorOptions = useMemo(() => collectors.map((c) => ({ value: String(c.id), label: c.name })), [collectors]);
  const yearOptions = targetYears();

  const openCreate = () => {
    setFormCollectorId('');
    setFormYear(new Date().getFullYear());
    setFormMonths(emptyMonths());
    setShowForm(true);
  };

  const loadFormData = useCallback(async (collectorId: string, year: number) => {
    if (!collectorId) {
      setFormMonths(emptyMonths());
      return;
    }
    setFormLoading(true);
    try {
      const response = await api.get<CollectorTargetPayload>(
        `/v1/recovery/admin/collector-targets?collector_id=${collectorId}&year=${year}`
      );
      const data = response.data;
      setFormMonths(
        emptyMonths().map((row) => {
          const match = data?.months.find((item) => item.month === row.month);
          return { month: row.month, collection: match?.collection ? String(match.collection) : '' };
        })
      );
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setFormLoading(false);
    }
  }, []);

  const openEdit = (set: TargetSet) => {
    setFormCollectorId(String(set.collector_id));
    setFormYear(set.target_year);
    setShowForm(true);
    loadFormData(String(set.collector_id), set.target_year);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCollectorId) return;
    setSaving(true);
    setNotice(null);
    try {
      await api.put('/v1/recovery/admin/collector-targets', {
        collector_id: Number(formCollectorId),
        year: formYear,
        months: formMonths.map((row) => ({ month: row.month, collection: Number(row.collection || 0) })),
      });
      setNotice({ type: 'success', message: 'Targets saved.' });
      setShowForm(false);
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  const openView = async (set: TargetSet) => {
    setViewLoading(true);
    setViewing(null);
    try {
      const response = await api.get<CollectorTargetPayload>(
        `/v1/recovery/admin/collector-targets?collector_id=${set.collector_id}&year=${set.target_year}`
      );
      if (response.data) setViewing(response.data);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setViewLoading(false);
    }
  };

  const handleDelete = async (set: TargetSet) => {
    if (!confirm(`Delete ${set.collector?.name}'s ${set.target_year} target?`)) return;
    try {
      await api.delete(`/v1/recovery/admin/collector-targets?collector_id=${set.collector_id}&year=${set.target_year}`);
      setNotice({ type: 'success', message: 'Target deleted.' });
      fetchData();
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to delete the target.') });
    }
  };

  const formTotal = formMonths.reduce((sum, row) => sum + Number(row.collection || 0), 0);
  const inputClass =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-800 tabular-nums focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

  if (!canRead) {
    return <OperationNotice type="error">You do not have permission to view collector targets.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <OperationHeader
          eyebrow="Hire Purchase"
          title="Collector Targets"
          description="Set a monthly collection target for one collector. Once set, it replaces the branch-wide target on their mobile dashboard."
          icon={Target}
        />
        {canUpdate && (
          <button
            onClick={openCreate}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            + New Target
          </button>
        )}
      </div>

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Collector</th>
                <th className="px-4 py-3">Year</th>
                <th className="px-4 py-3 text-right">Total target</th>
                <th className="px-4 py-3">Last updated</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={5} label="Loading targets..." />
              ) : pagination.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-14 text-center text-slate-400">
                    No targets set yet.
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((set) => (
                  <tr
                    key={`${set.collector_id}-${set.target_year}`}
                    onClick={() => openView(set)}
                    className="cursor-pointer hover:bg-slate-50/70"
                  >
                    <td className="px-4 py-3 font-semibold text-indigo-600">{set.collector?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{set.target_year}</td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">{money(Number(set.total))}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {set.updated_at ? new Date(set.updated_at).toLocaleString('en-LK') : '—'}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-medium" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-3">
                        {canUpdate && (
                          <button onClick={() => openEdit(set)} className="text-indigo-600 hover:text-indigo-800">
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          <button onClick={() => handleDelete(set)} className="text-rose-600 hover:text-rose-800">
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!loading && targetSets.length > 0 && (
          <TablePagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageCount={pagination.pageCount}
            total={pagination.total}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="targets"
          />
        )}
      </section>

      {showForm && (
        <OperationModal title="Collector Target" onClose={() => setShowForm(false)} width="max-w-2xl" icon={Target}>
          <form onSubmit={handleSave} className="space-y-4 p-6">
            <div className="grid grid-cols-2 gap-3">
              <OperationField label="Collector" required>
                <SearchSelect
                  value={formCollectorId}
                  onChange={(value) => {
                    setFormCollectorId(value);
                    loadFormData(value, formYear);
                  }}
                  options={collectorOptions}
                  placeholder="Select a collector"
                  searchPlaceholder="Search collectors..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  required
                />
              </OperationField>
              <OperationField label="Year" required>
                <select
                  value={formYear}
                  onChange={(e) => {
                    const nextYear = Number(e.target.value);
                    setFormYear(nextYear);
                    loadFormData(formCollectorId, nextYear);
                  }}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                >
                  {yearOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </OperationField>
            </div>

            {!formCollectorId ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-400">
                Select a collector to set their 12-month target.
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Month</th>
                      <th className="px-4 py-2 text-right">Collection target</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {formMonths.map((row, index) => (
                      <tr key={row.month}>
                        <td className="px-4 py-2 font-medium text-slate-700">{MONTH_LABELS[index]}</td>
                        <td className="px-4 py-2">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            inputMode="decimal"
                            aria-label={`${MONTH_LABELS[index]} collection target`}
                            value={row.collection}
                            disabled={formLoading}
                            onChange={(e) =>
                              setFormMonths((current) =>
                                current.map((item) => (item.month === row.month ? { ...item, collection: e.target.value } : item))
                              )
                            }
                            className={inputClass}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                    <tr>
                      <td className="px-4 py-3 font-semibold text-slate-700">Total for {formYear}</td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900">{money(formTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || formLoading || !formCollectorId}
                className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {saving ? 'Saving...' : 'Save targets'}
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
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Month</th>
                      <th className="px-4 py-2 text-right">Target</th>
                      <th className="px-4 py-2 text-right">Achieved</th>
                      <th className="px-4 py-2">Progress</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {viewing.months.map((row, index) => {
                      const percent = row.collection > 0 ? Math.round((row.achieved / row.collection) * 1000) / 10 : null;
                      const clamped = percent !== null ? Math.min(100, Math.max(0, percent)) : 0;
                      return (
                        <tr key={row.month}>
                          <td className="px-4 py-2.5 font-medium text-slate-700">{MONTH_LABELS[index]}</td>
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
