'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  BadgeDollarSign,
  Boxes,
  CalendarCheck2,
  CalendarClock,
  CalendarRange,
  Check,
  ChevronDown,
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
import { CashierSessionBanner } from '@/components/cashier-session-provider';
import { BranchBar } from '@/components/branch-switcher';
import { useBranchScope } from '@/lib/branch-scope';
import { CashFlowCard } from '@/components/dashboard/cash-flow-card';
import { MonthlySnapshotPanel } from '@/components/dashboard/monthly-snapshot-panel';
import { useLogoFlight } from '@/lib/logo-flight-context';
import './dashboard-entrance.css';

// Charts pull in recharts (~430 KB); load them on demand instead of on first paint.
const chartSkeleton = () => (
  <div className="h-64 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
);
const TrendChart = dynamic(
  () => import('@/components/dashboard/trend-chart').then((m) => m.TrendChart),
  { ssr: false, loading: chartSkeleton },
);
const TargetAchievementCharts = dynamic(
  () =>
    import('@/components/target-achievement-charts').then(
      (m) => m.TargetAchievementCharts,
    ),
  { ssr: false, loading: chartSkeleton },
);

type Preset = 'this-month' | 'last-month' | 'this-year' | 'custom';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-year', label: 'This year' },
  { value: 'custom', label: 'Custom range' },
];

type TabId = 'overview' | 'hp' | 'finance' | 'targets' | 'stock' | 'snapshot';

/** Dashboard sections; a tab only shows when the user can read its data. */
const TABS: { id: TabId; label: string; icon: LucideIcon; needs: 'reports' | 'items' | 'hire-purchase' | 'monthly-snapshot' }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, needs: 'reports' },
  { id: 'hp', label: 'HP', icon: ScrollText, needs: 'hire-purchase' },
  { id: 'finance', label: 'Finance', icon: Wallet, needs: 'reports' },
  { id: 'targets', label: 'Targets', icon: Target, needs: 'reports' },
  { id: 'stock', label: 'Stock & alerts', icon: Boxes, needs: 'items' },
  { id: 'snapshot', label: 'Monthly snapshot', icon: CalendarClock, needs: 'monthly-snapshot' },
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

