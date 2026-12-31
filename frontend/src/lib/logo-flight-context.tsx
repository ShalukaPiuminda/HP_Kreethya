'use client';

import { createContext, useCallback, useContext, useRef, useState } from 'react';
import Image from 'next/image';

/**
 * Drives the "Logo Flight" transition from the login page to the dashboard:
 * a copy of the logo flies from the login header, through the screen
 * centre, to the sidebar's logo badge, while the actual route change happens
 * underneath it. Lives in the root layout (outside whatever {children}
 * swaps per route) so the flying copy survives the navigation instead of
 * unmounting with the login page.
 */
interface LogoFlightContextValue {
  /** The sidebar badge calls this with its own element on every mount (and null on unmount). */
  registerSidebarLogo: (el: HTMLElement | null) => void;
  /** The login page calls this once, right after a successful sign-in. Fire-and-forget — the caller still navigates immediately on its own. */
  play: (fromEl: HTMLElement) => void;
  /** Each dashboard entrance consumer calls this once on mount. Returns true (and clears its own flag) exactly once per flight — a second mount without a new flight always gets false. */
  consumeShellEntrance: () => boolean;
  consumePageEntrance: () => boolean;
  /**
   * False from the moment a flight starts until the logo actually leaves
   * centre for the sidebar (the end of the hold) — true otherwise (no
   * flight in progress). The dashboard mounts almost immediately once the
   * route is prefetched, well before the logo finishes its centre-hold, so
   * entrance consumers must wait for this to flip rather than using a fixed
   * delay from their own mount — otherwise the real dashboard shows through
   * while the logo is still only halfway through the flight.
   */
  revealGateOpen: boolean;
}

const LogoFlightContext = createContext<LogoFlightContextValue | null>(null);

export function useLogoFlight() {
  const ctx = useContext(LogoFlightContext);
  if (!ctx) {
    throw new Error('useLogoFlight must be used within LogoFlightProvider');
  }
  return ctx;
}

