'use client';

import { createContext, useContext } from 'react';
import { useNotificationsPoll } from '@/hooks/use-notifications-poll';
import type { AppNotificationRow } from '@/lib/notifications';

interface NotificationsContextValue {
  notifications: AppNotificationRow[];
  unreadCount: number;
  toastQueue: AppNotificationRow[];
  markRead: (id: number) => void;
  markAllRead: () => void;
  dismissToast: (id: number) => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(
  null,
);

/**
 * Wraps the dashboard so the polling hook runs exactly once (shared between
 * the bell icon, wherever it's placed on a given page, and the global toast
 * stack), instead of each consumer polling the backend independently.
 */
export function NotificationsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const value = useNotificationsPoll();
  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error(
      'useNotifications must be used within a NotificationsProvider',
    );
  }
  return context;
}