const shortDate = new Intl.DateTimeFormat('en-LK', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const formatDay = (value: string) =>
  shortDate.format(new Date(`${value}T00:00:00`));

export default function DashboardPage() {
  const { user, hasPermission, isSuperAdmin } = useAuth();
  const { withBranches } = useBranchScope();
  const { consumePageEntrance, revealGateOpen } = useLogoFlight();
  // Captured once on mount: true only right after a Logo Flight (sign-in),
  // never again for a later tab switch or a plain refresh of this page.
  const [playPageEntrance] = useState(() => consumePageEntrance());
  // Stays hidden until the flight says the logo has actually left centre —
  // otherwise this shows through while the logo is still mid-flight.
  const waitingForReveal = playPageEntrance && !revealGateOpen;
  const showPageEntrance = playPageEntrance && revealGateOpen;
  const [preset, setPreset] = useState<Preset>('this-month');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(reportToday());
  const [overview, setOverview] = useState<OverviewReport | null>(null);
  const [stockValue, setStockValue] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabId>('overview');
  const [periodOpen, setPeriodOpen] = useState(false);

  const canReports = hasPermission('reports', 'can_read');
  const canItems = hasPermission('items', 'can_read');
  const canHp = hasPermission('hire-purchase', 'can_read');
  const canSnapshot = hasPermission('monthly-snapshot', 'can_read');

  // Stock value does not depend on the selected period: fetch the aggregate once.
  useEffect(() => {
    if (!user || !canItems) return;
    let cancelled = false;

    void (async () => {
      const { api } = await import('@/lib/api');
      try {
        const response = await api.get<{ stock_value: number }>(
          '/v1/stock/summary',
        );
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
        canReports ? api.get<OverviewReport>(withBranches(`/v1/reports/overview?from=${from}&to=${to}`)) : null,
      ]);
      if (cancelled) return;

      setOverview(
        reportResult.status === 'fulfilled' && reportResult.value?.data
          ? reportResult.value.data
          : null,
      );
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
  }, [canReports, from, to, user, withBranches]);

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
        href: hasPermission('sales', 'can_read')
          ? '/dashboard/customer-payments'
          : undefined,
      },
      {
        label: 'Total outstanding',
        amount: overview?.total_outstanding ?? 0,
        caption: TODAY,
        sub: overview
          ? `HP ${financeMoney(overview.active_hp_outstanding)} · Credit ${financeMoney(overview.customer_receivables)}`
          : undefined,
        icon: Landmark,
        href: hasPermission('hire-purchase', 'can_read')
          ? '/dashboard/hire-purchase'
          : undefined,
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
          href: hasPermission('purchases', 'can_read')
            ? '/dashboard/supplier-payments'
            : undefined,
        },
        {
          label: 'Expenses',
          amount: overview?.expenses ?? 0,
          caption: PERIOD,
          icon: ReceiptText,
          href: hasPermission('accounts', 'can_read')
            ? '/dashboard/expenses'
            : undefined,
        },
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
    [costCells],
  );

  const tabs = TABS.filter((option) =>
    option.needs === 'items'
      ? canItems
      : option.needs === 'hire-purchase'
        ? canHp
        : option.needs === 'monthly-snapshot'
          ? canSnapshot
          : canReports
  );
  const activeTab: TabId = tabs.some((option) => option.id === tab)
    ? tab
    : (tabs[0]?.id ?? 'overview');
  const showsPeriod =
    (canReports && (activeTab === 'overview' || activeTab === 'finance')) ||
    (canHp && activeTab === 'hp');

  return (
    <div className="space-y-6">
      <div
        className={showPageEntrance ? 'page-entrance-greeting' : undefined}
        style={waitingForReveal ? { opacity: 0 } : undefined}
      >
      <GreetingHero
        topSlot={
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <BranchBar />
            </div>
            <CashierSessionBanner />
          </div>
        }
        name={user?.username}
        badges={[
          user?.role?.name,
          user?.BC ? `Branch ${user.BC}` : undefined,
        ].filter((badge): badge is string => !!badge)}
        actions={
          <>
          {hasPermission('business-day-close', 'can_read') && (
            <Link
              href="/dashboard/day-close"
              className="inline-flex items-center gap-2 self-start rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-[#fff] shadow-sm transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-200"
            >
              <CalendarCheck2 className="h-4 w-4" aria-hidden />
              Day close
            </Link>
          )}
          {showsPeriod && (
            <div className="flex flex-col items-end gap-2">
              <div className="relative">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={periodOpen}
                  aria-label="Period"
                  onClick={() => setPeriodOpen((open) => !open)}
                  onKeyDown={(event) => event.key === 'Escape' && setPeriodOpen(false)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/90 py-2 pl-3 pr-2.5 text-sm font-semibold text-slate-700 shadow-sm backdrop-blur transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-200"
                >
                  <CalendarRange className="h-4 w-4 text-slate-400" aria-hidden />
                  {PRESETS.find((option) => option.value === preset)?.label}
                  <ChevronDown className={`h-4 w-4 text-slate-400 transition ${periodOpen ? 'rotate-180' : ''}`} aria-hidden />
                </button>
                {periodOpen && (
                  <>
                    <div className="fixed inset-0 z-10" aria-hidden onClick={() => setPeriodOpen(false)} />
                    <ul
                      role="listbox"
                      aria-label="Period"
                      className="absolute right-0 top-full z-20 mt-1.5 w-44 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10"
                    >
                      {PRESETS.map((option) => {
                        const selected = option.value === preset;
                        return (
                          <li key={option.value} role="option" aria-selected={selected}>
                            <button
                              type="button"
                              autoFocus={selected}
                              onClick={() => {
                                choosePreset(option.value);
                                setPeriodOpen(false);
                              }}
                              onKeyDown={(event) => event.key === 'Escape' && setPeriodOpen(false)}
                              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition focus:outline-none ${
                                selected
                                  ? 'bg-indigo-50 font-semibold text-indigo-700'
                                  : 'font-medium text-slate-700 hover:bg-slate-100 focus:bg-slate-100'
                              }`}
                            >
                              {option.label}
                              {selected && <Check className="h-4 w-4 text-indigo-600" aria-hidden />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
              {preset === 'custom' && (
                <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl bg-white/80 p-1.5 shadow-sm ring-1 ring-slate-200/70 backdrop-blur">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                    From
                    <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                    To
                    <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                  </label>
                </div>
              )}
            </div>
          )}
          </>
        }
      />
      </div>

      {tabs.length > 0 && (
        <nav
          className="relative -mt-10 border-b border-slate-200 lg:-mt-12"
          aria-label="Dashboard sections"
        >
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
          Period figures:{' '}
          <span className="font-semibold text-slate-700">{periodLabel}</span>
        </p>
      )}

      {activeTab === 'overview' && (
        <div
          id="dashboard-panel-overview"
          role="tabpanel"
          aria-labelledby="dashboard-tab-overview"
          className="space-y-6"
        >
          <div
            className={showPageEntrance ? 'page-entrance-stats' : undefined}
            style={waitingForReveal ? { opacity: 0 } : undefined}
          >
            <KpiStrip
              title="Sales & receivables"
              cells={salesCells}
              loading={loading}
            />
          </div>
          {canReports && (
            <div
              className={showPageEntrance ? 'page-entrance-chart' : undefined}
              style={waitingForReveal ? { opacity: 0 } : undefined}
            >
              <TrendChart
                from={from}
                to={to}
                sales={overview?.daily_sales ?? []}
                collections={overview?.daily_collections ?? []}
                loading={loading}
              />
            </div>
          )}
          <KpiStrip
            title="Purchases & costs"
            cells={costCells}
            loading={loading}
          />
        </div>
      )}

      {activeTab === 'hp' && (
        <div
          id="dashboard-panel-hp"
          role="tabpanel"
          aria-labelledby="dashboard-tab-hp"
        >
          <HPDashboardPanel from={from} to={to} />
        </div>
      )}

      {activeTab === 'finance' && (
        <div
          id="dashboard-panel-finance"
          role="tabpanel"
          aria-labelledby="dashboard-tab-finance"
          className="grid gap-6 xl:grid-cols-3"
        >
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
        <div
          id="dashboard-panel-targets"
          role="tabpanel"
          aria-labelledby="dashboard-tab-targets"
          className="space-y-6"
        >
          <TargetAchievementCharts canEditTargets={isSuperAdmin} />
        </div>
      )}

      {activeTab === 'stock' && (
        <div
          id="dashboard-panel-stock"
          role="tabpanel"
          aria-labelledby="dashboard-tab-stock"
          className="space-y-6"
        >
          <KpiStrip title="Inventory" cells={stockCells} loading={loading} />
          <AlertsCard />
        </div>
      )}

      {activeTab === 'snapshot' && (
        <div id="dashboard-panel-snapshot" role="tabpanel" aria-labelledby="dashboard-tab-snapshot" className="space-y-6">
          <MonthlySnapshotPanel embedded />
        </div>
      )}

      {tabs.length === 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
          <BadgeDollarSign className="mb-2 h-5 w-5 text-slate-400" />
          Your role doesn&apos;t include report access. Use the menu to open the
          screens available to you.
        </section>
      )}
    </div>
  );
}
