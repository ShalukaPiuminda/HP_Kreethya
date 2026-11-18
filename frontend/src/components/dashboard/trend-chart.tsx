'use client';

import { useId, useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ReportPoint } from '@/lib/reports';
import { ChartLegend, ChartTooltip } from './chart-tooltip';
import { AXIS_TICK, CURSOR_COLOR, DOT_RING, GRID_COLOR, SERIES_PRIMARY, SERIES_SECONDARY, compactNumber } from './chart-theme';

const dayLabel = new Intl.DateTimeFormat('en-LK', { day: 'numeric', month: 'short' });
const fullDayLabel = new Intl.DateTimeFormat('en-LK', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const parseDay = (value: string) => new Date(`${value}T00:00:00`);

/**
 * Two daily series over the selected range, with empty days filled with 0.
 * Defaults to Sales (filled) and Collections; the HP tab reuses it for Due vs Collected.
 */
export function TrendChart({
  from,
  to,
  sales,
  collections,
  loading,
  title = 'Sales & collections trend',
  subtitle = 'Daily totals for the selected period',
  primaryLabel = 'Sales',
  secondaryLabel = 'Collections',
  emptyMessage = 'No sales or collections in this period.',
}: {
  from: string;
  to: string;
  sales: ReportPoint[];
  collections: ReportPoint[];
  loading?: boolean;
  title?: string;
  subtitle?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  emptyMessage?: string;
}) {
  // useId() contains characters that break url(#...) references, so strip them.
  const gradientId = `trend-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const rows = useMemo(() => {
    const salesByDay = new Map(sales.map((point) => [point.date.slice(0, 10), point.total]));
    const collectionsByDay = new Map(collections.map((point) => [point.date.slice(0, 10), point.total]));
    const days: { date: string; sales: number; collections: number }[] = [];
    const end = parseDay(to);
    // Cap at ~1 year of points so a very wide custom range stays readable.
    for (let day = parseDay(from); day <= end && days.length < 370; day.setDate(day.getDate() + 1)) {
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      days.push({ date: key, sales: salesByDay.get(key) ?? 0, collections: collectionsByDay.get(key) ?? 0 });
    }
    return days;
  }, [collections, from, sales, to]);

  const hasData = rows.some((row) => row.sales > 0 || row.collections > 0);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
        </div>
        <ChartLegend
          items={[
            { label: primaryLabel, color: SERIES_PRIMARY },
            { label: secondaryLabel, color: SERIES_SECONDARY },
          ]}
        />
      </div>
      <div className="relative h-72" role="img" aria-label={`${title}: daily ${primaryLabel} and ${secondaryLabel}`}>
        {loading ? (
          <div className="h-full animate-pulse rounded-xl bg-slate-50" />
        ) : (
          <>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 10, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SERIES_PRIMARY} stopOpacity={0.18} />
                    <stop offset="100%" stopColor={SERIES_PRIMARY} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={GRID_COLOR} vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={AXIS_TICK}
                  tickLine={false}
                  axisLine={{ stroke: GRID_COLOR }}
                  tickFormatter={(value: string) => dayLabel.format(parseDay(value))}
                  minTickGap={24}
                />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={48} tickFormatter={compactNumber} />
                <Tooltip
                  cursor={{ stroke: CURSOR_COLOR, strokeDasharray: '4 4' }}
                  content={<ChartTooltip labelFormatter={(value) => fullDayLabel.format(parseDay(value))} />}
                />
                <Area
                  type="monotone"
                  dataKey="sales"
                  name={primaryLabel}
                  stroke={SERIES_PRIMARY}
                  strokeWidth={2}
                  fill={`url(#${gradientId})`}
                  activeDot={{ r: 5, stroke: DOT_RING, strokeWidth: 2 }}
                />
                <Area
                  type="monotone"
                  dataKey="collections"
                  name={secondaryLabel}
                  stroke={SERIES_SECONDARY}
                  strokeWidth={2}
                  fill="transparent"
                  activeDot={{ r: 5, stroke: DOT_RING, strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
            {!hasData && (
              <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">
                {emptyMessage}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
