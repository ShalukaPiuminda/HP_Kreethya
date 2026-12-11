'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Clock3,
  CornerDownLeft,
  FileText,
  HandCoins,
  LayoutGrid,
  Loader2,
  Package,
  ReceiptText,
  RotateCcw,
  ScanSearch,
  ScrollText,
  Search,
  Truck,
  UserRoundCheck,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { api, getApiErrorMessage } from '@/lib/api';
import { announceUrlQuery } from '@/lib/url-query';
import { usePopupKeyboard } from '@/lib/use-popup-keyboard';

/** A screen the user may open, taken from the sidebar (already filtered by permission). */
export interface SearchablePage {
  label: string;
  href: string;
  group: string;
  icon: LucideIcon;
}

interface SearchResultItem {
  id: number | string;
  title: string;
  subtitle: string;
  href: string;
  badge?: string | null;
}

interface SearchResultGroup {
  key: string;
  label: string;
  module: string;
  items: SearchResultItem[];
}

interface PaletteEntry extends SearchResultItem {
  key: string;
  icon: LucideIcon;
  kind: string;
}

const MIN_QUERY = 2;
const DEBOUNCE_MS = 250;
const RECENT_KEY = 'global-search:recent';
const RECENT_LIMIT = 6;
const PAGE_LIMIT = 6;
const OPEN_EVENT = 'app:open-global-search';

const GROUP_ICONS: Record<string, LucideIcon> = {
  customers: UsersRound,
  guarantors: UserRoundCheck,
  suppliers: Truck,
  hire_purchase: ScrollText,
  sales: ReceiptText,
  customer_payments: HandCoins,
  sales_returns: RotateCcw,
  purchases: FileText,
  purchase_returns: RotateCcw,
  items: Package,
  serials: ScanSearch,
};

function readRecent(): PaletteEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? (JSON.parse(raw) as Omit<PaletteEntry, 'icon'>[]) : [];
    return Array.isArray(parsed)
      ? parsed.slice(0, RECENT_LIMIT).map((entry) => ({ ...entry, icon: Clock3, key: `recent:${entry.href}` }))
      : [];
  } catch {
    return [];
  }
}

function saveRecent(entry: PaletteEntry) {
  try {
    const stored = readRecent()
      .filter((item) => item.href !== entry.href)
      .map((item) => ({ id: item.id, title: item.title, subtitle: item.subtitle, href: item.href, kind: item.kind }));
    const next = [{ id: entry.id, title: entry.title, subtitle: entry.subtitle, href: entry.href, kind: entry.kind }, ...stored];
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_LIMIT)));
  } catch {
    // Storage blocked (private window etc.): recent searches are a convenience only.
  }
}

