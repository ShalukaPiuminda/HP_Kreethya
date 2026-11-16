'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Target } from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { financeMoney } from '@/lib/finance';
import {
  TARGET_METRICS,
  type TargetAchievement,
  type TargetMetric,
  targetYears,
} from '@/lib/targets';

// Categorical slots 1 and 2 of the validated reference palette (light surface).
const ACHIEVED_COLOR = '#2a78d6';
const TARGET_COLOR = '#eb6834';
const GRID_COLOR = '#e2e8f0';
const AXIS_TEXT = '#64748b';

const compact = new Intl.NumberFormat('en-LK', { notation: 'compact', maximumFractionDigits: 1 });

export function TargetAchievementCharts({ canEditTargets }: { canEditTargets: boolean }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState<TargetAchievement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<TargetAchievement>(`/v1/reports/targets?year=${year}`)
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
  }, [year]);

  const hasTargets =
    !!data &&
    TARGET_METRICS.some(
      ({ key }) => data.yearly[key].target > 0 || data.months.some((month) => month[key].target > 0)
    );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Target vs achievement</h2>
          <p className="mt-1 text-sm text-slate-500">
            Monthly progress for branch {data?.bc ?? ''} in {year}.
          </p>
        </div>
        <div className="flex items-end gap-2">
          {canEditTargets && (
            <Link
              href="/dashboard/targets"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Target className="h-4 w-4" /> Set targets
            </Link>
          )}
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

      {data && !hasTargets && (
        <p className="mb-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
          No targets have been set for {year} yet.{' '}
          {canEditTargets ? 'Use “Set targets” to add them.' : 'Ask your Super Admin to set them.'}
        </p>
      )}

      {data && (
        <div className="grid gap-4 xl:grid-cols-3">
          {TARGET_METRICS.map(({ key, label }) => (
            <MetricChart key={key} metric={key} label={label} data={data} />
          ))}
        </div>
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
    <article className="rounded-xl border border-slate-200 p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{label}</h3>
          <p className="mt-1 text-lg font-bold tabular-nums text-slate-950">{financeMoney(yearly.achieved)}</p>
          <p className="text-xs text-slate-500">of {financeMoney(yearly.target)} yearly target</p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-700 ring-1 ring-inset ring-slate-200">
          {yearly.percent === null ? 'No target' : `${yearly.percent}%`}
        </span>
      </div>
      <div className="h-56" role="img" aria-label={`${label} target versus achievement by month, ${data.year}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID_COLOR} vertical={false} />
            <XAxis dataKey="label" tick={{ fill: AXIS_TEXT, fontSize: 11 }} tickLine={false} axisLine={{ stroke: GRID_COLOR }} interval={1} />
            <YAxis
              tick={{ fill: AXIS_TEXT, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={44}
              tickFormatter={(value: number) => compact.format(value)}
            />
            <Tooltip
              formatter={(value, name) => [financeMoney(Number(value)), name]}
              contentStyle={{ borderRadius: 12, borderColor: GRID_COLOR, fontSize: 12 }}
              labelStyle={{ color: '#0f172a', fontWeight: 600 }}
              itemStyle={{ color: '#334155' }}
            />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: '#334155' }} />
            <Line
              type="monotone"
              dataKey="target"
              name="Target"
              stroke={TARGET_COLOR}
              strokeWidth={2}
              strokeDasharray="6 4"
              dot={false}
              activeDot={{ r: 4, stroke: '#ffffff', strokeWidth: 2 }}
            />
            <Line
              type="monotone"
              dataKey="achieved"
              name="Achievement"
              stroke={ACHIEVED_COLOR}
              strokeWidth={2}
              dot={{ r: 3, fill: ACHIEVED_COLOR, stroke: '#ffffff', strokeWidth: 2 }}
              activeDot={{ r: 5, stroke: '#ffffff', strokeWidth: 2 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </article>
  );
}
