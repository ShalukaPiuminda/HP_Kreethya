'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  BadgeDollarSign,
  Boxes,
  CalendarRange,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Package,
  ReceiptText,
  ScrollText,
  ShoppingCart,
  Target,
  Truck,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { dateInputValue } from '@/lib/purchases';
import { type OverviewReport, monthStart, reportToday } from '@/lib/reports';
import { financeMoney } from '@/lib/finance';
import { KpiStrip, type KpiCellProps } from '@/components/dashboard/kpi-strip';
import { GreetingHero } from '@/components/dashboard/greeting-hero';
import { HPDashboardPanel } from '@/components/dashboard/hp/hp-dashboard';
import { OutstandingStructure } from '@/components/dashboard/outstanding-structure';
import { AlertsCard } from '@/components/dashboard/alerts-card';
import { CashFlowCard } from '@/components/dashboard/cash-flow-card';

// Charts pull in recharts (~430 KB); load them on demand instead of on first paint.
const chartSkeleton = () => <div className="h-64 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />;
const TrendChart = dynamic(
  () => import('@/components/dashboard/trend-chart').then((m) => m.TrendChart),
  { ssr: false, loading: chartSkeleton }
);
const TargetAchievementCharts = dynamic(
  () => import('@/components/target-achievement-charts').then((m) => m.TargetAchievementCharts),
  { ssr: false, loading: chartSkeleton }
);

type Preset = 'this-month' | 'last-month' | 'this-year' | 'custom';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-year', label: 'This year' },
  { value: 'custom', label: 'Custom range' },
];

type TabId = 'overview' | 'hp' | 'finance' | 'targets' | 'stock';

/** Dashboard sections; a tab only shows when the user can read its data. */
const TABS: { id: TabId; label: string; icon: LucideIcon; needs: 'reports' | 'items' | 'hire-purchase' }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, needs: 'reports' },
  { id: 'hp', label: 'HP', icon: ScrollText, needs: 'hire-purchase' },
  { id: 'finance', label: 'Finance', icon: Wallet, needs: 'reports' },
  { id: 'targets', label: 'Targets', icon: Target, needs: 'reports' },
  { id: 'stock', label: 'Stock & alerts', icon: Boxes, needs: 'items' },
];

