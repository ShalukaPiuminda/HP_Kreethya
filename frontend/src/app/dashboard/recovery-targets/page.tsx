'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Save, Target } from 'lucide-react';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { money } from '@/lib/hp';
import { MONTH_LABELS, targetYears } from '@/lib/targets';
import type { Collector } from '@/lib/collectors';

interface MonthRow {
  month: number;
  collection: string;
}

const emptyMonths = (): MonthRow[] => Array.from({ length: 12 }, (_, index) => ({ month: index + 1, collection: '' }));

interface CollectorTargetPayload {
  collector_id: number;
  collector_name: string;
  year: number;
  months: { month: number; collection: number }[];
  updated_at: string | null;
}

export default function RecoveryTargetsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('hp-recovery', 'can_read');
  const canUpdate = hasPermission('hp-recovery', 'can_update');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [collectorId, setCollectorId] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());
  const [months, setMonths] = useState<MonthRow[]>(emptyMonths);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getAll<Collector>('/v1/collectors')
      .then((response) => {
        if (!cancelled) setCollectors(response.data || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!canRead || !collectorId) {
      setMonths(emptyMonths());
      setUpdatedAt(null);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<CollectorTargetPayload>(
        `/v1/recovery/admin/collector-targets?collector_id=${collectorId}&year=${year}`
      );
      const data = response.data;
      setMonths(
        emptyMonths().map((row) => {
          const match = data?.months.find((item) => item.month === row.month);
          return { month: row.month, collection: match?.collection ? String(match.collection) : '' };
        })
      );
      setUpdatedAt(data?.updated_at ?? null);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead, collectorId, year]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function handleSave() {
    if (!collectorId) return;
    setSaving(true);
    setNotice(null);
    try {
      const response = await api.put<CollectorTargetPayload>('/v1/recovery/admin/collector-targets', {
        collector_id: Number(collectorId),
        year,
        months: months.map((row) => ({ month: row.month, collection: Number(row.collection || 0) })),
      });
      setUpdatedAt(response.data?.updated_at ?? null);
      setNotice({ type: 'success', message: 'Targets saved.' });
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  const collectorOptions = useMemo(
    () => collectors.map((person) => ({ value: String(person.id), label: person.name })),
    [collectors]
  );

  const yearOptions = targetYears();
  const inputClass =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-800 tabular-nums focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

  if (!canRead) {
    return <OperationNotice type="error">You do not have permission to view collector targets.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Hire Purchase"
        title="Collector Targets"
        description="Set a monthly collection target for one collector. Once set, it replaces the branch-wide target on their mobile dashboard."
        icon={Target}
      />
      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <SearchSelect
          value={collectorId}
          onChange={setCollectorId}
          options={collectorOptions}
          placeholder="Select a collector"
          searchPlaceholder="Search collectors..."
          wrapperClassName="w-64"
        />
        <select
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
        >
          {yearOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        {updatedAt && <span className="text-xs text-slate-500">Last updated {new Date(updatedAt).toLocaleString('en-LK')}</span>}
      </section>

      {!collectorId ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400 shadow-sm">
          Select a collector to view or set their collection target.
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="content-scrollbar overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Month</th>
                  <th className="px-4 py-3 text-right">Collection target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {months.map((row, index) => (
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
                        disabled={loading}
                        onChange={(event) =>
                          setMonths((current) =>
                            current.map((item) => (item.month === row.month ? { ...item, collection: event.target.value } : item))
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
                  <td className="px-4 py-3 font-semibold text-slate-700">Total for {year}</td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900">
                    {money(months.reduce((sum, row) => sum + Number(row.collection || 0), 0))}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {canUpdate && (
            <div className="flex justify-end border-t border-slate-200 p-4">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || loading}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save targets'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
