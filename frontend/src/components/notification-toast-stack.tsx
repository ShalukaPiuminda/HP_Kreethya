'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import type { AppNotificationRow } from '@/lib/notifications';

const AUTO_DISMISS_MS = 7_000;

function Toast({
  notification,
  onDismiss,
}: {
  notification: AppNotificationRow;
  onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(
      () => onDismiss(notification.id),
      AUTO_DISMISS_MS,
    );
    return () => window.clearTimeout(timer);
  }, [notification.id, onDismiss]);

  return (
    <div className="pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl shadow-slate-900/20">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
        <Bell className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-slate-900">
          {notification.title}
        </p>
        <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
          {notification.body}
        </p>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => onDismiss(notification.id)}
        className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function NotificationToastStack({
  toasts,
  onDismiss,
}: {
  toasts: AppNotificationRow[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <div className="pointer-events-none fixed bottom-6 right-4 z-[120] flex flex-col gap-2 sm:right-6">
      {toasts.map((notification) => (
        <Toast
          key={notification.id}
          notification={notification}
          onDismiss={onDismiss}
        />
      ))}
    </div>,
    document.body,
  );
}
