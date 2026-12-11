import type { NotificationListDto } from '@devflow/shared';
import { apiRequest } from './api';

export const notificationKeys = { all: ['notifications'] as const };

export const listNotifications = () =>
  apiRequest<NotificationListDto>('/notifications', { auth: true });
export const markNotificationRead = (id: string) =>
  apiRequest<null>(`/notifications/${id}/read`, { method: 'POST', auth: true });
export const markAllNotificationsRead = () =>
  apiRequest<{ updated: number }>('/notifications/read-all', { method: 'POST', auth: true });
