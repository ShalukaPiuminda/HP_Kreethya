'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Building2, Check, ChevronDown, Layers, Loader2, Search } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { getApiErrorMessage } from '@/lib/api';
import { useBranchScope } from '@/lib/branch-scope';

interface BranchOption {
  bccode: string;
  name: string;
}

/** Above this many branches the dropdown gets a search box. */
const SEARCH_FROM = 6;

/**
 * Branch pill: icon, branch name and code. With several branches it opens a dropdown to switch.
 * Keyboard: Enter/Space/ArrowDown opens, arrows move, Enter picks, Escape closes.
 */
export function BranchPicker({
  current,
  branches,
  switching,
  onChange,
  compact = false,
}: {
  current: string | undefined;
  branches: BranchOption[];
  switching: boolean;
  onChange: (bc: string) => void;
  /** Smaller pill without the name, for the mobile top bar. */
  compact?: boolean;
}) {
  const currentName = branches.find((branch) => branch.bccode === current)?.name ?? current ?? '';
  const canSwitch = branches.length > 1;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return branches;
    return branches.filter(
      (branch) => branch.name.toLowerCase().includes(term) || branch.bccode.toLowerCase().includes(term)
    );
  }, [branches, query]);

  const openMenu = () => {
    if (!canSwitch || switching) return;
    setQuery('');
    setActive(Math.max(0, branches.findIndex((branch) => branch.bccode === current)));
    setOpen(true);
  };
  const closeMenu = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };
  const pick = (bc: string) => {
    closeMenu();
    if (bc !== current) onChange(bc);
  };

  // Close when clicking anywhere else.
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  // Focus the search box (or the list) once the menu is open; keep the active row in view.
  useEffect(() => {
    if (!open) return;
    (searchRef.current ?? listRef.current)?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const onMenuKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(visible.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const branch = visible[active];
      if (branch) pick(branch.bccode);
    } else if (event.key === 'Tab') {
      closeMenu(false);
    }
  };

  const pillClass = `group inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border bg-white/95 py-1 pl-1 text-left shadow-sm shadow-slate-900/5 backdrop-blur transition ${
    compact ? 'pr-2' : 'pr-3'
  } ${
    open
      ? 'border-indigo-400 ring-2 ring-indigo-100'
      : canSwitch
      ? 'border-slate-200/80 hover:border-indigo-300 hover:shadow-md focus-visible:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-100'
      : 'border-slate-200/80'
  }`;

  const pillContent = (
    <>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm">
        {switching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Building2 className="h-3.5 w-3.5" strokeWidth={2} />}
      </span>
      {!compact && (
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            {switching ? 'Switching…' : 'Branch'}
          </span>
          <span className="truncate text-sm font-semibold text-slate-900">{currentName}</span>
        </span>
      )}
      <span className="shrink-0 rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-700">
        {current}
      </span>
      {canSwitch && (
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-indigo-500 ${open ? 'rotate-180 text-indigo-500' : ''}`}
        />
      )}
    </>
  );

  if (!canSwitch) {
    return (
      <div title="Working branch" className={pillClass}>
        {pillContent}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative min-w-0 max-w-full">
      <button
        ref={buttonRef}
        type="button"
        title="Switch branch"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={switching}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            openMenu();
          }
        }}
        className={`${pillClass} disabled:cursor-wait`}
      >
        {pillContent}
      </button>

      {open && (
        <div
          className="branch-menu absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] origin-top-right overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15 ring-1 ring-slate-900/5"
          onKeyDown={onMenuKey}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-indigo-50 via-white to-violet-50 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900">Switch branch</p>
              <p className="text-xs text-slate-500">
                {branches.length} branches · the app reloads in the one you pick
              </p>
            </div>
          </div>

          {branches.length > SEARCH_FROM && (
            <div className="border-b border-slate-100 p-2">
              <label className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-inset ring-slate-200 focus-within:bg-white focus-within:ring-indigo-300">
                <Search className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="sr-only">Find a branch</span>
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  placeholder="Find a branch…"
                  className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
                  aria-controls={listId}
                  aria-activedescendant={visible[active] ? `${listId}-${visible[active].bccode}` : undefined}
                />
              </label>
            </div>
          )}

          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label="Branches"
            aria-activedescendant={visible[active] ? `${listId}-${visible[active].bccode}` : undefined}
            className="max-h-72 overflow-y-auto p-1.5 focus:outline-none"
          >
            {visible.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-slate-400">No branch matches “{query}”.</li>
            )}
            {visible.map((branch, index) => {
              const selected = branch.bccode === current;
              const highlighted = index === active;
              return (
                <li
                  key={branch.bccode}
                  id={`${listId}-${branch.bccode}`}
                  data-index={index}
                  role="option"
                  aria-selected={selected}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => pick(branch.bccode)}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition ${
                    highlighted ? 'bg-slate-50' : ''
                  } ${selected ? 'bg-indigo-50/80' : ''}`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-mono text-[11px] font-bold ${
                      selected
                        ? 'bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {branch.bccode.slice(0, 4)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm ${selected ? 'font-semibold text-indigo-700' : 'font-medium text-slate-800'}`}>
                      {branch.name}
                    </span>
                    <span className="block text-xs text-slate-400">
                      {selected ? 'Current branch' : `Code ${branch.bccode}`}
                    </span>
                  </span>
                  {selected && (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Switching state shared by every place that offers a branch picker. */
export function useBranchSwitch() {
  const { user, switchBranch } = useAuth();
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const change = async (bc: string) => {
    setError(null);
    setSwitching(bc);
    try {
      await switchBranch(bc);
    } catch (caught: unknown) {
      setError(getApiErrorMessage(caught, 'Could not switch branch.'));
      setSwitching(null);
    }
  };

  return { current: user?.BC, branches: user?.branches ?? [], switching, error, change };
}

/**
 * Screens that follow the "Viewing" choice: the dashboard, report pages, account ledgers and the
 * invoice, HP, payment and credit-customer lists. Elsewhere the picker is hidden, because those
 * screens always show the working branch.
 */
const BRANCH_SCOPE_ROUTES: RegExp[] = [
  /^\/dashboard\/?$/,
  /^\/dashboard\/reports\/[^/]+/,
  /^\/dashboard\/chart-of-accounts\/[^/]+/,
  /^\/dashboard\/(sales|hire-purchase|customer-payments|credit-customers)\/?$/,
  /^\/dashboard\/opening-balances\/hp\/?$/,
];

export function pageUsesBranchScope(pathname: string | null): boolean {
  return !!pathname && BRANCH_SCOPE_ROUTES.some((route) => route.test(pathname));
}

/** The branch pill at the top right of the page (and inside the dashboard sky). */
export function BranchBar() {
  const { current, branches, switching, error, change } = useBranchSwitch();
  const showScope = pageUsesBranchScope(usePathname());

  return (
    <div className="flex items-center justify-end gap-3">
      {error && <p className="rounded-full bg-rose-50 px-3 py-1 text-xs font-medium text-rose-600 ring-1 ring-rose-100">{error}</p>}
      {/* Managers: which branches reports, dashboards, statements and lists show (read only). */}
      {showScope && <BranchScopePicker />}
      {/* Small screens have the branch pill in the top bar already. */}
      <div className="hidden lg:block">
        <BranchPicker current={current} branches={branches} switching={switching !== null} onChange={(bc) => void change(bc)} />
      </div>
    </div>
  );
}

/**
 * "Viewing" picker for read-only screens: this branch, all branches, or chosen ones.
 * Hidden unless the user has the All-branch View permission and more than one branch.
 */
export function BranchScopePicker({ className = '' }: { className?: string }) {
  const scope = useBranchScope();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  if (!scope.enabled) return null;

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };
  const toggle = (code: string) => {
    const set = new Set(scope.codes);
    if (set.has(code)) set.delete(code);
    else set.add(code);
    scope.setSelection(set.size === 0 ? 'current' : Array.from(set));
  };
  const optionClass = (selected: boolean) =>
    `flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50 ${selected ? 'bg-indigo-50/80' : ''}`;
  const tick = (selected: boolean, round = false) => (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center border transition ${round ? 'rounded-full' : 'rounded-md'} ${
        selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white'
      }`}
    >
      {selected && <Check className="h-3 w-3" strokeWidth={3} />}
    </span>
  );

  return (
    <div ref={rootRef} className={`relative min-w-0 max-w-full ${className}`} onKeyDown={(event) => event.key === 'Escape' && open && close()}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((value) => !value)}
        title="Choose which branches this screen shows"
        className={`group inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border bg-white/95 py-1 pl-1 pr-3 text-left shadow-sm shadow-slate-900/5 backdrop-blur transition ${
          open
            ? 'border-indigo-400 ring-2 ring-indigo-100'
            : 'border-slate-200/80 hover:border-indigo-300 hover:shadow-md focus-visible:border-indigo-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-100'
        }`}
      >
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white shadow-sm ${
            scope.isMulti ? 'bg-gradient-to-br from-amber-500 to-orange-500' : 'bg-gradient-to-br from-slate-400 to-slate-500'
          }`}
        >
          <Layers className="h-3.5 w-3.5" strokeWidth={2} />
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Viewing</span>
          <span className="truncate text-sm font-semibold text-slate-900">{scope.label}</span>
        </span>
        {scope.isMulti && (
          <span className="shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">
            {scope.codes.length} · read only
          </span>
        )}
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-indigo-500 ${open ? 'rotate-180 text-indigo-500' : ''}`} />
      </button>

      {open && (
        <div
          id={listId}
          className="branch-menu absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] origin-top-right overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15 ring-1 ring-slate-900/5"
        >
          <div className="border-b border-slate-100 bg-gradient-to-r from-amber-50 via-white to-indigo-50 px-4 py-3">
            <p className="text-sm font-semibold text-slate-900">Show figures for</p>
            <p className="text-xs text-slate-500">Combine branches on reports, dashboards and lists. Work is still done in your working branch.</p>
          </div>
          <div className="space-y-0.5 p-1.5">
            <button type="button" className={optionClass(scope.value === 'current')} onClick={() => { scope.setSelection('current'); close(); }}>
              {tick(scope.value === 'current', true)}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-800">This branch</span>
                <span className="block text-xs text-slate-400">{scope.branchName(scope.current)} ({scope.current})</span>
              </span>
            </button>
            <button type="button" className={optionClass(scope.value === 'all')} onClick={() => { scope.setSelection('all'); close(); }}>
              {tick(scope.value === 'all', true)}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-800">All branches</span>
                <span className="block text-xs text-slate-400">{scope.branches.length} branches combined</span>
              </span>
            </button>
          </div>
          <div className="border-t border-slate-100 p-1.5">
            <p className="px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Or pick branches</p>
            <ul className="max-h-64 overflow-y-auto" aria-label="Branches">
              {scope.branches.map((branch) => {
                const selected = Array.isArray(scope.value) && scope.value.includes(branch.bccode);
                return (
                  <li key={branch.bccode}>
                    <button type="button" role="checkbox" aria-checked={selected} className={optionClass(selected)} onClick={() => toggle(branch.bccode)}>
                      {tick(selected)}
                      <span className="min-w-0 flex-1 truncate text-sm text-slate-800">{branch.name}</span>
                      <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">{branch.bccode}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/** Small chip for rows that belong to another branch in a combined list. */
export function BranchBadge({ code }: { code: string | null | undefined }) {
  const scope = useBranchScope();
  if (!code || !scope.isMulti) return null;
  return (
    <span
      title={scope.branchName(code)}
      className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
        code === scope.current ? 'bg-indigo-50 text-indigo-700' : 'bg-amber-50 text-amber-700'
      }`}
    >
      {code}
    </span>
  );
}