function presetRange(preset: Exclude<Preset, 'custom'>): [string, string] {
  const now = new Date();
  if (preset === 'last-month') {
    return [
      dateInputValue(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      dateInputValue(new Date(now.getFullYear(), now.getMonth(), 0)),
    ];
  }
  if (preset === 'this-year') {
    return [dateInputValue(new Date(now.getFullYear(), 0, 1)), reportToday()];
  }
  return [monthStart(), reportToday()];
}

const shortDate = new Intl.DateTimeFormat('en-LK', { day: 'numeric', month: 'short', year: 'numeric' });
const formatDay = (value: string) => shortDate.format(new Date(`${value}T00:00:00`));

export default function DashboardPage() {
  const { user, hasPermission, isSuperAdmin } = useAuth();
  const [preset, setPreset] = useState<Preset>('this-month');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(reportToday());
  const [overview, setOverview] = useState<OverviewReport | null>(null);
  const [stockValue, setStockValue] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabId>('overview');

  const canReports = hasPermission('reports', 'can_read');
  const canItems = hasPermission('items', 'can_read');
  const canHp = hasPermission('hire-purchase', 'can_read');

  // Stock value does not depend on the selected period: fetch the aggregate once.
  useEffect(() => {
    if (!user || !canItems) return;
    let cancelled = false;

    void (async () => {
      const { api } = await import('@/lib/api');
      try {
        const response = await api.get<{ stock_value: number }>('/v1/stock/summary');
        if (!cancelled) setStockValue(response.data?.stock_value ?? null);
      } catch {
        if (!cancelled) setStockValue(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canItems, user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function fetchStats() {
      const { api } = await import('@/lib/api');
      const [reportResult] = await Promise.allSettled([
        canReports ? api.get<OverviewReport>(`/v1/reports/overview?from=${from}&to=${to}`) : null,
      ]);
      if (cancelled) return;

      setOverview(reportResult.status === 'fulfilled' && reportResult.value?.data ? reportResult.value.data : null);
      setLoading(false);
    }

    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetchStats();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canReports, from, to, user]);

  function choosePreset(value: Preset) {
    setPreset(value);
    if (value === 'custom') return;
    const [nextFrom, nextTo] = presetRange(value);
    setFrom(nextFrom);
    setTo(nextTo);
  }

  const periodLabel = `${formatDay(from)} – ${formatDay(to)}`;
  const PERIOD = 'Selected period';
  const TODAY = 'As of today';

  const salesCells = useMemo<KpiCellProps[]>(() => {
    if (!canReports) return [];
    return [
      {
        label: 'Sales',
        amount: overview?.sales ?? 0,
        caption: PERIOD,
        icon: ShoppingCart,
        href: `/dashboard/reports/sales?from=${from}&to=${to}`,
      },
      {
        label: 'HP sales',
        amount: overview?.hp_sales ?? 0,
        caption: PERIOD,
        icon: ScrollText,
        href: `/dashboard/reports/hire-purchase?from=${from}&to=${to}`,
      },
      {
        label: 'Customer receivable',
        amount: overview?.customer_receivables ?? 0,
        caption: TODAY,
        icon: UsersRound,
        href: hasPermission('sales', 'can_read') ? '/dashboard/customer-payments' : undefined,
      },
      {
        label: 'Total outstanding',
        amount: overview?.total_outstanding ?? 0,
        caption: TODAY,
        sub: overview
          ? `HP ${financeMoney(overview.active_hp_outstanding)} · Credit ${financeMoney(overview.customer_receivables)}`
          : undefined,
        icon: Landmark,
        href: hasPermission('hire-purchase', 'can_read') ? '/dashboard/hire-purchase' : undefined,
      },
    ];
  }, [canReports, from, hasPermission, overview, to]);

  const costCells = useMemo<KpiCellProps[]>(() => {
    const cells: KpiCellProps[] = [];
    if (canReports) {
      cells.push(
        {
          label: 'Purchases',
          amount: overview?.purchases ?? 0,
          caption: PERIOD,
          icon: Truck,
          href: `/dashboard/reports/grn?from=${from}&to=${to}`,
        },
        {
          label: 'Supplier payable',
          amount: overview?.supplier_payables ?? 0,
          caption: TODAY,
          icon: HandCoins,
          href: hasPermission('purchases', 'can_read') ? '/dashboard/supplier-payments' : undefined,
        },
        {
          label: 'Expenses',
          amount: overview?.expenses ?? 0,
          caption: PERIOD,
          icon: ReceiptText,
          href: hasPermission('accounts', 'can_read') ? '/dashboard/expenses' : undefined,
        }
      );
    }
    if (canItems) {
      cells.push({
        label: 'Stock value',
        amount: stockValue ?? 0,
        caption: TODAY,
        icon: Package,
        href: '/dashboard/stock',
      });
    }
    return cells;
  }, [canItems, canReports, from, hasPermission, overview, stockValue, to]);

  const stockCells = useMemo<KpiCellProps[]>(
    () => costCells.filter((cell) => cell.label === 'Stock value'),
    [costCells]
  );

  const tabs = TABS.filter((option) =>
    option.needs === 'items' ? canItems : option.needs === 'hire-purchase' ? canHp : canReports
  );
  const activeTab: TabId = tabs.some((option) => option.id === tab) ? tab : tabs[0]?.id ?? 'overview';
  const showsPeriod =
    (canReports && (activeTab === 'overview' || activeTab === 'finance')) || (canHp && activeTab === 'hp');

  return (
    <div className="space-y-6">
      <GreetingHero
        name={user?.username}
        badges={[user?.role?.name, user?.BC ? `Branch ${user.BC}` : undefined].filter((badge): badge is string => !!badge)}
        actions={
          showsPeriod ? (
            <div className="flex flex-wrap items-end gap-2 rounded-2xl bg-white/80 p-2 shadow-sm ring-1 ring-white/70 backdrop-blur">
              <label className="relative">
                <span className="sr-only">Period</span>
                <CalendarRange className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <select
                  value={preset}
                  onChange={(event) => choosePreset(event.target.value as Preset)}
                  className="rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-8 text-sm font-semibold text-slate-700"
                >
                  {PRESETS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              {preset === 'custom' && (
                <>
                  <label className="text-xs font-semibold text-slate-600">
                    From
                    <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700" />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    To
                    <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700" />
                  </label>
                </>
              )}
            </div>
          ) : undefined
        }
      />

      {tabs.length > 0 && (
        <nav className="relative -mt-10 border-b border-slate-200 lg:-mt-12" aria-label="Dashboard sections">
          <div className="-mb-px flex gap-1 overflow-x-auto" role="tablist">
            {tabs.map(({ id, label, icon: Icon }) => {
              const selected = id === activeTab;
              return (
                <button
                  key={id}
                  id={`dashboard-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`dashboard-panel-${id}`}
                  onClick={() => setTab(id)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                    selected
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {showsPeriod && (
        <p className="-mt-2 text-xs text-slate-500">
          Period figures: <span className="font-semibold text-slate-700">{periodLabel}</span>
        </p>
      )}

      {activeTab === 'overview' && (
        <div id="dashboard-panel-overview" role="tabpanel" aria-labelledby="dashboard-tab-overview" className="space-y-6">
          <KpiStrip title="Sales & receivables" cells={salesCells} loading={loading} />
          {canReports && (
            <TrendChart
              from={from}
              to={to}
              sales={overview?.daily_sales ?? []}
              collections={overview?.daily_collections ?? []}
              loading={loading}
            />
          )}
          <KpiStrip title="Purchases & costs" cells={costCells} loading={loading} />
        </div>
      )}

      {activeTab === 'hp' && (
        <div id="dashboard-panel-hp" role="tabpanel" aria-labelledby="dashboard-tab-hp">
          <HPDashboardPanel from={from} to={to} />
        </div>
      )}

      {activeTab === 'finance' && (
        <div id="dashboard-panel-finance" role="tabpanel" aria-labelledby="dashboard-tab-finance" className="grid gap-6 xl:grid-cols-3">
          <div className="xl:col-span-2">
            <OutstandingStructure
              hpOutstanding={overview?.active_hp_outstanding ?? 0}
              receivables={overview?.customer_receivables ?? 0}
              loading={loading}
            />
          </div>
          <CashFlowCard
            collections={overview?.customer_collections ?? 0}
            supplierPayments={overview?.supplier_payments ?? 0}
            expenses={overview?.expenses ?? 0}
            netCashFlow={overview?.net_cash_flow ?? 0}
            periodLabel={periodLabel}
            loading={loading}
          />
        </div>
      )}

      {activeTab === 'targets' && (
        <div id="dashboard-panel-targets" role="tabpanel" aria-labelledby="dashboard-tab-targets" className="space-y-6">
          <TargetAchievementCharts canEditTargets={isSuperAdmin} />
        </div>
      )}

      {activeTab === 'stock' && (
        <div id="dashboard-panel-stock" role="tabpanel" aria-labelledby="dashboard-tab-stock" className="space-y-6">
          <KpiStrip title="Inventory" cells={stockCells} loading={loading} />
          <AlertsCard />
        </div>
      )}

      {tabs.length === 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
          <BadgeDollarSign className="mb-2 h-5 w-5 text-slate-400" />
          Your role doesn&apos;t include report access. Use the menu to open the screens available to you.
        </section>
      )}
    </div>
  );
}
