'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeDollarSign,
  FilePlus2,
  Gauge,
  Landmark,
  Percent,
  ScrollText,
  ShieldAlert,
} from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { useBranchScope } from '@/lib/branch-scope';
import { financeMoney } from '@/lib/finance';
import type { HPDashboard } from '@/lib/hp-dashboard';
import { KpiStrip, type KpiCellProps } from '../kpi-strip';
import { TrendChart } from '../trend-chart';
import { ArrearsAgeingCard, DueSoonCard, PortfolioCard, TopArrearsTable } from './hp-cards';

/** The HP tab: portfolio health, arrears, upcoming dues and period activity. */
export function HPDashboardPanel({ from, to }: { from: string; to: string }) {
  const { withBranches } = useBranchScope();
  const [data, setData] = useState<HPDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setData(null);
      api
        .get<HPDashboard>(withBranches(`/v1/hp/dashboard?from=${from}&to=${to}`))
        .then((response) => {
          if (cancelled) return;
          setData(response.data ?? null);
          setError(null);
        })
        .catch((reason) => {
          if (!cancelled) setError(getApiErrorMessage(reason, 'Could not load the HP dashboard.'));
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [from, to, withBranches]);

  const loading = !data && !error;
  const arrears = data?.arrears;
  const activity = data?.activity;
  const par = arrears?.portfolio_at_risk_percent ?? null;

  const portfolioCells: KpiCellProps[] = [
    {
      label: 'Active agreements',
      amount: data?.portfolio.active_agreements ?? 0,
      format: 'count',
      caption: 'As of today',
      sub: data ? `Contract value ${financeMoney(data.portfolio.active_contract_value)}` : undefined,
      icon: ScrollText,
      href: '/dashboard/hire-purchase',
    },
    {
      label: 'HP outstanding',
      amount: data?.portfolio.active_outstanding ?? 0,
      caption: 'As of today',
      sub: data ? `${financeMoney(data.portfolio.active_paid)} already paid` : undefined,
      icon: Landmark,
      // Share of the active portfolio already repaid.
      progress:
        data && data.portfolio.active_paid + data.portfolio.active_outstanding > 0
          ? { value: (data.portfolio.active_paid / (data.portfolio.active_paid + data.portfolio.active_outstanding)) * 100 }
          : undefined,
    },
    {
      label: 'HP arrears',
      amount: arrears?.amount ?? 0,
      tone: (arrears?.amount ?? 0) > 0 ? 'critical' : 'default',
      caption: 'Overdue instalment balances',
      sub: arrears
        ? `${arrears.agreements} agreement${arrears.agreements === 1 ? '' : 's'} · ${arrears.instalments} instalment${arrears.instalments === 1 ? '' : 's'}`
        : undefined,
      icon: AlertTriangle,
      href: '/dashboard/reports/custom/hp-arrears-report',
    },
    {
      label: 'Portfolio at risk',
      amount: par,
      format: 'percent',
      tone: par !== null && par >= 20 ? 'critical' : par !== null && par > 0 ? 'warning' : 'default',
      caption: 'Outstanding on agreements in arrears',
      sub: arrears ? `${financeMoney(arrears.outstanding_at_risk)} at risk` : undefined,
      icon: ShieldAlert,
      accent: 'rose',
      progress: par !== null ? { value: par } : undefined,
    },
  ];

  const activityCells: KpiCellProps[] = [
    {
      label: 'New agreements',
      amount: activity?.new_agreements ?? 0,
      format: 'count',
      caption: 'Selected period',
      sub: activity ? `${financeMoney(activity.down_payments)} down payments` : undefined,
      icon: FilePlus2,
      href: `/dashboard/reports/hire-purchase?from=${from}&to=${to}`,
    },
    {
      label: 'HP sales value',
      amount: activity?.new_agreement_value ?? 0,
      caption: 'Selected period',
      sub: activity && activity.document_charges > 0 ? `${financeMoney(activity.document_charges)} document charges` : undefined,
      icon: BadgeDollarSign,
    },
    {
      label: 'Instalment collections',
      amount: activity?.collections ?? 0,
      caption: activity ? `Selected period · ${activity.payments} payment${activity.payments === 1 ? '' : 's'}` : 'Selected period',
      sub: activity ? `Penalty ${financeMoney(activity.penalty_collected)} · Discount ${financeMoney(activity.discounts)}` : undefined,
      icon: Gauge,
      href: '/dashboard/installments',
    },
    {
      label: 'Collection rate',
      amount: activity?.collection_rate_percent ?? null,
      format: 'percent',
      caption: 'Collected vs instalments due in period',
      sub: activity ? `${financeMoney(activity.collections)} of ${financeMoney(activity.due_in_period)}` : undefined,
      icon: Percent,
      progress: activity?.collection_rate_percent != null ? { value: activity.collection_rate_percent } : undefined,
    },
  ];

  return (
    <div className="space-y-6">
      {error && (
        <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-inset ring-rose-200">{error}</p>
      )}

      <KpiStrip title="Portfolio & arrears" cells={portfolioCells} loading={loading} />

      <TrendChart
        from={from}
        to={to}
        sales={data?.daily.due ?? []}
        collections={data?.daily.collected ?? []}
        loading={loading}
        title="Instalments due vs collected"
        subtitle="Daily instalment amounts falling due and HP payments received"
        primaryLabel="Due"
        secondaryLabel="Collected"
        emptyMessage="No instalments due or collected in this period."
      />

      <KpiStrip title="Selected period activity" cells={activityCells} loading={loading} />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <ArrearsAgeingCard data={data} />
        </div>
        <DueSoonCard data={data} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <TopArrearsTable data={data} />
        </div>
        <PortfolioCard data={data} />
      </div>
    </div>
  );
}
