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
  const [selected, setSelected] = useState<SummaryRow | null>(null);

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
                rows.map((row) => (
                  <tr
                    key={row.collector_id}
                    onClick={() => setSelected(row)}
                    className="cursor-pointer hover:bg-slate-50/70"
                  >
                    <td className="px-5 py-4 font-semibold text-indigo-600">
                      {row.name}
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <OperationModal
          title={selected.name}
          description={`${from} – ${to}`}
          onClose={() => setSelected(null)}
          width="max-w-2xl"
          icon={ChartNoAxesCombined}
        >
          <div className="space-y-6 p-6">
            <div className="grid gap-3 sm:grid-cols-2">
              <OperationMetric
                label="Visits"
                value={String(selected.visits.total)}
                tone="indigo"
                help={`${selected.visits.with_collection} collected · ${selected.visits.without_collection} visit only`}
              />
              <OperationMetric
                label="Approved collections"
                value={money(selected.collections.approved_amount)}
                tone="emerald"
                help={`${selected.collections.count} submitted`}
              />
            </div>

            <section className="rounded-2xl border border-slate-200 p-5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-slate-700">
                  Target achievement
                </p>
                <p className="text-sm font-semibold text-slate-900">
                  {selected.target_amount > 0
                    ? money(selected.target_amount)
                    : 'No target set'}
                </p>
              </div>
              <div className="mt-4">
                <AchievedBar percent={selected.achieved_percent} size="lg" />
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
                    {selected.visits_detail.length === 0 ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="px-4 py-6 text-center text-slate-400"
                        >
                          No visits in this range.
                        </td>
                      </tr>
                    ) : (
                      selected.visits_detail.map((visit) => (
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