function matchPages(pages: SearchablePage[], query: string): PaletteEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  return pages
    .filter((page) => {
      const haystack = `${page.label} ${page.group}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(words[0])) - Number(!b.label.toLowerCase().startsWith(words[0])))
    .slice(0, PAGE_LIMIT)
    .map((page) => ({
      key: `page:${page.href}`,
      id: page.href,
      title: page.label,
      subtitle: page.group,
      href: page.href,
      icon: page.icon,
      kind: 'Page',
    }));
}

/** Opens the palette from anywhere (e.g. a button outside the shell). */
export function openGlobalSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function isTypingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement
    && (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

/** Ctrl+K / Cmd+K anywhere, or "/" when not typing in a field, opens the palette. */
function useOpenShortcut(open: () => void) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const isModK = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
      const isSlash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTypingTarget(event.target)
        && !document.querySelector('[role="dialog"][aria-modal="true"]');
      if (!isModK && !isSlash) return;
      event.preventDefault();
      open();
    }

    document.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, [open]);
}

function useShortcutLabel() {
  const [label, setLabel] = useState('Ctrl K');
  useEffect(() => {
    if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
      const timer = window.setTimeout(() => setLabel('⌘K'), 0);
      return () => window.clearTimeout(timer);
    }
  }, []);
  return label;
}

/** Sidebar / header button that looks like a search box. */
export function GlobalSearchTrigger({ collapsed = false, compact = false }: { collapsed?: boolean; compact?: boolean }) {
  const shortcut = useShortcutLabel();

  if (collapsed || compact) {
    return (
      <button
        type="button"
        onClick={openGlobalSearch}
        title={`Search (${shortcut})`}
        aria-label="Search everything"
        className={`flex items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 ${
          compact ? 'border border-slate-200 p-2 shadow-sm' : 'mx-auto h-10 w-10'
        }`}
      >
        <Search className={compact ? 'h-5 w-5' : 'h-[18px] w-[18px]'} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={openGlobalSearch}
      aria-label="Search everything"
      className="flex w-full items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm text-slate-400 transition hover:border-slate-300 hover:bg-white hover:text-slate-600"
    >
      <Search className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Search anything…</span>
      <kbd className="shrink-0 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-500">
        {shortcut}
      </kbd>
    </button>
  );
}

/** Mount once (in the app shell). Renders nothing until opened. */
export function GlobalSearch({ pages }: { pages: SearchablePage[] }) {
  const [open, setOpen] = useState(false);
  const openPalette = useCallback(() => setOpen(true), []);
  useOpenShortcut(openPalette);

  if (!open) return null;
  return <GlobalSearchPalette pages={pages} onClose={() => setOpen(false)} />;
}

function GlobalSearchPalette({ pages, onClose }: { pages: SearchablePage[]; onClose: () => void }) {
  const router = useRouter();
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);
  usePopupKeyboard(panelRef, onClose);

  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState<SearchResultGroup[]>([]);
  const [searchedFor, setSearchedFor] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recent] = useState<PaletteEntry[]>(() => (typeof window === 'undefined' ? [] : readRecent()));

  const trimmed = query.trim();

  useEffect(() => {
    const id = ++requestId.current;
    if (trimmed.length < MIN_QUERY) {
      const timer = window.setTimeout(() => {
        if (id !== requestId.current) return;
        setGroups([]);
        setSearchedFor('');
        setLoading(false);
        setError(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await api.get<{ groups: SearchResultGroup[] }>(`/v1/search?q=${encodeURIComponent(trimmed)}`);
        if (id !== requestId.current) return; // A newer keystroke already started another search.
        setGroups(response.data?.groups ?? []);
        setSearchedFor(trimmed);
      } catch (requestError) {
        if (id !== requestId.current) return;
        setGroups([]);
        setError(getApiErrorMessage(requestError, 'Search is unavailable right now.'));
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const sections = useMemo(() => {
    if (!trimmed) {
      return recent.length ? [{ key: 'recent', label: 'Recent', entries: recent }] : [];
    }

    const result: { key: string; label: string; entries: PaletteEntry[] }[] = [];
    const pageEntries = matchPages(pages, trimmed);
    if (pageEntries.length) result.push({ key: 'pages', label: 'Pages', entries: pageEntries });

    for (const group of groups) {
      result.push({
        key: group.key,
        label: group.label,
        entries: group.items.map((item) => ({
          ...item,
          key: `${group.key}:${item.id}`,
          icon: GROUP_ICONS[group.key] ?? LayoutGrid,
          kind: group.label,
        })),
      });
    }
    return result;
  }, [groups, pages, recent, trimmed]);

  const flat = useMemo(() => sections.flatMap((section) => section.entries), [sections]);
  const safeIndex = flat.length ? Math.min(activeIndex, flat.length - 1) : 0;

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${safeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [safeIndex]);

  const choose = (entry: PaletteEntry) => {
    if (entry.kind !== 'Page') saveRecent(entry);
    onClose();
    announceUrlQuery(entry.href);
    router.push(entry.href);
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(flat.length ? (safeIndex + 1) % flat.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(flat.length ? (safeIndex - 1 + flat.length) % flat.length : 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const entry = flat[safeIndex];
      if (entry) choose(entry);
    }
  };

  const waiting = trimmed.length >= MIN_QUERY && (loading || searchedFor !== trimmed);
  const nothingFound = trimmed.length >= MIN_QUERY && !waiting && !error && flat.length === 0;
  let index = -1;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-slate-950/55 p-4 pt-[10vh] backdrop-blur-sm print:hidden"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search everything"
        className="flex max-h-[75vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-slate-200"
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-5">
          {loading ? (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-indigo-500" />
          ) : (
            <Search className="h-5 w-5 shrink-0 text-slate-400" />
          )}
          <input
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Search customers, invoices, HP agreements, items, serials, pages…"
            aria-label="Search"
            aria-controls="global-search-results"
            aria-activedescendant={flat[safeIndex] ? `global-search-${safeIndex}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="h-14 min-w-0 flex-1 bg-transparent text-[15px] text-slate-900 outline-none placeholder:text-slate-400"
          />
          {query && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <kbd className="hidden shrink-0 rounded-md border border-slate-200 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-500 sm:inline">
            Esc
          </kbd>
        </div>

        <div ref={listRef} id="global-search-results" role="listbox" className="content-scrollbar min-h-0 flex-1 overflow-y-auto p-2">
          {sections.map((section) => (
            <div key={section.key} className="mb-1 last:mb-0">
              <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{section.label}</p>
              {section.entries.map((entry) => {
                index += 1;
                const current = index;
                const active = current === safeIndex;
                const Icon = entry.icon;
                return (
                  <button
                    key={entry.key}
                    id={`global-search-${current}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={active}
                    data-index={current}
                    onMouseMove={() => current !== safeIndex && setActiveIndex(current)}
                    onClick={() => choose(entry)}
                    className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                      active ? 'bg-indigo-50 text-indigo-950' : 'text-slate-700'
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${
                        active ? 'bg-white text-indigo-600 ring-indigo-100' : 'bg-slate-50 text-slate-500 ring-slate-200'
                      }`}
                    >
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{entry.title}</span>
                      {entry.subtitle && <span className="block truncate text-xs text-slate-500">{entry.subtitle}</span>}
                    </span>
                    {section.key === 'recent' && (
                      <span className="hidden shrink-0 text-[11px] text-slate-400 sm:inline">{entry.kind}</span>
                    )}
                    {entry.badge && (
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-slate-600">
                        {entry.badge.replace(/_/g, ' ')}
                      </span>
                    )}
                    {active ? (
                      <CornerDownLeft className="h-4 w-4 shrink-0 text-indigo-400" />
                    ) : (
                      <ArrowRight className="h-4 w-4 shrink-0 text-transparent" />
                    )}
                  </button>
                );
              })}
            </div>
          ))}

          {!trimmed && !recent.length && (
            <p className="px-4 py-8 text-center text-sm text-slate-500">
              Type a name, code, NIC, phone, invoice or agreement number, barcode or serial.
            </p>
          )}
          {trimmed.length > 0 && trimmed.length < MIN_QUERY && !flat.length && (
            <p className="px-4 py-8 text-center text-sm text-slate-500">Keep typing…</p>
          )}
          {waiting && !flat.length && <p className="px-4 py-8 text-center text-sm text-slate-500">Searching…</p>}
          {error && <p className="px-4 py-6 text-center text-sm text-rose-600">{error}</p>}
          {nothingFound && (
            <p className="px-4 py-8 text-center text-sm text-slate-500">
              No matches for <span className="font-semibold text-slate-700">“{trimmed}”</span> in this branch.
            </p>
          )}
        </div>

        <div className="hidden items-center gap-4 border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-[11px] text-slate-500 sm:flex">
          <span><kbd className="font-sans font-semibold">↑</kbd> <kbd className="font-sans font-semibold">↓</kbd> to move</span>
          <span><kbd className="font-sans font-semibold">Enter</kbd> to open</span>
          <span><kbd className="font-sans font-semibold">Esc</kbd> to close</span>
        </div>
      </div>
    </div>
  );
}
