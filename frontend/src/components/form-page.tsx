'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';

const LEAVE_CONFIRM = {
  title: 'Leave without saving?',
  message: 'The details entered on this form have not been saved and will be lost.',
  confirmLabel: 'Leave',
  cancelLabel: 'Keep editing',
  tone: 'warning',
} as const;

/**
 * Asks before a form page with unsaved changes is left: closing / reloading the tab, any link in the
 * app (e.g. the sidebar), and the returned `leave`, used by the Back and Cancel buttons.
 */
export function useLeaveGuard(dirty: boolean, backHref: string, saving = false) {
  const router = useRouter();
  const confirm = useConfirm();

  useEffect(() => {
    if (!dirty) return;

    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const onClick = async (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return; // Leaves the app: the browser's own warning covers it.
      event.preventDefault();
      event.stopPropagation();
      if (saving) return;
      if (await confirm(LEAVE_CONFIRM)) router.push(`${url.pathname}${url.search}${url.hash}`);
    };

    window.addEventListener('beforeunload', warn);
    // Capture phase so this runs before the link's own navigation.
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, saving, confirm, router]);

  return useCallback(async () => {
    if (saving) return;
    if (dirty && !(await confirm(LEAVE_CONFIRM))) return;
    router.push(backHref);
  }, [dirty, saving, confirm, router, backHref]);
}

/**
 * A large entry form shown as a page instead of a popup: slim header with Back, and compact controls
 * (.form-page in globals.css, read by invoice-form-ui). On large screens it fills the screen exactly (see
 * FORM_PAGE_ROUTE in app-shell), so the page itself never scrolls; put the fields in FormPageBody.
 * Lay them out with `@…/form:` and `@…/main:` container classes, since the room available depends on
 * the sidebar and not only on the screen.
 */
export function FormPage({
  title,
  description,
  icon: Icon,
  onBack,
  actions,
  dense = false,
  children,
}: {
  title: string;
  description?: string;
  icon: LucideIcon;
  onBack: () => void;
  /** Shown at the right of the title, e.g. the document date. */
  actions?: React.ReactNode;
  /** For longer forms: tighter spacing, so they still fit the screen. */
  dense?: boolean;
  children: React.ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bodyRef.current
      ?.querySelector<HTMLElement>('input:not([disabled]):not([readonly]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [aria-haspopup]:not([disabled])')
      ?.focus({ preventScroll: true });
  }, []);

  return (
    <div className={`form-page @container/form ${dense ? 'form-page-dense' : ''} lg:flex lg:min-h-0 lg:flex-1 lg:flex-col`}>
      <header className="mb-[var(--panel-gap)] flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 lg:min-h-11 lg:flex-nowrap lg:pr-64">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
        <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-100 sm:flex">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold leading-tight text-slate-950">{title}</h1>
          {description && <p className="truncate text-xs text-slate-500" title={description}>{description}</p>}
        </div>
        {actions && <div className="ml-auto">{actions}</div>}
      </header>
      <div ref={bodyRef} className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">{children}</div>
    </div>
  );
}

/** Classes for the <form> inside a FormPage: messages and FormPageBody stacked to the page height. */
export const formPageFormClass = 'space-y-[var(--panel-gap)] lg:flex lg:min-h-0 lg:flex-1 lg:flex-col';

/** The panels, with the summary and the Cancel / Post `actions` under it beside them when there is room. Scrolls inside itself only if the screen is too short. */
export function FormPageBody({ summary, actions, children }: { summary: React.ReactNode; actions: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-[var(--panel-gap)] lg:min-h-0 lg:flex-1 lg:overflow-y-auto @5xl/form:grid-cols-[minmax(0,1fr)_300px] @5xl/form:grid-rows-[minmax(0,1fr)] @5xl/form:overflow-hidden @7xl/form:grid-cols-[minmax(0,1fr)_340px]">
      <div className="@container/main flex min-w-0 flex-col gap-[var(--panel-gap)] @5xl/form:min-h-0 @5xl/form:overflow-y-auto">{children}</div>
      {/* The space left under it is for the help robot's head. */}
      <div className="flex min-w-0 flex-col gap-[var(--panel-gap)] self-start @5xl/form:max-h-[calc(100%-3.75rem)]">
        {summary}
        {actions}
      </div>
    </div>
  );
}
