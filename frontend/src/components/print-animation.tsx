'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Printer, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PRINTER_SVG } from './print-animation-printer';
import { takePrintSnapshot, type PrintSnapshot } from '@/lib/print-snapshot';

/** How long an A4 sheet takes to feed out, in ms. Taller sheets take longer. */
const FEED_MS = 4600;
const FADE_MS = 200;
/** Longest wait for the snapshot (fonts, images) before the sheet starts moving. */
const LOAD_TIMEOUT_MS = 1200;
/** Tallest sheet shown for continuous rolls, as height / width. */
const MAX_ROLL_RATIO = 2.4;

type PrintFn = () => void;

let running: Promise<void> | null = null;
let startAnimation: ((done: () => void) => void) | null = null;
let nativePrint: PrintFn | null = null;
/** When our own print dialog last closed, so its afterprint event is not animated twice. */
let ownPrintClosedAt = -Infinity;

function play(): Promise<void> {
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!startAnimation || reduceMotion) return Promise.resolve();
  const start = startAnimation;
  running = new Promise<void>((resolve) => {
    start(() => {
      running = null;
      resolve();
    });
  });
  return running;
}

/**
 * Opens the browser's print dialog and, once it closes, plays the printer
 * animation with the real document on the sheet. The finished sheet stays on
 * screen with Print / Save PDF and Close buttons; resolves when it is closed. The browser does not say whether Print or Cancel was chosen,
 * so the animation plays after either.
 */
