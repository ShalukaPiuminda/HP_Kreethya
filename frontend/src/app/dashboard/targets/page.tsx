'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Divide, LoaderCircle, Save, Target } from 'lucide-react';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { financeMoney } from '@/lib/finance';
import {
  MONTH_LABELS,
  TARGET_METRICS,
  type TargetAmounts,
  type TargetMetric,
  type TargetSetup,
  targetYears,
} from '@/lib/targets';
import { saveChangesConfirm, useConfirm } from '@/components/confirm-dialog';

type Draft = Record<TargetMetric, string>;

const emptyDraft = (): Draft => ({ sales: '', hp: '', collection: '' });
const toDraft = (amounts: TargetAmounts): Draft => ({
  sales: amounts.sales ? String(amounts.sales) : '',
  hp: amounts.hp ? String(amounts.hp) : '',
  collection: amounts.collection ? String(amounts.collection) : '',
});
const num = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export default function TargetSetupPage() {
  const { user, isSuperAdmin, loading: authLoading } = useAuth();
  const router = useRouter();
  const [year, setYear] = useState(new Date().getFullYear());
  const [bc, setBc] = useState('');
  const [branches, setBranches] = useState<TargetSetup['branches']>([]);
  const [yearly, setYearly] = useState<Draft>(emptyDraft());
  const [months, setMonths] = useState<Draft[]>(() => Array.from({ length: 12 }, emptyDraft));
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [collectionAutoFilled, setCollectionAutoFilled] = useState(false);
  const [receivable, setReceivable] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // The selected branch, defaulting to the admin's own branch.
  const branch = bc || user?.BC || '';

  const apply = useCallback((data: TargetSetup) => {
    let autoFilled = false;
    // Empty Collection targets default to the HP instalments falling due.
    const withDue = (amounts: TargetAmounts, due: number | undefined): Draft => {
      const draft = toDraft(amounts);
      if (!(amounts.collection > 0) && due && due > 0) {
        draft.collection = String(due);
        autoFilled = true;
      }
      return draft;
    };
    const dueByMonth = new Map(data.collection_due?.months.map((row) => [row.month, row.amount]));
    setBranches(data.branches);
    setYearly(withDue(data.yearly, data.collection_receivable?.total));
    setReceivable(data.collection_receivable?.total ?? 0);
    setMonths(data.months.map((row) => withDue(row, dueByMonth.get(row.month))));
    setCollectionAutoFilled(autoFilled);
    setUpdatedAt(data.updated_at);
  }, []);

  const load = useCallback(async (branch: string, targetYear: number) => {
    setLoading(true);
    try {
      const response = await api.get<TargetSetup>(
        `/v1/targets?year=${targetYear}&bc=${encodeURIComponent(branch)}`
      );
      if (response.data) apply(response.data);
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Could not load targets.') });
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    if (authLoading) return;
    if (!isSuperAdmin) {
      router.replace('/dashboard');
      return;
    }
    if (!branch) return;
    const timer = window.setTimeout(() => void load(branch, year), 0);
    return () => window.clearTimeout(timer);
  }, [authLoading, branch, isSuperAdmin, load, router, year]);

  const monthTotals = useMemo(
    () =>
      TARGET_METRICS.reduce(
        (totals, { key }) => ({ ...totals, [key]: months.reduce((sum, row) => sum + num(row[key]), 0) }),
        {} as TargetAmounts
      ),
    [months]
  );

  function setMonthValue(index: number, key: TargetMetric, value: string) {
    setMonths((current) => current.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  }

  function splitEvenly() {
    setMonths(() =>
      Array.from({ length: 12 }, (_, index) => {
        const row = emptyDraft();
        for (const { key } of TARGET_METRICS) {
          const total = num(yearly[key]);
          // Round each month to cents; the last month absorbs the rounding difference.
          const share = Math.floor((total / 12) * 100) / 100;
          const value = index === 11 ? Math.round((total - share * 11) * 100) / 100 : share;
          row[key] = value ? String(value) : '';
        }
        return row;
      })
    );
  }

  const confirm = useConfirm();
  async function save() {
    if (!(await confirm(saveChangesConfirm(`the ${year} targets for branch ${branch}`, 'The saved monthly and yearly targets will be replaced.')))) return;
    setSaving(true);
    setNotice(null);
    try {
      const response = await api.put<TargetSetup>('/v1/targets', {
        bc: branch,
        year,
        yearly: { sales: num(yearly.sales), hp: num(yearly.hp), collection: num(yearly.collection) },
        months: months.map((row, index) => ({
          month: index + 1,
          sales: num(row.sales),
          hp: num(row.hp),
          collection: num(row.collection),
        })),
      });
      if (response.data) apply(response.data);
      setNotice({ type: 'success', message: `Targets saved for ${branch}, ${year}.` });
    } catch (error) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Could not save targets.') });
    } finally {
      setSaving(false);
    }
  }

  const branchOptions = branches.some((option) => option.bccode === branch) || !branch
    ? branches
    : [{ bccode: branch, name: branch }, ...branches];
  const inputClass =
    'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-800 tabular-nums focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Administration"
        title="Target Setup"
        description="Set yearly and monthly Sales, HP and Collection targets for each branch. Progress shows on the dashboard."
        icon={Target}
      />

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      <section className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <label className="text-xs font-semibold text-slate-500">
          Branch
          <select
            value={branch}
            onChange={(event) => setBc(event.target.value)}
            className="mt-1 block min-w-48 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
          >
            {branchOptions.map((option) => (
              <option key={option.bccode} value={option.bccode}>
                {option.bccode}{option.name && option.name !== option.bccode ? ` - ${option.name}` : ''}
              </option>
            ))}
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
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {updatedAt && (
            <span className="text-xs text-slate-400">Last saved {new Date(updatedAt).toLocaleString()}</span>
          )}
          <button
            type="button"
            onClick={splitEvenly}
            disabled={loading || saving}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <Divide className="h-4 w-4" /> Split yearly evenly
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={loading || saving || !branch}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save targets
          </button>
        </div>
      </section>

      {collectionAutoFilled && !loading && (
        <p className="rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-700">
          Collection targets pre-filled — yearly from all money customers still owe, monthly from HP instalments due. Review and Save to keep them.
        </p>
      )}

      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 text-left">Period</th>
              {TARGET_METRICS.map(({ key, label }) => (
                <th key={key} className="px-4 py-3 text-right">{label} target</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr className="bg-indigo-50/50">
              <td className="px-4 py-3 font-bold text-slate-900">Yearly target {year}</td>
              {TARGET_METRICS.map(({ key, label }) => (
                <td key={key} className="px-4 py-2">
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    aria-label={`Yearly ${label} target`}
                    value={yearly[key]}
                    disabled={loading}
                    onChange={(event) => setYearly((current) => ({ ...current, [key]: event.target.value }))}
                    className={`${inputClass} font-semibold`}
                  />
                  {key === 'collection' && receivable > 0 && (
                    <span className="mt-1 block text-right text-xs text-slate-500">
                      Total to collect {financeMoney(receivable)}
                      {num(yearly.collection) < receivable && (
                        <span className="block font-semibold text-amber-700">
                          Remaining {financeMoney(Math.round((receivable - num(yearly.collection)) * 100) / 100)}
                        </span>
                      )}
                    </span>
                  )}
                </td>
              ))}
            </tr>
            {months.map((row, index) => (
              <tr key={MONTH_LABELS[index]}>
                <td className="px-4 py-2 font-medium text-slate-700">{MONTH_LABELS[index]}</td>
                {TARGET_METRICS.map(({ key, label }) => (
                  <td key={key} className="px-4 py-2">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      aria-label={`${MONTH_LABELS[index]} ${label} target`}
                      value={row[key]}
                      disabled={loading}
                      onChange={(event) => setMonthValue(index, key, event.target.value)}
                      className={inputClass}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
            <tr>
              <td className="px-4 py-3 font-semibold text-slate-700">Total of months</td>
              {TARGET_METRICS.map(({ key }) => {
                const diff = Math.round((monthTotals[key] - num(yearly[key])) * 100) / 100;
                return (
                  <td key={key} className="px-4 py-3 text-right tabular-nums">
                    <span className="font-semibold text-slate-900">{financeMoney(monthTotals[key])}</span>
                    {diff !== 0 && num(yearly[key]) > 0 && (
                      <span className="block text-xs text-amber-700">
                        {diff > 0 ? '+' : ''}{financeMoney(diff)} vs yearly
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </section>
    </div>
  );
}
