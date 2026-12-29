'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import type { AppNotificationRow } from '@/lib/notifications';

/** Where a notification's data payload should take the admin when clicked, if anywhere. */
function notificationHref(notification: AppNotificationRow): string | null {
  if (
    notification.data?.screen === 'collections' &&
    notification.data?.agreementId
  ) {
    return `/dashboard/hire-purchase?agreement=${notification.data.agreementId}`;
  }
  if (
    notification.data?.screen === 'targets' &&
    notification.data?.collector_id &&
    notification.data?.year &&
    notification.data?.month
  ) {
    return `/dashboard/recovery-targets?collector_id=${notification.data.collector_id}&year=${notification.data.year}&month=${notification.data.month}`;
  }
  return null;
}

function timeAgo(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

interface NotificationBellButtonProps {
  notifications: AppNotificationRow[];
  unreadCount: number;
  onMarkRead: (id: number) => void;
  onMarkAllRead: () => void;
  /** 'ghost' matches the sidebar's icon buttons; 'solid' is a white pill for busy/photographic backgrounds. */
  variant?: 'ghost' | 'solid';
  className?: string;
}

export function NotificationBellButton({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
  variant = 'ghost',
  className,
}: NotificationBellButtonProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const buttonClass =
    variant === 'solid'
      ? 'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white/90 p-2.5 text-slate-600 shadow-sm backdrop-blur transition hover:border-slate-300 hover:text-slate-900'
      : 'rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900';

  return (
    <>
      <button
        type="button"
        aria-label="Notifications"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`relative ${buttonClass} ${className ?? ''}`}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white ring-2 ring-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <button
              type="button"
              aria-label="Close notifications"
              className="fixed inset-0 z-[90] cursor-default"
              onClick={() => setOpen(false)}
            />
            <div
              role="menu"
              className="fixed right-4 top-4 z-[100] w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/20 sm:right-6 sm:top-6"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <p className="text-sm font-semibold text-slate-900">
                  Notifications
                </p>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="text-xs font-semibold text-indigo-600 transition hover:text-indigo-700"
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <div className="max-h-96 overflow-y-auto">
                {notifications.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-400">
                    No notifications yet.
                  </p>
                ) : (
                  notifications.map((notification) => (
                    <button
                      key={notification.id}
                      type="button"
                      onClick={() => {
                        if (!notification.read_at) onMarkRead(notification.id);
                        const href = notificationHref(notification);
                        if (href) {
                          setOpen(false);
                          router.push(href);
                        }
                      }}
                      className={`flex w-full flex-col gap-0.5 border-b border-slate-50 px-4 py-3 text-left transition hover:bg-slate-50 ${
                        !notification.read_at ? 'bg-indigo-50/40' : ''
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-[13px] ${
                            !notification.read_at
                              ? 'font-semibold text-slate-900'
                              : 'font-medium text-slate-700'
                          }`}
                        >
                          {notification.title}
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {timeAgo(notification.created_at)}
                        </span>
                      </span>
                      <span className="line-clamp-2 text-xs text-slate-500">
                        {notification.body}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
