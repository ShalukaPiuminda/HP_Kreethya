import { api } from '@/lib/api';

export interface AppNotificationRow {
  id: number;
  user_id: number;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * The shared /v1/notifications feed carries every admin-app notification
 * type (e.g. the Day-End Summary), but this web dashboard should only
 * surface HP recovery activity in its bell/toast — so this filters down to
 * rows tagged `data.screen` by RecoveryNotifier (`'collections'` from
 * collectionSubmitted(), `'targets'` from targetAutoAdjusted()), not the raw
 * unfiltered feed.
 */
function isCollectionNotification(notification: AppNotificationRow) {
  return notification.data?.screen === 'collections' || notification.data?.screen === 'targets';
}

export async function fetchNotifications() {
  const response = await api.get<{
    notifications: AppNotificationRow[];
    unread_count: number;
  }>('/v1/notifications');
  const payload = response.data ?? { notifications: [], unread_count: 0 };
  const notifications = payload.notifications.filter(isCollectionNotification);

  return {
    notifications,
    unread_count: notifications.filter((notification) => !notification.read_at)
      .length,
  };
}

export async function markNotificationRead(id: number) {
  await api.post(`/v1/notifications/${id}/read`, {});
}
