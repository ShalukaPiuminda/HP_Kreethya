'use client';

import { BadgeDollarSign, ScrollText, ShoppingCart, Zap, type LucideIcon } from 'lucide-react';
import { financeMoney } from '@/lib/finance';
import type { TargetAchievement, TargetMetric } from '@/lib/targets';

const TICKS = 40;
const ROWS: { key: TargetMetric; label: string; icon: LucideIcon }[] = [
  { key: 'sales', label: 'Sales', icon: ShoppingCart },
  { key: 'hp', label: 'HP sales', icon: ScrollText },
  { key: 'collection', label: 'Collection', icon: BadgeDollarSign },
];

/** 'year' for the yearly figures, or a month index 0-11. */
export type TargetPeriod = 'year' | number;

/** Performance rows (one per metric) with a segmented tick bar. */
export function TargetPerformanceRows({ data, period }: { data: TargetAchievement; period: TargetPeriod }) {
  const month = period === 'year' ? null : data.months[period];

  return (
    <div>
      <div className="hidden grid-cols-[minmax(0,1.2fr)_4.5rem_minmax(0,2.5fr)_minmax(0,1.2fr)] gap-4 px-3 pb-2 text-xs font-medium text-slate-400 md:grid">
        <span>Metric</span>
        <span>Achieved</span>
        <span>Progress</span>
        <span className="text-right">Earned / Target</span>
      </div>

      <ul className="space-y-2">
        {ROWS.map(({ key, label, icon: Icon }) => {
          const point = month ? month[key] : data.yearly[key];
          const target = point.target;
          const achieved = point.achieved;
          const percent = target > 0 ? Math.round((achieved / target) * 1000) / 10 : null;
          const filled = percent === null ? 0 : Math.round((Math.min(percent, 100) / 100) * TICKS);

          return (
            <li
              key={key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-xl bg-slate-50 px-3 py-3 md:grid-cols-[minmax(0,1.2fr)_4.5rem_minmax(0,2.5fr)_minmax(0,1.2fr)]"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-slate-800">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-indigo-600 shadow-sm ring-1 ring-slate-200">
                  <Icon className="h-4 w-4" />
                </span>
                {label}
              </span>
              <span className="flex items-center gap-1 text-sm font-semibold tabular-nums text-indigo-700">
                <Zap className="h-3.5 w-3.5" aria-hidden />
                {percent === null ? '—' : `${percent}%`}
              </span>
              <span
                className="col-span-2 flex h-6 items-center gap-[3px] md:col-span-1"
                role="meter"
                aria-label={`${label} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent === null ? 0 : Math.min(percent, 100)}
              >
                {Array.from({ length: TICKS }, (_, index) => (
                  <span
                    key={index}
                    className={`h-full flex-1 rounded-full ${index < filled ? 'bg-emerald-500' : 'bg-slate-200'}`}
                  />
                ))}
              </span>
              <span className="col-span-2 text-right text-sm md:col-span-1">
                <span className="block font-bold tabular-nums text-slate-900">{financeMoney(achieved)}</span>
                <span className="block text-xs tabular-nums text-slate-500">
                  {target > 0 ? `of ${financeMoney(target)}` : 'No target set'}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
