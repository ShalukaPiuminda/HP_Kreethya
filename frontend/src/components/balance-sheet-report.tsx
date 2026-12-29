'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Filter, LoaderCircle, Printer } from 'lucide-react';
import { OperationField, OperationMetric, OperationNotice } from '@/components/operation-ui';
import { api, getApiErrorMessage } from '@/lib/api';
import { financeDate, financeMoney } from '@/lib/finance';
import { dateInputValue } from '@/lib/purchases';
import { useBranchScope } from '@/lib/branch-scope';
import type {
  BalanceSheetGroup,
  BalanceSheetReport as BalanceSheetData,
  BalanceSheetSection,
  BalanceSheetTotals,
} from '@/lib/reports';

export type BalanceSheetFormat = 'report' | 'account' | 'net-assets' | 'comparative' | 'common-size';

const FORMATS: { key: BalanceSheetFormat; name: string; description: string }[] = [
  { key: 'report', name: 'Report form', description: 'Vertical: assets first, then liabilities and equity.' },
  { key: 'account', name: 'Account form', description: 'Horizontal: assets left, liabilities and equity right.' },
  { key: 'net-assets', name: 'Net assets', description: 'Assets less liabilities, financed by equity.' },
  { key: 'comparative', name: 'Comparative', description: 'Two dates side by side with the change.' },
  { key: 'common-size', name: 'Common-size', description: 'Every line as a % of total assets.' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ─── Statement model: every format is reduced to lines + columns, then rendered / exported. ───

type ColumnKind = 'money' | 'percent';
interface Column {
  label: string;
  kind: ColumnKind;
}
type LineKind = 'heading' | 'group' | 'type' | 'account' | 'note' | 'subtotal' | 'total' | 'grand' | 'spacer';
interface Line {
  kind: LineKind;
  label: string;
  code?: string | null;
  indent: number;
  values: (number | null)[];
}
interface Statement {
  columns: Column[];
  left: Line[];
  /** Account form only: the liabilities and equity side. */
  right?: Line[];
}

interface Pair {
  amount: number;
  compare: number | null;
}

interface BuildContext {
  format: BalanceSheetFormat;
  detailed: boolean;
  hideZero: boolean;
  totalAssets: number;
}

const isZero = (pair: Pair) => Math.abs(pair.amount) < 0.005 && (pair.compare === null || Math.abs(pair.compare) < 0.005);

function lineValues(pair: Pair, ctx: BuildContext): (number | null)[] {
  if (ctx.format === 'comparative') {
    const compare = pair.compare ?? 0;
    const change = pair.amount - compare;
    return [pair.amount, compare, change, Math.abs(compare) > 0.005 ? (change / Math.abs(compare)) * 100 : null];
  }
  if (ctx.format === 'common-size') {
    return [pair.amount, Math.abs(ctx.totalAssets) > 0.005 ? (pair.amount / ctx.totalAssets) * 100 : null];
  }
  return [pair.amount];
}

function negate(pair: Pair): Pair {
  return { amount: -pair.amount, compare: pair.compare === null ? null : -pair.compare };
}

function groupLines(group: BalanceSheetGroup, ctx: BuildContext, totalLabel: string, opts: { negateTotal?: boolean } = {}): Line[] {
  const lines: Line[] = [{ kind: 'group', label: group.label, indent: 0, values: [] }];
  // Retained earnings is only two computed lines, so it is always shown in full.
  const earnings = group.key === 'earnings';

  for (const type of group.types) {
    const typePair = { amount: type.total, compare: type.compare_total };
    const accounts = type.accounts.filter((account) => !(ctx.hideZero && isZero({ amount: account.amount, compare: account.compare_amount })));
    if (ctx.hideZero && accounts.length === 0 && isZero(typePair)) continue;

    if (earnings || ctx.detailed) {
      if (!earnings) lines.push({ kind: 'type', label: type.name, indent: 1, values: [] });
      for (const account of accounts) {
        lines.push({
          kind: 'account',
          label: account.description,
          code: account.code,
          indent: earnings ? 1 : 2,
          values: lineValues({ amount: account.amount, compare: account.compare_amount }, ctx),
        });
      }
      if (!earnings && accounts.length !== 1) {
        lines.push({ kind: 'subtotal', label: `Total ${type.name}`, indent: 1, values: lineValues(typePair, ctx) });
      }
    } else {
      lines.push({ kind: 'type', label: type.name, indent: 1, values: lineValues(typePair, ctx) });
    }
  }

  if (lines.length === 1) lines.push({ kind: 'note', label: 'No balances', indent: 1, values: [] });

  const groupPair = { amount: group.total, compare: group.compare_total };
  lines.push({ kind: 'subtotal', label: totalLabel, indent: 0, values: lineValues(opts.negateTotal ? negate(groupPair) : groupPair, ctx) });
  return lines;
}

function sectionLines(section: BalanceSheetSection, ctx: BuildContext, totalKind: LineKind = 'total'): Line[] {
  const lines: Line[] = [{ kind: 'heading', label: section.label, indent: 0, values: [] }];
  for (const group of section.groups) {
    lines.push(...groupLines(group, ctx, `Total ${group.label.toLowerCase()}`));
  }
  lines.push({
    kind: totalKind,
    label: `Total ${section.label.toLowerCase()}`,
    indent: 0,
    values: lineValues({ amount: section.total, compare: section.compare_total }, ctx),
  });
  return lines;
}

function buildStatement(report: BalanceSheetData, ctx: BuildContext): Statement {
  const { assets, liabilities, equity } = report.sections;
  const total = (key: keyof BalanceSheetTotals): Pair => ({
    amount: Number(report.totals[key] ?? 0),
    compare: report.compare_totals ? Number(report.compare_totals[key] ?? 0) : null,
  });
  const spacer: Line = { kind: 'spacer', label: '', indent: 0, values: [] };
  const grandLiabilitiesEquity: Line = {
    kind: 'grand',
    label: 'Total liabilities and equity',
    indent: 0,
    values: lineValues(total('liabilities_and_equity'), ctx),
  };

  if (ctx.format === 'account') {
    return {
      columns: columnsFor(report, ctx.format),
      left: sectionLines(assets, ctx, 'grand'),
      right: [...sectionLines(liabilities, ctx), spacer, ...sectionLines(equity, ctx), grandLiabilitiesEquity],
    };
  }

  if (ctx.format === 'net-assets') {
    const group = (section: BalanceSheetSection, key: BalanceSheetGroup['key']) =>
      section.groups.find((entry) => entry.key === key) as BalanceSheetGroup;
    const nonCurrentAssets = total('non_current_assets');
    const workingCapital = total('working_capital');
    const lessCurrent: Pair = {
      amount: nonCurrentAssets.amount + workingCapital.amount,
      compare: nonCurrentAssets.compare === null ? null : nonCurrentAssets.compare + (workingCapital.compare ?? 0),
    };

    return {
      columns: columnsFor(report, ctx.format),
      left: [
        ...groupLines(group(assets, 'non_current'), ctx, 'Total non-current assets'),
        spacer,
        ...groupLines(group(assets, 'current'), ctx, 'Total current assets'),
        ...groupLines({ ...group(liabilities, 'current'), label: 'Less: Current Liabilities' }, ctx, 'Total current liabilities', { negateTotal: true }),
        { kind: 'total', label: 'Net current assets (working capital)', indent: 0, values: lineValues(workingCapital, ctx) },
        { kind: 'total', label: 'Total assets less current liabilities', indent: 0, values: lineValues(lessCurrent, ctx) },
        spacer,
        ...groupLines({ ...group(liabilities, 'non_current'), label: 'Less: Non-Current Liabilities' }, ctx, 'Total non-current liabilities', { negateTotal: true }),
        { kind: 'grand', label: 'Net assets', indent: 0, values: lineValues(total('net_assets'), ctx) },
        spacer,
        { kind: 'heading', label: 'Financed by', indent: 0, values: [] },
        ...equity.groups.flatMap((entry) => groupLines(entry, ctx, `Total ${entry.label.toLowerCase()}`)),
        { kind: 'grand', label: "Total owner's equity", indent: 0, values: lineValues(total('equity'), ctx) },
      ],
    };
  }

  return {
    columns: columnsFor(report, ctx.format),
    left: [
      ...sectionLines(assets, ctx, 'grand'),
      spacer,
      ...sectionLines(liabilities, ctx),
      spacer,
      ...sectionLines(equity, ctx),
      spacer,
      grandLiabilitiesEquity,
    ],
  };
}

function columnsFor(report: BalanceSheetData, format: BalanceSheetFormat): Column[] {
  const current = `As at ${financeDate(report.as_of)}`;
  if (format === 'comparative') {
    return [
      { label: current, kind: 'money' },
      { label: `As at ${financeDate(report.compare_to)}`, kind: 'money' },
      { label: 'Change', kind: 'money' },
      { label: 'Change %', kind: 'percent' },
    ];
  }
  if (format === 'common-size') {
    return [
      { label: current, kind: 'money' },
      { label: '% of total assets', kind: 'percent' },
    ];
  }
  return [{ label: current, kind: 'money' }];
}

// ─── Formatting ───

const amountFormat = new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatValue(value: number | null, kind: ColumnKind): string {
  if (value === null || Number.isNaN(value)) return '';
  if (kind === 'percent') {
    const text = `${Math.abs(value).toFixed(1)}%`;
    return value < -0.05 ? `(${text})` : text;
  }
  if (Math.abs(value) < 0.005) return '-';
  const text = amountFormat.format(Math.abs(value));
  return value < 0 ? `(${text})` : text;
}

function lineLabel(line: Line) {
  return line.code ? `${line.code}  ${line.label}` : line.label;
}

const ROW_CLASS: Record<LineKind, string> = {
  heading: 'bg-slate-50 text-xs font-bold uppercase tracking-wider text-indigo-700',
  group: 'font-semibold text-slate-900',
  type: 'text-slate-700',
  account: 'text-slate-600',
  note: 'italic text-slate-400',
  subtotal: 'border-t border-slate-200 font-semibold text-slate-800',
  total: 'border-t-2 border-slate-300 bg-slate-50/70 font-bold text-slate-900',
  grand: 'border-y-4 border-double border-indigo-300 bg-indigo-50/60 font-bold text-indigo-950',
  spacer: '',
};

// ─── Component ───

function financialYearStart(date: string, month: number) {
  const [year, currentMonth] = date.split('-').map(Number);
  const startYear = currentMonth >= month ? year : year - 1;
  return `${startYear}-${String(month).padStart(2, '0')}-01`;
}

function dayBefore(date: string) {
  const value = new Date(`${date}T00:00:00`);
  value.setDate(value.getDate() - 1);
  return dateInputValue(value);
}

export function BalanceSheetReport({ initialAsOf }: { initialAsOf: string }) {
  const [asOf, setAsOf] = useState(initialAsOf);
  const [yearStartMonth, setYearStartMonth] = useState(4);
  const [compareOverride, setCompareOverride] = useState('');
  const [format, setFormat] = useState<BalanceSheetFormat>('report');
  const [detailed, setDetailed] = useState(true);
  const [hideZero, setHideZero] = useState(true);
  const [report, setReport] = useState<BalanceSheetData | null>(null);
  // Managers may combine branches (picked in the report header).
  const { withBranches, isMulti, label: branchLabel } = useBranchScope();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Default comparison: the last day of the previous financial year.
  const compareTo = compareOverride || (asOf ? dayBefore(financialYearStart(asOf, yearStartMonth)) : '');
  const needsCompare = format === 'comparative';

  useEffect(() => {
    if (!asOf) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ as_of: asOf, year_start_month: String(yearStartMonth) });
        if (needsCompare && compareTo) params.set('compare_to', compareTo);
        const response = await api.get<BalanceSheetData>(withBranches(`/v1/reports/balance-sheet?${params.toString()}`));
        if (!cancelled) setReport(response.data || null);
      } catch (err) {
        if (!cancelled) setError(getApiErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [asOf, yearStartMonth, compareTo, needsCompare, withBranches]);

  // A comparative statement needs comparison figures; wait for them after switching format.
  const ready = report && (!needsCompare || report.compare_totals);
  const statement = useMemo(() => {
    if (!report || !ready) return null;
    return buildStatement(report, { format, detailed, hideZero, totalAssets: report.totals.assets });
  }, [report, ready, format, detailed, hideZero]);

  const formatMeta = FORMATS.find((entry) => entry.key === format)!;

  return (
    <div className="space-y-6">
      {isMulti && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          Combined statement for <strong>{branchLabel}</strong>. Stock in transit (1205) and inter-branch (1206) balances cancel out only when every branch involved is included.
        </p>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Filter className="h-4 w-4 text-indigo-600" />
          Customize report
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" role="radiogroup" aria-label="Balance sheet format">
          {FORMATS.map((entry) => {
            const active = entry.key === format;
            return (
              <button
                key={entry.key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setFormat(entry.key)}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? 'border-indigo-400 bg-indigo-50 ring-1 ring-indigo-300'
                    : 'border-slate-200 bg-white hover:border-indigo-200 hover:bg-indigo-50/40'
                }`}
              >
                <div className={`text-sm font-semibold ${active ? 'text-indigo-700' : 'text-slate-800'}`}>{entry.name}</div>
                <div className="mt-0.5 text-xs text-slate-500">{entry.description}</div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <OperationField label="As at">
            <input
              type="date"
              value={asOf}
              onChange={(event) => setAsOf(event.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5"
            />
          </OperationField>
          {needsCompare && (
            <OperationField label="Compare with" help="Defaults to the previous year end.">
              <input
                type="date"
                value={compareTo}
                onChange={(event) => setCompareOverride(event.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5"
              />
            </OperationField>
          )}
          <OperationField label="Financial year starts">
            <select
              value={yearStartMonth}
              onChange={(event) => setYearStartMonth(Number(event.target.value))}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5"
            >
              {MONTHS.map((name, index) => (
                <option key={name} value={index + 1}>{name}</option>
              ))}
            </select>
          </OperationField>
          <OperationField label="Detail level">
            <select
              value={detailed ? 'detailed' : 'summary'}
              onChange={(event) => setDetailed(event.target.value === 'detailed')}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5"
            >
              <option value="detailed">Detailed (accounts)</option>
              <option value="summary">Summary (account types)</option>
            </select>
          </OperationField>
          <label className="flex items-center gap-2 self-end rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700">
            <input type="checkbox" checked={hideZero} onChange={(event) => setHideZero(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600" />
            Hide zero balances
          </label>
        </div>
      </section>

      {error && <OperationNotice type="error">{error}</OperationNotice>}

      {loading && !statement ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-400">Loading balance sheet...</div>
      ) : report && statement ? (
        <>
          <BalanceSheetMetrics totals={report.totals} />

          {Math.abs(report.totals.difference) > 0.009 && (
            <OperationNotice
              type="warning"
              details={report.unclassified.map((row) => `${row.code} ${row.description} (${row.category ?? 'no category'}): ${financeMoney(row.balance)}`)}
            >
              Assets differ from liabilities plus equity by {financeMoney(report.totals.difference)}. The ledger is out of balance
              {report.unclassified.length > 0 ? ', or these accounts are outside the Assets, Liabilities, Equity, Income and Expenses categories:' : '. Check the trial balance.'}
            </OperationNotice>
          )}

          <StatementCard report={report} statement={statement} formatName={formatMeta.name} refreshing={loading} />
        </>
      ) : null}
    </div>
  );
}

function BalanceSheetMetrics({ totals }: { totals: BalanceSheetTotals }) {
  const balanced = Math.abs(totals.difference) <= 0.009;
  const ratio = (value: number | null) => (value === null ? 'n/a' : value.toFixed(2));

  return (
    <section className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OperationMetric label="Total assets" value={financeMoney(totals.assets)} tone="indigo" />
        <OperationMetric label="Total liabilities" value={financeMoney(totals.liabilities)} tone="amber" />
        <OperationMetric label="Owner's equity" value={financeMoney(totals.equity)} tone="emerald" />
        <OperationMetric
          label="Balance check"
          value={balanced ? 'Balanced' : financeMoney(totals.difference)}
          tone={balanced ? 'emerald' : 'rose'}
          help="Assets − (liabilities + equity)"
        />
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-600">
        <span>Working capital <strong className="tabular-nums text-slate-900">{financeMoney(totals.working_capital)}</strong></span>
        <span>Current ratio <strong className="tabular-nums text-slate-900">{ratio(totals.current_ratio)}</strong></span>
        <span>Debt to equity <strong className="tabular-nums text-slate-900">{ratio(totals.debt_to_equity)}</strong></span>
        <span>Net assets <strong className="tabular-nums text-slate-900">{financeMoney(totals.net_assets)}</strong></span>
      </div>
    </section>
  );
}

function StatementCard({
  report,
  statement,
  formatName,
  refreshing,
}: {
  report: BalanceSheetData;
  statement: Statement;
  formatName: string;
  refreshing: boolean;
}) {
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const subtitle = `${formatName} · As at ${financeDate(report.as_of)}${report.compare_to && statement.columns.length > 2 ? ` compared with ${financeDate(report.compare_to)}` : ''}`;

  async function runExport(kind: 'xlsx' | 'pdf') {
    if (exporting) return;
    setExporting(kind);
    try {
      if (kind === 'xlsx') await exportXlsx(statement, subtitle);
      else await exportPdf(statement, subtitle);
    } finally {
      setExporting(null);
    }
  }

  return (
    <section className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-opacity ${refreshing ? 'opacity-60' : ''}`}>
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="text-base font-bold text-slate-900">Balance sheet</h3>
          <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void runExport('xlsx')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:border-emerald-300 hover:text-emerald-700 disabled:opacity-60"
          >
            {exporting === 'xlsx' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
            {exporting === 'xlsx' ? 'Exporting...' : 'Export Excel'}
          </button>
          <button
            type="button"
            onClick={() => void runExport('pdf')}
            disabled={exporting !== null}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-60"
          >
            {exporting === 'pdf' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
            {exporting === 'pdf' ? 'Exporting...' : 'Export PDF'}
          </button>
        </div>
      </div>

      {statement.right ? (
        <div className="grid lg:grid-cols-2 lg:divide-x lg:divide-slate-200">
          <StatementTable lines={statement.left} columns={statement.columns} firstHeader="Assets" />
          <StatementTable lines={statement.right} columns={statement.columns} firstHeader="Liabilities & equity" />
        </div>
      ) : (
        <StatementTable lines={statement.left} columns={statement.columns} firstHeader="Particulars" />
      )}

      <p className="border-t border-slate-200 px-5 py-3 text-xs text-slate-500">
        Amounts in LKR; negative amounts in brackets. Retained earnings and current year profit are calculated from Income and
        Expense accounts, with the financial year starting {financeDate(report.financial_year_start)}. Current / non-current
        split is taken from the account type name (e.g. “Motor Vehicles”, “Long-term Loans” are non-current).
      </p>
    </section>
  );
}

function StatementTable({ lines, columns, firstHeader }: { lines: Line[]; columns: Column[]; firstHeader: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[22rem] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
            <th className="px-4 py-2.5 text-left">{firstHeader}</th>
            {columns.map((column) => (
              <th key={column.label} className="whitespace-nowrap px-4 py-2.5 text-right">{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            if (line.kind === 'spacer') {
              return <tr key={index} aria-hidden><td colSpan={columns.length + 1} className="h-3" /></tr>;
            }
            const spanAll = line.kind === 'heading' || line.values.length === 0;
            return (
              <tr key={index} className={ROW_CLASS[line.kind]}>
                <td
                  colSpan={spanAll ? columns.length + 1 : 1}
                  className="px-4 py-1.5"
                  style={{ paddingLeft: `${16 + line.indent * 18}px` }}
                >
                  {line.code ? (
                    <Link href={`/dashboard/chart-of-accounts/${encodeURIComponent(line.code)}`} className="group inline-flex gap-2 hover:text-indigo-700">
                      <span className="font-mono text-xs text-indigo-600 group-hover:underline">{line.code}</span>
                      <span>{line.label}</span>
                    </Link>
                  ) : (
                    line.label
                  )}
                </td>
                {!spanAll &&
                  line.values.map((value, column) => (
                    <td key={column} className="whitespace-nowrap px-4 py-1.5 text-right tabular-nums">
                      {formatValue(value, columns[column].kind)}
                    </td>
                  ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Exports ───

function exportFileName() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `balance-sheet-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

const BOLD_KINDS: LineKind[] = ['heading', 'group', 'subtotal', 'total', 'grand'];

async function exportXlsx(statement: Statement, subtitle: string) {
  const excelModule = await import('exceljs');
  const ExcelJS = ('default' in excelModule ? excelModule.default : excelModule) as typeof import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Balance Sheet');

  sheet.addRow(['Balance Sheet']).font = { bold: true, size: 14 };
  sheet.addRow([subtitle]).font = { size: 9, color: { argb: 'FF64748B' } };
  sheet.addRow([]);

  // Each side takes (1 label + n value) columns; the account form adds a gap column between sides.
  const sides = statement.right ? [statement.left, statement.right] : [statement.left];
  const width = statement.columns.length + 1;
  const headers = statement.right ? ['Assets', 'Liabilities & equity'] : ['Particulars'];
  const header = sheet.addRow(sides.flatMap((_, side) => [
    ...(side > 0 ? [''] : []),
    headers[side],
    ...statement.columns.map((column) => column.label),
  ]));
  header.font = { bold: true, color: { argb: 'FF334155' } };
  sheet.views = [{ state: 'frozen', ySplit: header.number }];

  const rowCount = Math.max(...sides.map((lines) => lines.length));
  for (let index = 0; index < rowCount; index++) {
    const row = sheet.addRow([]);
    sides.forEach((lines, side) => {
      const line = lines[index];
      if (!line || line.kind === 'spacer') return;
      const offset = side * (width + 1) + 1;
      const labelCell = row.getCell(offset);
      labelCell.value = lineLabel(line);
      labelCell.alignment = { indent: line.indent * 2 };
      if (BOLD_KINDS.includes(line.kind)) labelCell.font = { bold: true };
      line.values.forEach((value, column) => {
        if (value === null) return;
        const cell = row.getCell(offset + column + 1);
        const percent = statement.columns[column].kind === 'percent';
        cell.value = percent ? value / 100 : value;
        cell.numFmt = percent ? '0.0%;(0.0%)' : '#,##0.00;(#,##0.00);"-"';
        if (BOLD_KINDS.includes(line.kind)) cell.font = { bold: true };
        if (line.kind === 'grand') cell.border = { top: { style: 'thin' }, bottom: { style: 'double' } };
        else if (line.kind === 'total' || line.kind === 'subtotal') cell.border = { top: { style: 'thin' } };
      });
    });
  }

  sides.forEach((_, side) => {
    const offset = side * (width + 1) + 1;
    sheet.getColumn(offset).width = 46;
    statement.columns.forEach((_, column) => {
      sheet.getColumn(offset + column + 1).width = 18;
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${exportFileName()}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function exportPdf(statement: Statement, subtitle: string) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const landscape = Boolean(statement.right) || statement.columns.length > 2;
  const pdf = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();

  pdf.setProperties({ title: 'Balance Sheet', subject: subtitle });
  pdf.setFontSize(16);
  pdf.text('Balance Sheet', 40, 40);
  pdf.setFontSize(10);
  pdf.setTextColor(71, 85, 105);
  pdf.text(subtitle, 40, 58);
  pdf.setTextColor(15, 23, 42);

  const sides = statement.right
    ? [
        { lines: statement.left, header: 'Assets', margin: { left: 40, right: pageWidth / 2 + 8 } },
        { lines: statement.right, header: 'Liabilities & equity', margin: { left: pageWidth / 2 + 8, right: 40 } },
      ]
    : [{ lines: statement.left, header: 'Particulars', margin: { left: 40, right: 40 } }];

  for (const side of sides) {
    const lines = side.lines.filter((line) => line.kind !== 'spacer');
    autoTable(pdf, {
      startY: 76,
      margin: { ...side.margin, top: 40, bottom: 40 },
      head: [[side.header, ...statement.columns.map((column) => column.label)]],
      body: lines.map((line) => [
        `${'    '.repeat(line.indent)}${lineLabel(line)}`,
        ...statement.columns.map((column, index) => formatValue(line.values[index] ?? null, column.kind)),
      ]),
      theme: 'plain',
      styles: { fontSize: 8, cellPadding: 3 },
      headStyles: { fillColor: [248, 250, 252], textColor: [71, 85, 105], fontStyle: 'bold' },
      columnStyles: Object.fromEntries(statement.columns.map((_, index) => [index + 1, { halign: 'right' as const }])),
      didParseCell: (data) => {
        if (data.section !== 'body') return;
        const line = lines[data.row.index];
        if (BOLD_KINDS.includes(line.kind)) data.cell.styles.fontStyle = 'bold';
        if (line.kind === 'heading') data.cell.styles.textColor = [67, 56, 202];
        if (line.kind === 'grand') data.cell.styles.fillColor = [238, 242, 255];
        if (line.kind === 'total') data.cell.styles.fillColor = [248, 250, 252];
      },
      didDrawPage: () => {
        const pageHeight = pdf.internal.pageSize.getHeight();
        pdf.setFontSize(9);
        pdf.setTextColor(100, 116, 139);
        pdf.text(`Generated ${new Date().toLocaleString('en-LK')}`, 40, pageHeight - 18);
        pdf.text(`Page ${pdf.getCurrentPageInfo().pageNumber}`, pageWidth - 70, pageHeight - 18);
        pdf.setTextColor(15, 23, 42);
      },
    });
    // The account form's right side starts back on the first page, beside the assets.
    if (statement.right) pdf.setPage(1);
  }

  pdf.save(`${exportFileName()}.pdf`);
}
