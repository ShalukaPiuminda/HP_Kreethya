'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import {
  LoadingTableRow,
  OperationHeader,
  OperationMetric,
  OperationModal,
  OperationNotice,
} from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { money, today } from '@/lib/hp';
import { MONTH_LABELS, targetYears } from '@/lib/targets';
import type { Collector } from '@/lib/collectors';

interface VisitDetail {
  visit_id: number;
  customer_name: string | null;
  agreement_no: string | null;
  visit_status: 'arrived' | 'location_mismatch' | 'location_unavailable';
  visited_at: string | null;
  collected: boolean;
  collected_amount: number | null;
}

interface SummaryRow {
  collector_id: number;
  name: string;
  visits: {
    total: number;
    arrived: number;
    location_mismatch: number;
    location_unavailable: number;
    with_collection: number;
    without_collection: number;
  };
  visits_detail: VisitDetail[];
  collections: { count: number; approved_amount: number };
  target_amount: number;
  achieved_percent: number | null;
}

interface SummaryResponse {
  from: string;
  to: string;
  rows: SummaryRow[];
}

function monthStart() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

function achievedTone(percent: number) {
  return percent >= 100
    ? 'bg-emerald-500'
    : percent >= 50
      ? 'bg-amber-500'
      : 'bg-rose-500';
}

function VisitTag({ collected }: { collected: boolean }) {
  return collected ? (
    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
      Visited &amp; collected
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
      Visited only
    </span>
  );
}

