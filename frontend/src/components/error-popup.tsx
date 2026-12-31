'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CircleX, X } from 'lucide-react';

type PopupContent = { owner: symbol; children: ReactNode; details?: string[] };
type ShownPopup = PopupContent & { id: number; leaving?: boolean };

const AUTO_HIDE_MS = 8000;
const AUTO_HIDE_WITH_DETAILS_MS = 15000;
/** Matches the error-popup-out animation in globals.css. */
const SLIDE_OUT_MS = 220;
/** Time a save handler gets to clear the old error before it is announced again. */
const REPEAT_CHECK_MS = 150;

let nextId = 0;
let publish: ((update: (current: ShownPopup | null) => ShownPopup | null) => void) | null = null;
/** The button behind the latest action, so pressing it again can repeat an unchanged error. */
let lastButton: HTMLButtonElement | null = null;

/** False when scrolled away, clipped by a scrolling form, or covered by another window. */
function isOnScreen(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return hit !== null && element.contains(hit);
}

/** Native validation stops the submit and shows its own message at the field. */
function isBlockedByBrowser(button: HTMLButtonElement) {
  return button.type === 'submit' && Boolean(button.form && !button.form.noValidate && button.form.matches(':invalid'));
}

/**
 * Repeats an inline error as a popup when the user cannot see the inline message,
 * e.g. it is at the top of a long form and they pressed Save at the bottom.
 */
export function useErrorPopup(
  messageRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  children: ReactNode,
  details?: string[],
) {
  const [owner] = useState(() => Symbol('error-popup'));
  const announcedText = useRef<string | null>(null);
  const showRef = useRef<() => void>(() => {});

  useEffect(() => {
    showRef.current = () => {
      const element = messageRef.current;
      if (!element || isOnScreen(element)) return;
      publish?.(() => ({ id: ++nextId, owner, children, details }));
    };

    // Runs every render because `children` may be new JSX each time; only new text is announced.
    const text = enabled ? (messageRef.current?.textContent ?? '') : null;
    if (text === announcedText.current) return;
    announcedText.current = text;
    if (text) window.requestAnimationFrame(() => showRef.current());
  });

  useEffect(() => {
    if (!enabled) return;
    const trigger = lastButton;
    let timer = 0;

    function onClick(event: MouseEvent) {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (!button || button !== trigger || isBlockedByBrowser(button)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // A confirmation window means the form passed its checks and the error is out of date.
        if (!document.querySelector('[role="alertdialog"]')) showRef.current();
      }, REPEAT_CHECK_MS);
    }

    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.clearTimeout(timer);
      announcedText.current = null;
      // The error was fixed or its form closed.
      publish?.((current) => (current?.owner === owner ? null : current));
    };
  }, [enabled, owner]);
}

/** Starts the slide-out; the host removes the popup once it has finished. */
function leave(popup: ShownPopup | null): ShownPopup | null {
  return popup && !popup.leaving ? { ...popup, leaving: true } : popup;
}

/** Shows the error popup in the bottom-right corner. Mount once near the root. */
export function ErrorPopupHost() {
  const [popup, setPopup] = useState<ShownPopup | null>(null);

  useEffect(() => {
    publish = (update) => setPopup((current) => update(current) ?? leave(current));
    function onClick(event: MouseEvent) {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button) lastButton = button;
    }
    document.addEventListener('click', onClick, true);
    return () => {
      publish = null;
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  useEffect(() => {
    if (!popup) return;
    const visibleMs = popup.details?.length ? AUTO_HIDE_WITH_DETAILS_MS : AUTO_HIDE_MS;
    const timer = window.setTimeout(
      () => setPopup(popup.leaving ? null : leave),
      popup.leaving ? SLIDE_OUT_MS : visibleMs,
    );
    return () => window.clearTimeout(timer);
  }, [popup]);

  if (!popup) return null;

  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[150] w-[22rem] max-w-[calc(100vw-2.5rem)] print:hidden">
      <div
        key={popup.id}
        role="alert"
        className={`pointer-events-auto flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xl ${
          popup.leaving ? 'error-popup-out' : 'error-popup-in'
        }`}
      >
        <CircleX className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-6 text-slate-950">Error</p>
          <div className="content-scrollbar mt-0.5 max-h-[40vh] overflow-y-auto break-words text-sm leading-5 text-slate-600">
            {popup.children}
            {popup.details && popup.details.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-5">
                {popup.details.map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setPopup(leave)}
          className="-mr-1 -mt-1 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close message"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
