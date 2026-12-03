'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchNotifications,
  markNotificationRead,
  type AppNotificationRow,
} from '@/lib/notifications';

const POLL_INTERVAL_MS = 30_000;

/**
 * Polls the shared notification feed (same backend table/endpoints the
 * HP-Recovering and HP-Admin mobile apps already use) and tracks which rows
 * are new since the last check, so the caller can pop a toast for them —
 * this web app has no push notifications, so polling is the only way it
 * finds out about something new.
 */
export function useNotificationsPoll() {
  const [notifications, setNotifications] = useState<AppNotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toastQueue, setToastQueue] = useState<AppNotificationRow[]>([]);
  const seenIds = useRef<Set<number> | null>(null);

  const load = useCallback(() => {
    fetchNotifications()
      .then(({ notifications: rows, unread_count }) => {
        setNotifications(rows);
        setUnreadCount(unread_count);

        if (seenIds.current === null) {
          // First load this session: only surface a toast for the single
          // most recent unread item, not every unread row that already
          // existed before this page was opened.
          seenIds.current = new Set(rows.map((row) => row.id));
          const latestUnread = rows.find((row) => !row.read_at);
          if (latestUnread) setToastQueue((queue) => [...queue, latestUnread]);
          return;
        }

        const freshRows = rows.filter((row) => !seenIds.current!.has(row.id));
        if (freshRows.length > 0) {
          freshRows.forEach((row) => seenIds.current!.add(row.id));
          setToastQueue((queue) => [...queue, ...freshRows]);
        }
      })
      .catch(() => {
        // Silently retry on the next poll tick — a notification feed isn't
        // critical enough to interrupt the rest of the dashboard with an error.
      });
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const markRead = useCallback((id: number) => {
    setNotifications((rows) =>
      rows.map((row) =>
        row.id === id ? { ...row, read_at: new Date().toISOString() } : row,
      ),
    );
    setUnreadCount((count) => Math.max(0, count - 1));
    markNotificationRead(id).catch(() => {});
  }, []);

  const markAllRead = useCallback(() => {
    const unreadIds = notifications
      .filter((row) => !row.read_at)
      .map((row) => row.id);
    setNotifications((rows) =>
      rows.map((row) =>
        row.read_at ? row : { ...row, read_at: new Date().toISOString() },
      ),
    );
    setUnreadCount(0);
    unreadIds.forEach((id) => markNotificationRead(id).catch(() => {}));
  }, [notifications]);

  const dismissToast = useCallback((id: number) => {
    setToastQueue((queue) => queue.filter((row) => row.id !== id));
  }, []);

  return {
    notifications,
    unreadCount,
    toastQueue,
    markRead,
    markAllRead,
    dismissToast,
  };
}