function AchievedBar({
  percent,
  size = 'sm',
}: {
  percent: number | null;
  size?: 'sm' | 'lg';
}) {
  if (percent === null) {
    return (
      <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500">
        No target
      </span>
    );
  }
  const clamped = Math.min(100, Math.max(0, percent));
  const trackHeight = size === 'lg' ? 'h-3' : 'h-2';
  const textSize = size === 'lg' ? 'text-sm' : 'text-xs';
  return (
    <div className={size === 'lg' ? 'w-full' : 'w-32'}>
      <div
        className={`${trackHeight} w-full overflow-hidden rounded-full bg-slate-100`}
      >
        <div
          className={`${trackHeight} rounded-full ${achievedTone(percent)}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <p className={`mt-1 ${textSize} font-semibold text-slate-600`}>
        {percent}%
      </p>
    </div>
  );
}

export default function RecoverySummaryPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('hp-recovery', 'can_read');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [collectorId, setCollectorId] = useState('');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [modalCollector, setModalCollector] = useState<{ id: number; name: string } | null>(null);
  const [modalMode, setModalMode] = useState<'month' | 'day'>('month');
  const [modalYear, setModalYear] = useState(new Date().getFullYear());
  const [modalMonth, setModalMonth] = useState(new Date().getMonth() + 1);
  const [modalDay, setModalDay] = useState(today());
  const [modalData, setModalData] = useState<SummaryRow | null>(null);
  const [modalLoading, setModalLoading] = useState(false);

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
    if (!canRead) return;
    setLoading(true);
    try {
      const query = new URLSearchParams({ from, to });
      if (collectorId) query.set('collector_id', collectorId);
      const response = await api.get<SummaryResponse>(
        `/v1/recovery/admin/summary?${query}`,
      );
      setRows(response.data?.rows ?? []);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [canRead, collectorId, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const collectorOptions = useMemo(
    () =>
      collectors.map((person) => ({
        value: String(person.id),
        label: person.name,
      })),
    [collectors],
  );

  const loadModalRange = useCallback(async (collectorId: number, rangeFrom: string, rangeTo: string) => {
    setModalLoading(true);
    try {
      const query = new URLSearchParams({ from: rangeFrom, to: rangeTo, collector_id: String(collectorId) });
      const response = await api.get<SummaryResponse>(`/v1/recovery/admin/summary?${query}`);
      setModalData(response.data?.rows?.[0] ?? null);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error) });
    } finally {
      setModalLoading(false);
    }
  }, []);

  const loadModalMonth = useCallback(
    (collectorId: number, year: number, month: number) => {
      const monthFrom = `${year}-${String(month).padStart(2, '0')}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const monthTo = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      return loadModalRange(collectorId, monthFrom, monthTo);
    },
    [loadModalRange],
  );

  const openDetail = (row: SummaryRow) => {
    setModalCollector({ id: row.collector_id, name: row.name });
    setModalMode('month');
    const [year, month] = from.split('-').map(Number);
    setModalYear(year);
    setModalMonth(month);
    loadModalMonth(row.collector_id, year, month);
  };

  function switchModalMode(collectorId: number, mode: 'month' | 'day') {
    setModalMode(mode);
    if (mode === 'month') {
      loadModalMonth(collectorId, modalYear, modalMonth);
    } else {
      loadModalRange(collectorId, modalDay, modalDay);
    }
  }

  function selectModalDay(collectorId: number, dateStr: string) {
    setModalDay(dateStr);
    loadModalRange(collectorId, dateStr, dateStr);
  }

  function formatModalDay(dateStr: string) {
    return new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-LK', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function yesterday() {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, row) => ({
          visits: acc.visits + row.visits.total,
          approved: acc.approved + row.collections.approved_amount,
          target: acc.target + row.target_amount,
        }),
        { visits: 0, approved: 0, target: 0 },
      ),
    [rows],
  );
  const overallPercent =
    totals.target > 0
      ? Math.round((totals.approved / totals.target) * 1000) / 10
      : null;

  if (!canRead) {
    return (
      <OperationNotice type="error">
        You do not have permission to view the collector summary.
      </OperationNotice>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Hire Purchase"
        title="Collector Summary"
        description="Visits, collections, and target achievement for each collector over a date range."
        icon={ChartNoAxesCombined}
      />
      {notice && (
        <OperationNotice type={notice.type}>{notice.message}</OperationNotice>
      )}

      <section className="grid gap-4 sm:grid-cols-3">
        <OperationMetric
          label="Total visits"
          value={String(totals.visits)}
          tone="indigo"
        />
        <OperationMetric
          label="Approved collections"
          value={money(totals.approved)}
          tone="emerald"
        />
        <OperationMetric
          label="Overall achieved"
          value={overallPercent !== null ? `${overallPercent}%` : '—'}
          help={
            totals.target > 0
              ? `Target ${money(totals.target)}`
              : 'No target set'
          }
          tone={
            overallPercent !== null && overallPercent >= 100
              ? 'emerald'
              : 'amber'
          }
        />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <SearchSelect
            value={collectorId}
            onChange={setCollectorId}
            options={collectorOptions}
            placeholder="All collectors"
            emptyOption="All collectors"
            searchPlaceholder="Search collectors..."
            wrapperClassName="w-64"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            From
            <input
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            To
            <input
              type="date"
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
            />
          </label>
        </div>
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-5 py-3">Collector</th>
                <th className="px-5 py-3">Visits</th>
                <th className="px-5 py-3">Collections</th>
                <th className="px-5 py-3">Target</th>
                <th className="px-5 py-3">Achieved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={5} label="Loading summary..." />
              ) : rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-14 text-center text-slate-400"
                  >
                    No activity found for this range.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const hasLeft = collectors.find((c) => c.id === row.collector_id)?.is_active === false;
                  return (
                  <tr
                    key={row.collector_id}
                    onClick={() => openDetail(row)}
                    className={`cursor-pointer hover:bg-slate-50/70 ${hasLeft ? 'opacity-60' : ''}`}
                  >
                    <td className="px-5 py-4 font-semibold text-indigo-600">
                      {row.name}
                      {hasLeft && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 align-middle text-[11px] font-semibold text-slate-500 ring-1 ring-inset ring-slate-200">
                          Left
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-semibold">
                        {row.visits.total} total
                      </div>
                      <div className="text-xs text-slate-500">
                        {row.visits.with_collection} collected ·{' '}
                        {row.visits.without_collection} visit only
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-semibold">
                        {money(row.collections.approved_amount)}
                      </div>
                      <div className="text-xs text-slate-500">
                        {row.collections.count} submitted
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      {row.target_amount > 0 ? money(row.target_amount) : '—'}
                    </td>
                    <td className="px-5 py-4">
                      <AchievedBar percent={row.achieved_percent} />
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {modalCollector && (
        <OperationModal
          title={modalCollector.name}
          description={modalMode === 'month' ? `${MONTH_LABELS[modalMonth - 1]} ${modalYear}` : formatModalDay(modalDay)}
          onClose={() => setModalCollector(null)}
          width="max-w-2xl"
          icon={ChartNoAxesCombined}
        >
          <div className="space-y-3 p-6 pb-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-sm">
              <button
                type="button"
                onClick={() => switchModalMode(modalCollector.id, 'month')}
                className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                  modalMode === 'month' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Month
              </button>
              <button
                type="button"
                onClick={() => switchModalMode(modalCollector.id, 'day')}
                className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                  modalMode === 'day' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Day
              </button>
            </div>

            {modalMode === 'month' ? (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <select
                  value={modalMonth}
                  onChange={(event) => {
                    const nextMonth = Number(event.target.value);
                    setModalMonth(nextMonth);
                    loadModalMonth(modalCollector.id, modalYear, nextMonth);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {MONTH_LABELS.map((label, index) => (
                    <option key={label} value={index + 1}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  value={modalYear}
                  onChange={(event) => {
                    const nextYear = Number(event.target.value);
                    setModalYear(nextYear);
                    loadModalMonth(modalCollector.id, nextYear, modalMonth);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {targetYears().map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
                {modalLoading && <span className="text-xs text-slate-400">Loading...</span>}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <button
                  type="button"
                  onClick={() => selectModalDay(modalCollector.id, today())}
                  className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                    modalDay === today() ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => selectModalDay(modalCollector.id, yesterday())}
                  className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                    modalDay === yesterday() ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Yesterday
                </button>
                <input
                  type="date"
                  value={modalDay}
                  max={today()}
                  onChange={(event) => selectModalDay(modalCollector.id, event.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                />
                {modalLoading && <span className="text-xs text-slate-400">Loading...</span>}
              </div>
            )}
          </div>

          <div className="space-y-6 px-6 pb-6">

            <div className="grid gap-3 sm:grid-cols-2">
              <OperationMetric
                label="Visits"
                value={String(modalData?.visits.total ?? 0)}
                tone="indigo"
                help={
                  modalData
                    ? `${modalData.visits.with_collection} collected · ${modalData.visits.without_collection} visit only`
                    : undefined
                }
              />
              <OperationMetric
                label="Approved collections"
                value={money(modalData?.collections.approved_amount ?? 0)}
                tone="emerald"
                help={modalData ? `${modalData.collections.count} submitted` : undefined}
              />
            </div>

            <section className="rounded-2xl border border-slate-200 p-5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-slate-700">
                  Target achievement
                </p>
                <p className="text-sm font-semibold text-slate-900">
                  {modalData && modalData.target_amount > 0
                    ? money(modalData.target_amount)
                    : 'No target set'}
                </p>
              </div>
              <div className="mt-4">
                <AchievedBar percent={modalData?.achieved_percent ?? null} size="lg" />
              </div>
            </section>

            <section>
              <p className="mb-2 text-sm font-semibold text-slate-700">
                HP agreements visited
              </p>
              <div className="max-h-72 overflow-y-auto rounded-2xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Customer</th>
                      <th className="px-4 py-2">Agreement</th>
                      <th className="px-4 py-2">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!modalData || modalData.visits_detail.length === 0 ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="px-4 py-6 text-center text-slate-400"
                        >
                          {modalLoading ? 'Loading...' : `No visits ${modalMode === 'month' ? 'in this month' : 'on this day'}.`}
                        </td>
                      </tr>
                    ) : (
                      modalData.visits_detail.map((visit) => (
                        <tr key={visit.visit_id}>
                          <td className="px-4 py-2.5 font-medium text-slate-800">
                            {visit.customer_name ?? '—'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">
                            {visit.agreement_no ?? '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <VisitTag collected={visit.collected} />
                              {visit.collected &&
                                visit.collected_amount != null && (
                                  <span className="text-xs text-slate-500">
                                    {money(visit.collected_amount)}
                                  </span>
                                )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </OperationModal>
      )}
    </div>
  );
}
