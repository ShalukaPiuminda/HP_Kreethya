export type TargetMetric = 'sales' | 'hp' | 'collection';

export const TARGET_METRICS: { key: TargetMetric; label: string }[] = [
  { key: 'sales', label: 'Sales' },
  { key: 'hp', label: 'HP' },
  { key: 'collection', label: 'Collection' },
];

export const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export type TargetAmounts = Record<TargetMetric, number>;

export interface TargetSetup {
  bc: string;
  year: number;
  yearly: TargetAmounts;
  months: (TargetAmounts & { month: number })[];
  /** All money still owed by the branch's customers (credit sales + HP). */
  collection_receivable: { sales: number; hp: number; total: number };
  /** HP instalments due per month, used to pre-fill empty monthly Collection targets. */
  collection_due: { yearly: number; months: { month: number; amount: number }[] };
  branches: { bccode: string; name: string }[];
  updated_at: string | null;
}

export interface TargetPoint {
  target: number;
  achieved: number;
}

export interface TargetAchievement {
  year: number;
  bc: string;
  months: ({ month: number; label: string } & Record<TargetMetric, TargetPoint>)[];
  yearly: Record<TargetMetric, TargetPoint & { percent: number | null }>;
}

/** Years offered in the pickers: two back, one ahead of the current year. */
export function targetYears(current = new Date().getFullYear()) {
  return [current - 2, current - 1, current, current + 1];
}
