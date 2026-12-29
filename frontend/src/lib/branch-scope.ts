'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/auth-context';

/**
 * Which branches the read-only screens (reports, dashboard, statements, lists) show.
 * 'current' = the active branch (the default), 'all' = every branch the user may use,
 * or a chosen list of branch codes. Kept for the browser tab (sessionStorage), so it
 * follows the user from the dashboard to the reports; `?branches=` in the URL sets it too.
 * The backend checks the permission and the branches again (App\Support\BranchScope).
 */
export type BranchSelection = 'current' | 'all' | string[];

const STORAGE_KEY = 'branch-scope';
const listeners = new Set<() => void>();
let selection: BranchSelection = 'current';
let initialised = false;

function parse(raw: string | null): BranchSelection {
  if (!raw || raw === 'current') return 'current';
  if (raw === 'all') return 'all';
  const codes = raw.split(',').map((code) => code.trim()).filter(Boolean);
  return codes.length > 0 ? Array.from(new Set(codes)).sort() : 'current';
}

function serialise(value: BranchSelection): string {
  return Array.isArray(value) ? value.join(',') : value;
}

function initialise() {
  if (initialised || typeof window === 'undefined') return;
  initialised = true;
  const fromUrl = new URLSearchParams(window.location.search).get('branches');
  selection = parse(fromUrl ?? window.sessionStorage.getItem(STORAGE_KEY));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): string {
  initialise();
  return serialise(selection);
}

function setSelection(next: BranchSelection) {
  selection = Array.isArray(next) ? (next.length > 0 ? Array.from(new Set(next)).sort() : 'current') : next;
  window.sessionStorage.setItem(STORAGE_KEY, serialise(selection));
  listeners.forEach((listener) => listener());
}

export function useBranchScope() {
  const { user } = useAuth();
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => 'current');
  const branches = useMemo(() => user?.branches ?? [], [user?.branches]);
  const current = user?.BC ?? '';
  const enabled = Boolean(user?.can_view_all_branches) && branches.length > 1;

  // Only branches the user may still use; without the permission it is always the active branch.
  const value = useMemo<BranchSelection>(() => {
    if (!enabled) return 'current';
    const parsed = parse(raw);
    if (!Array.isArray(parsed)) return parsed;
    const allowed = parsed.filter((code) => branches.some((branch) => branch.bccode === code));
    if (allowed.length === 0 || (allowed.length === 1 && allowed[0] === current)) return 'current';
    return allowed.length === branches.length ? 'all' : allowed;
  }, [branches, current, enabled, raw]);

  /** Branch codes the screen shows. */
  const codes = useMemo(
    () => (value === 'current' ? [current] : value === 'all' ? branches.map((branch) => branch.bccode) : value),
    [branches, current, value]
  );

  /** The `branches` query value, or '' for the active branch only. */
  const param = value === 'current' ? '' : serialise(value);

  /** Adds `branches=` to an API path when more than the active branch is picked. */
  const withBranches = useCallback(
    (path: string) => {
      if (!param) return path;
      const separator = path.includes('?') ? '&' : '?';
      return `${path}${separator}branches=${encodeURIComponent(param)}`;
    },
    [param]
  );

  const names = useMemo(() => new Map(branches.map((branch) => [branch.bccode, branch.name])), [branches]);
  const label =
    value === 'current'
      ? names.get(current) ?? current
      : value === 'all'
        ? 'All branches'
        : value.map((code) => names.get(code) ?? code).join(', ');

  return {
    enabled,
    value,
    codes,
    isMulti: codes.length > 1 || (codes.length === 1 && codes[0] !== current),
    param,
    label,
    branches,
    current,
    branchName: (code: string) => names.get(code) ?? code,
    setSelection,
    withBranches,
  };
}