export function printWithAnimation(): Promise<void> {
  if (running) return running;
  const print = nativePrint ?? window.print.bind(window);
  print(); // Blocks until the print dialog closes.
  ownPrintClosedAt = performance.now();
  return play();
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Pages that exist only to print a document (invoice, receipt, delivery
 * order...). Closing the animation there returns to the page that opened it.
 * Barcode label pages are left out: they ask "Did the labels print OK?" after.
 */
const PRINT_ONLY_PAGES = [
  /\/print(\/|$)/,
  /\/delivery-order\/?$/,
  /\/installments\/receipt\//,
];

function isPrintOnlyPage(pathname: string): boolean {
  return PRINT_ONLY_PAGES.some((pattern) => pattern.test(pathname));
}

/** The module's main page, e.g. /dashboard/sales/12/print -> /dashboard/sales. */
function modulePage(pathname: string): string {
  const match = /^\/dashboard\/[^/]+/.exec(pathname);
  return match ? match[0] : '/dashboard';
}

/**
 * After Close on a print-only page, go back to where Print was clicked:
 * close the tab if the page was opened in a new one, otherwise go back.
 */
function returnToSource(router: ReturnType<typeof useRouter>) {
  const { pathname } = window.location;
  if (!isPrintOnlyPage(pathname)) return;

  const openedInNewTab = window.history.length <= 1 || window.opener !== null;
  if (openedInNewTab) {
    try {
      window.opener?.focus();
    } catch {
      // Opener from another origin: nothing to focus.
    }
    window.close();
    // The browser may refuse to close a tab it did not open by script.
    window.setTimeout(() => {
      if (!window.closed) router.replace(modulePage(pathname));
    }, 300);
    return;
  }

  // Opened in this tab from another page: go back to it.
  router.back();
}

/**
 * Mounted once in the root layout. Replaces window.print so every Print
 * button in the system plays the printer animation after the print dialog.
 * Prints started with Ctrl+P are animated through the afterprint event.
 */
export function PrintAnimation() {
  const [visible, setVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [complete, setComplete] = useState(false);
  const [snapshot, setSnapshot] = useState<PrintSnapshot | null>(null);
  /** Sheet height / width; for rolls it is measured once the snapshot loads. */
  const [ratio, setRatio] = useState(297 / 210);
  const [scale, setScale] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const percentRef = useRef<HTMLSpanElement>(null);
  const finishRef = useRef<(() => void) | null>(null);
  const loadedRef = useRef<((sheetRatio: number) => void) | null>(null);
  const skipRef = useRef<(() => void) | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const reprintRef = useRef<(() => void) | null>(null);
  const printButtonRef = useRef<HTMLButtonElement>(null);
  const timers = useRef<number[]>([]);
  const frame = useRef(0);
  const router = useRouter();


  useEffect(() => {
    nativePrint = window.print.bind(window);
    const patched = () => {
      void printWithAnimation();
    };
    window.print = patched;

    // Ctrl+P and the browser menu: animate after the dialog closes.
    const onAfterPrint = () => {
      window.setTimeout(() => {
        if (running || performance.now() - ownPrintClosedAt < 1500) return;
        void play();
      }, 0);
    };
    window.addEventListener('afterprint', onAfterPrint);

    startAnimation = (done) => {
      // Snapshot the page as printed, before the overlay is on screen.
      let shot: PrintSnapshot | null = null;
      try {
        shot = takePrintSnapshot();
      } catch {
        shot = null;
      }
      finishRef.current = done;
      setSnapshot(shot);
      setRatio(shot && shot.heightPx > 0 ? shot.heightPx / shot.widthPx : 297 / 210);
      setScale(0);
      setComplete(false);
      setLeaving(false);
      setVisible(true);
    };

    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      if (window.print === patched && nativePrint) window.print = nativePrint;
      startAnimation = null;
      nativePrint = null;
    };
  }, []);

  // Fit the real-size document onto the sheet.
  useEffect(() => {
    if (!visible || !snapshot) return;
    const page = pageRef.current;
    if (!page) return;
    const fit = () => setScale(page.clientWidth / snapshot.widthPx);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(page);
    return () => observer.disconnect();
  }, [visible, snapshot]);

  useEffect(() => {
    if (!visible) return;

    const clear = () => {
      cancelAnimationFrame(frame.current);
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };

    const finish = () => {
      clear();
      loadedRef.current = null;
      setLeaving(true);
      timers.current.push(
        window.setTimeout(() => {
          setVisible(false);
          setLeaving(false);
          setSnapshot(null);
          const done = finishRef.current;
          finishRef.current = null;
          done?.();
          returnToSource(router);
        }, FADE_MS)
      );
    };

    const paint = (position: number) => {
      const page = pageRef.current;
      if (page) page.style.transform = `translate3d(0, ${(position - 1) * 100}%, 0)`;
      if (shadeRef.current) shadeRef.current.style.opacity = String(Math.min(1, position * 12));
      if (percentRef.current) percentRef.current.textContent = `${Math.floor(position * 100)}%`;
    };

    let position = 0;
    let last = performance.now();
    let feedMs = FEED_MS;
    let started = false;
    paint(0);

    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      // Uneven pace, as if the sheet is fed line by line.
      const advance = (dt / feedMs) * (0.98 + 0.2 * Math.sin(position * 2 * Math.PI * 19));
      position = Math.min(1, position + advance);
      paint(position);
      if (position < 1) frame.current = requestAnimationFrame(tick);
      else setComplete(true);
    };

    const feed = (sheetRatio: number) => {
      if (started) return;
      started = true;
      loadedRef.current = null;
      feedMs = FEED_MS * clamp(sheetRatio / (297 / 210), 0.6, 1.5);
      last = performance.now();
      frame.current = requestAnimationFrame(tick);
    };

    // Skip ahead to the finished sheet.
    const jumpToEnd = () => {
      started = true;
      loadedRef.current = null;
      clear();
      position = 1;
      paint(1);
      setComplete(true);
    };

    // Print again from the finished screen, then feed the sheet out again.
    // The overlay is hidden in print media, so it never shows in the preview.
    const reprint = () => {
      (nativePrint ?? window.print.bind(window))();
      ownPrintClosedAt = performance.now();
      clear();
      position = 0;
      paint(0);
      setComplete(false);
      last = performance.now();
      frame.current = requestAnimationFrame(tick);
    };

    // Start once the snapshot has loaded, or after a short wait regardless.
    loadedRef.current = feed;
    timers.current.push(window.setTimeout(() => feed(297 / 210), snapshot ? LOAD_TIMEOUT_MS : 250));

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (position >= 1) finish();
      else jumpToEnd();
    };
    window.addEventListener('keydown', onKey);
    skipRef.current = jumpToEnd;
    closeRef.current = finish;
    reprintRef.current = reprint;

    return () => {
      clear();
      window.removeEventListener('keydown', onKey);
      skipRef.current = null;
      closeRef.current = null;
      reprintRef.current = null;
      loadedRef.current = null;
    };
    // The snapshot is set in the same update that shows the overlay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Put keyboard focus on Print / Save PDF once the sheet is out.
  useEffect(() => {
    if (complete) printButtonRef.current?.focus({ preventScroll: true });
  }, [complete]);

  const onSnapshotLoad = async () => {
    const iframe = frameRef.current;
    const doc = iframe?.contentDocument;
    if (!iframe || !doc || !snapshot) return;

    try {
      await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 600))]);
    } catch {
      // Fonts are cosmetic here.
    }

    // A continuous roll is as tall as its content: shrink the frame to measure it.
    if (snapshot.heightPx <= 0) iframe.style.height = '1px';
    const contentHeight = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
    let sheetRatio = ratio;
    let pages = 1;
    if (snapshot.heightPx > 0) {
      pages = Math.max(1, Math.ceil((contentHeight - 2) / snapshot.heightPx));
    } else {
      sheetRatio = clamp(contentHeight / snapshot.widthPx, 0.3, MAX_ROLL_RATIO);
      iframe.style.height = `${snapshot.widthPx * sheetRatio}px`;
      setRatio(sheetRatio);
    }

    const lcd = rootRef.current?.querySelector('#pa-lcd');
    if (lcd) lcd.textContent = String(Math.min(pages, 99)).padStart(2, '0');

    loadedRef.current?.(sheetRatio);
  };

  if (!visible) return null;

  // Sheet width next to the printer, relative to an A4 sheet.
  const sheetFraction = 0.55 * clamp((snapshot?.widthMm ?? 210) / 210, 0.3, 1.2);
  const sceneStyle = { '--pw': sheetFraction, '--ratio': ratio } as CSSProperties;
  const frameHeight = snapshot
    ? snapshot.heightPx > 0
      ? snapshot.heightPx
      : snapshot.widthPx * ratio
    : 0;

  return (
    <div
      ref={rootRef}
      className={`print-anim ${leaving ? 'is-leaving' : ''} ${complete ? 'is-complete' : 'is-running'}`}
      style={sceneStyle}
      role="dialog"
      aria-modal="true"
      aria-label="Print"
      onClick={() => {
        if (!complete) skipRef.current?.();
      }}
    >
      <div className="print-anim__scene">
        <div className="print-anim__body" dangerouslySetInnerHTML={{ __html: PRINTER_SVG }} />
        <div className="print-anim__exit">
          <div ref={pageRef} className="print-anim__page">
            {snapshot && (
              <iframe
                ref={frameRef}
                className="print-anim__frame"
                title="Print preview"
                srcDoc={snapshot.html}
                // No scripts: this is a static copy of the page.
                sandbox="allow-same-origin"
                tabIndex={-1}
                aria-hidden="true"
                onLoad={onSnapshotLoad}
                style={{
                  width: snapshot.widthPx,
                  height: frameHeight,
                  transform: `scale(${scale})`,
                  visibility: scale > 0 ? 'visible' : 'hidden',
                }}
              />
            )}
          </div>
          <div ref={shadeRef} className="print-anim__shade" />
          <div className="print-anim__beam" />
        </div>
      </div>
      <div className="print-anim__status" role="status" aria-live="polite">
        <span className="print-anim__dot" />
        <span>{complete ? 'Printed' : 'Printing…'}</span>
        <span ref={percentRef} className="print-anim__percent">0%</span>
      </div>
      {complete ? (
        <div className="print-anim__actions" onClick={(event) => event.stopPropagation()}>
          <button
            ref={printButtonRef}
            type="button"
            className="print-anim__btn print-anim__btn--primary"
            onClick={() => reprintRef.current?.()}
          >
            <Printer className="h-4 w-4" aria-hidden="true" /> Print / Save PDF
          </button>
          <button type="button" className="print-anim__btn" onClick={() => closeRef.current?.()}>
            <X className="h-4 w-4" aria-hidden="true" /> Close
          </button>
        </div>
      ) : (
        <div className="print-anim__hint">
          <span className="print-anim__hint-pointer">Click or press Esc to skip</span>
          <span className="print-anim__hint-touch">Tap to skip</span>
        </div>
      )}
    </div>
  );
}
