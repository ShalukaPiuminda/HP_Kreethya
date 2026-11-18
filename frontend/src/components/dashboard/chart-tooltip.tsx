'use client';

import { financeMoney } from '@/lib/finance';

type TooltipEntry = {
  dataKey?: string | number;
  name?: string | number;
  value?: number | string;
  color?: string;
  stroke?: string;
};

/** Dark rounded tooltip shared by the dashboard charts. */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
}: {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: string | number;
  labelFormatter?: (label: string) => string;
}) {
  if (!active || !payload?.length) return null;
  const seen = new Set<string>();
  const rows = payload.filter((entry) => {
    const key = String(entry.dataKey ?? entry.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return (
    <div className="min-w-44 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-xl ring-1 ring-slate-800">
      <ul className="space-y-1.5">
        {rows.map((entry) => (
          <li key={String(entry.dataKey ?? entry.name)} className="flex items-center gap-2.5 text-sm">
            <span className="h-4 w-1 rounded-full" style={{ backgroundColor: entry.stroke || entry.color }} />
            <span className="font-semibold tabular-nums">{financeMoney(Number(entry.value ?? 0))}</span>
            <span className="ml-auto pl-3 text-xs text-slate-400">{entry.name}</span>
          </li>
        ))}
      </ul>
      {label !== undefined && (
        <p className="mt-2 border-t border-white/10 pt-2 text-xs text-slate-300">
          {labelFormatter ? labelFormatter(String(label)) : label}
        </p>
      )}
    </div>
  );
}

/** Legend as short coloured bars, matching the tooltip. */
export function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            className="h-3.5 w-1 rounded-full"
            style={
              item.dashed
                ? { backgroundImage: `linear-gradient(${item.color} 50%, transparent 50%)`, backgroundSize: '100% 5px' }
                : { backgroundColor: item.color }
            }
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