const LOGO_SRC = '/login-logo.png';
const BADGE_SIZE = 48;
const CENTER_SCALE = 3.4;
const TO_CENTER_MS = 650; // 0.00 -> 0.65s
const MIN_HOLD_MS = 340; // 0.65 -> 0.99s, extended if the dashboard isn't ready yet
const TO_SIDEBAR_MS = 710; // 0.99 -> 1.70s
const FADE_LEAD_MS = 70; // fade starts 1.63s, 70ms before the 1.70s arrival
const EASE = 'cubic-bezier(.7,0,.2,1)';
// Covers the dashboard's own entrance (sidebar through the chart draw-in,
// ~2.3s from its own mount) before handing dark mode back.
const DASHBOARD_SETTLE_MS = 2300;

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function LogoFlightProvider({ children }: { children: React.ReactNode }) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sidebarLogoRef = useRef<HTMLElement | null>(null);
  const sidebarWaitersRef = useRef<Array<() => void>>([]);
  const shellEntranceAvailable = useRef(false);
  const pageEntranceAvailable = useRef(false);
  const [revealGateOpen, setRevealGateOpen] = useState(true);

  const registerSidebarLogo = useCallback((el: HTMLElement | null) => {
    sidebarLogoRef.current = el;
    if (el && sidebarWaitersRef.current.length) {
      const waiters = sidebarWaitersRef.current;
      sidebarWaitersRef.current = [];
      waiters.forEach((resolve) => resolve());
    }
  }, []);

  const waitForSidebarLogo = useCallback((): Promise<void> => {
    if (sidebarLogoRef.current) return Promise.resolve();
    return new Promise<void>((resolve) => {
      sidebarWaitersRef.current.push(resolve);
    });
  }, []);

  const consumeShellEntrance = useCallback(() => {
    const value = shellEntranceAvailable.current;
    shellEntranceAvailable.current = false;
    return value;
  }, []);

  const consumePageEntrance = useCallback(() => {
    const value = pageEntranceAvailable.current;
    pageEntranceAvailable.current = false;
    return value;
  }, []);

  const play = useCallback((fromEl: HTMLElement) => {
    if (prefersReducedMotion()) return;
    const overlay = overlayRef.current;
    if (!overlay) return;

    // Closes the instant the flight starts — the dashboard route is usually
    // prefetched and mounts almost immediately, well before the logo even
    // reaches centre, so without this the real dashboard would show through
    // behind the logo for most of the flight instead of staying hidden
    // behind the soft background until it's actually time to reveal it.
    setRevealGateOpen(false);

    // Granted the moment the flight starts; each consumer clears its own
    // copy independently so one mounting before the other doesn't rob it.
    shellEntranceAvailable.current = true;
    pageEntranceAvailable.current = true;

    // This whole sequence is designed as one fixed light-mode moment (the
    // spec's exact soft-gradient colours) — it's not meant to follow the
    // user's dark-mode preference the way the rest of the app does. Suspend
    // dark mode just for this choreographed handoff, then hand it straight
    // back for normal use once the dashboard has settled in.
    const html = document.documentElement;
    const wasDark = html.classList.contains('dark');
    if (wasDark) {
      html.classList.remove('dark');
      html.style.colorScheme = 'light';
    }
    const restoreDarkMode = () => {
      if (!wasDark) return;
      html.classList.add('dark');
      html.style.colorScheme = 'dark';
    };

    const fromRect = fromEl.getBoundingClientRect();
    const half = BADGE_SIZE / 2;
    const fromCx = fromRect.left + fromRect.width / 2;
    const fromCy = fromRect.top + fromRect.height / 2;
    const centerCx = window.innerWidth / 2;
    const centerCy = window.innerHeight / 2;

    overlay.style.display = 'flex';
    overlay.style.opacity = '1';
    overlay.getAnimations().forEach((animation) => animation.cancel());

    const toCenter = overlay.animate(
      [
        { transform: `translate(${fromCx - half}px, ${fromCy - half}px) scale(1) rotate(0deg)` },
        { transform: `translate(${centerCx - half}px, ${centerCy - half}px) scale(${CENTER_SCALE}) rotate(360deg)` },
      ],
      { duration: TO_CENTER_MS, easing: EASE, fill: 'forwards' }
    );

    toCenter.finished
      .then(() => {
        // Holds here at minimum until 0.99s — longer if the dashboard (and
        // its sidebar logo) isn't mounted yet, with a soft pulse while it waits.
        overlay.classList.add('logo-flight-pulse');
        return Promise.all([
          waitForSidebarLogo(),
          new Promise((resolve) => setTimeout(resolve, MIN_HOLD_MS)),
        ]);
      })
      .then(() => {
        overlay.classList.remove('logo-flight-pulse');
        // The hold is over and the logo is about to leave centre — only now
        // should the dashboard start revealing itself underneath it.
        setRevealGateOpen(true);
        const sidebarEl = sidebarLogoRef.current;
        if (!sidebarEl) {
          overlay.style.transition = 'opacity .2s ease';
          overlay.style.opacity = '0';
          window.setTimeout(() => {
            overlay.style.display = 'none';
            restoreDarkMode();
          }, 220);
          return;
        }

        const toRect = sidebarEl.getBoundingClientRect();
        const toCx = toRect.left + toRect.width / 2;
        const toCy = toRect.top + toRect.height / 2;
        const fadeStartOffset = Math.max(0, 1 - FADE_LEAD_MS / TO_SIDEBAR_MS);

        const toSidebar = overlay.animate(
          [
            { offset: 0, transform: `translate(${centerCx - half}px, ${centerCy - half}px) scale(${CENTER_SCALE}) rotate(360deg)`, opacity: 1 },
            { offset: fadeStartOffset, transform: `translate(${toCx - half}px, ${toCy - half}px) scale(1) rotate(360deg)`, opacity: 1 },
            { offset: 1, transform: `translate(${toCx - half}px, ${toCy - half}px) scale(1) rotate(360deg)`, opacity: 0 },
          ],
          { duration: TO_SIDEBAR_MS, easing: EASE, fill: 'forwards' }
        );

        toSidebar.finished
          .then(() => {
            overlay.style.display = 'none';
            overlay.getAnimations().forEach((animation) => animation.cancel());
            // The dashboard's own entrance (sidebar, greeting, cards, chart
            // draw) is still finishing at this point — give it room to settle
            // into view before handing dark mode back.
            window.setTimeout(restoreDarkMode, DASHBOARD_SETTLE_MS);
          })
          .catch(() => {
            // Interrupted by a later navigation — just hide it, nothing else depends on this resolving.
            overlay.style.display = 'none';
            restoreDarkMode();
          });
      })
      .catch(() => {
        // Safety net: leg 1 itself failed, so the gate never got a chance
        // to open above — open it now so the dashboard isn't stuck hidden.
        setRevealGateOpen(true);
        restoreDarkMode();
        overlay.style.display = 'none';
      });
  }, [waitForSidebarLogo]);

  return (
    <LogoFlightContext.Provider value={{ registerSidebarLogo, play, consumeShellEntrance, consumePageEntrance, revealGateOpen }}>
      {children}
      <div ref={overlayRef} aria-hidden="true" className="logo-flight-overlay" style={{ display: 'none' }}>
        {/* sizes requests a variant sized for the box's largest moment (centre-
            hold, scale(3.4)) — Next only knows the 48px layout box, not that
            CSS will stretch it, so without this it'd serve a small image that
            then visibly blurs once scaled up. */}
        <Image src={LOGO_SRC} alt="" fill sizes={`${BADGE_SIZE * CENTER_SCALE}px`} quality={100} style={{ objectFit: 'contain' }} />
      </div>
    </LogoFlightContext.Provider>
  );
}
