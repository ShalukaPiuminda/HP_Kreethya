'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Target } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useBranchScope } from '@/lib/branch-scope';
import { financeMoney } from '@/lib/finance';
import {
  MONTH_LABELS,
  TARGET_METRICS,
  type TargetAchievement,
  type TargetMetric,
  targetYears,
} from '@/lib/targets';
import { TargetPerformanceRows, type TargetPeriod } from '@/components/dashboard/target-performance';
import { ChartLegend, ChartTooltip } from '@/components/dashboard/chart-tooltip';
import {
  AXIS_TICK,
  CURSOR_COLOR,
  DOT_RING,
  GRID_COLOR,
  SERIES_PRIMARY as ACHIEVED_COLOR,
  SERIES_SECONDARY as TARGET_COLOR,
  compactNumber,
} from '@/components/dashboard/chart-theme';

export function TargetAchievementCharts({ canEditTargets }: { canEditTargets: boolean }) {
  const { withBranches } = useBranchScope();
  const [year, setYear] = useState(new Date().getFullYear());
  // Performance rows default to the current month; the charts always show the whole year.
  const [period, setPeriod] = useState<TargetPeriod>(new Date().getMonth());
  const [data, setData] = useState<TargetAchievement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<TargetAchievement>(withBranches(`/v1/reports/targets?year=${year}`))
      .then((response) => {
        if (cancelled) return;
        setData(response.data ?? null);
        setError(null);
      })
      .catch((reason) => {
        if (!cancelled) setError(getApiErrorMessage(reason, 'Could not load targets.'));
      });
    return () => {
      cancelled = true;
    };
  }, [year, withBranches]);

  const hasTargets =
    !!data &&
    TARGET_METRICS.some(
      ({ key }) => data.yearly[key].target > 0 || data.months.some((month) => month[key].target > 0)
    );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Target vs achievement</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Branch {data?.bc ?? ''} · {period === 'year' ? `Full year ${year}` : `${MONTH_LABELS[period]} ${year}`}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {canEditTargets && (
            <Link
              href="/dashboard/targets"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Target className="h-4 w-4" /> Set targets
            </Link>
          )}
          <label className="text-xs font-semibold text-slate-500">
            Period
            <select
              value={String(period)}
              onChange={(event) => setPeriod(event.target.value === 'year' ? 'year' : Number(event.target.value))}
              className="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              <option value="year">Full year</option>
              {MONTH_LABELS.map((label, index) => <option key={label} value={index}>{label}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-500">
            Year
            <select
              value={year}
              onChange={(event) => setYear(Number(event.target.value))}
              className="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              {targetYears().map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        </div>
      </div>

      {error && <p className="text-sm text-rose-700">{error}</p>}

      {!data && !error && <div className="h-48 animate-pulse rounded-xl bg-slate-50" />}

      {data && !hasTargets && (
        <p className="mb-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
          No targets have been set for {year} yet.{' '}
          {canEditTargets ? 'Use “Set targets” to add them.' : 'Ask your Super Admin to set them.'}
        </p>
      )}

      {data && (
        <>
          <TargetPerformanceRows data={data} period={period} />

          <div className="mb-4 mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
            <h3 className="text-sm font-semibold text-slate-900">Monthly trend · {year}</h3>
            <ChartLegend
              items={[
                { label: 'Achievement', color: ACHIEVED_COLOR },
                { label: 'Target', color: TARGET_COLOR, dashed: true },
              ]}
            />
          </div>
          <div className="grid gap-4 xl:grid-cols-3">
            {TARGET_METRICS.map(({ key, label }) => (
              <MetricChart key={key} metric={key} label={label} data={data} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function MetricChart({ metric, label, data }: { metric: TargetMetric; label: string; data: TargetAchievement }) {
  const yearly = data.yearly[metric];
  const rows = data.months.map((month) => ({
    label: month.label,
    target: month[metric].target,
    achieved: month[metric].achieved,
  }));

  return (
    <article className="rounded-xl border border-slate-100 bg-slate-50/50 p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{label}</h3>
          <p className="mt-1 text-lg font-bold tabular-nums text-slate-950">{financeMoney(yearly.achieved)}</p>
          <p className="text-xs text-slate-500">of {financeMoney(yearly.target)} yearly target</p>
        </div>
        <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-indigo-700 ring-1 ring-inset ring-indigo-100">
          {yearly.percent === null ? 'No target' : `${yearly.percent}%`}
        </span>
      </div>
      <div className="h-56" role="img" aria-label={`${label} target versus achievement by month, ${data.year}`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={`target-fill-${metric}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ACHIEVED_COLOR} stopOpacity={0.16} />
                <stop offset="100%" stopColor={ACHIEVED_COLOR} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID_COLOR} vertical={false} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: GRID_COLOR }} interval={1} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} tickFormatter={compactNumber} />
            <Tooltip
              cursor={{ stroke: CURSOR_COLOR, strokeDasharray: '4 4' }}
              content={<ChartTooltip labelFormatter={(month) => `${month} ${data.year}`} />}
            />
            <Area
              type="monotone"
              dataKey="achieved"
              fill={`url(#target-fill-${metric})`}
              stroke="none"
              legendType="none"
              tooltipType="none"
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="target"
              name="Target"
              stroke={TARGET_COLOR}
              strokeWidth={2}
              strokeDasharray="6 4"
              dot={false}
              activeDot={{ r: 4, stroke: DOT_RING, strokeWidth: 2 }}
            />
            <Line
              type="monotone"
              dataKey="achieved"
              name="Achievement"
              stroke={ACHIEVED_COLOR}
              strokeWidth={2}
              dot={{ r: 3, fill: ACHIEVED_COLOR, stroke: DOT_RING, strokeWidth: 2 }}
              activeDot={{ r: 5, stroke: DOT_RING, strokeWidth: 2 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </article>
  );
}
