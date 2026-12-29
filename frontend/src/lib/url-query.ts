'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/** Fired by the universal search before it navigates, so a page that is already open picks up the new ?q=. */
const URL_QUERY_EVENT = 'app:url-query';

/** Navigation target set by the universal search, read once by the page it opens. */
let pending: { pathname: string; params: URLSearchParams } | null = null;

/** Call just before router.push(href) so the target page fills its search box with the href's params. */
export function announceUrlQuery(href: string) {
  const url = new URL(href, window.location.origin);
  pending = { pathname: url.pathname, params: url.searchParams };
  window.dispatchEvent(new CustomEvent(URL_QUERY_EVENT, { detail: href }));
}

/**
 * Applies a URL search parameter (default `q`) to a page's own search box: on open (from the
 * address bar or the universal search) and whenever the universal search sends the user here again.
 * Avoids useSearchParams so pages need no Suspense boundary.
 */
export function useUrlQuery(apply: (value: string) => void, param = 'q') {
  const pathname = usePathname();
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  useEffect(() => {
    let initial: string | null;
    if (pending?.pathname === pathname) {
      initial = pending.params.get(param);
      pending = null;
    } else if (window.location.pathname === pathname) {
      initial = new URLSearchParams(window.location.search).get(param);
    } else {
      initial = null;
    }
    if (initial) applyRef.current(initial);

    function onAnnounce(event: Event) {
      const href = (event as CustomEvent<string>).detail;
      if (!href) return;
      const url = new URL(href, window.location.origin);
      if (url.pathname !== pathname) return;
      const value = url.searchParams.get(param);
      if (value) {
        pending = null;
        applyRef.current(value);
      }
    }

    window.addEventListener(URL_QUERY_EVENT, onAnnounce);
    return () => window.removeEventListener(URL_QUERY_EVENT, onAnnounce);
  }, [param, pathname]);
}
