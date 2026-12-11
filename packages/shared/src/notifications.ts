import { z } from 'zod';

export const NOTIFICATION_TYPES = [
  'TASK_ASSIGNED',
  'TASK_COMMENTED',
  'PR_MERGED',
  'PR_REVIEW',
  'CI_FAILED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationDto {
  id: string;
  workspaceId: string;
  type: string;
  title: string;
  body: string | null;
  /** Where to look: ids the client can turn into a link. Never secrets. */
  data: { projectId?: string; taskId?: string; taskKey?: string } | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationListDto {
  notifications: NotificationDto[];
  unreadCount: number;
}

/**
 * Realtime events are only HINTS ("something changed"). They carry ids, never task content, so a
 * socket can leak nothing the REST API would not: the client refetches over authenticated REST.
 */
export const REALTIME_EVENTS = {
  taskChanged: 'task.changed',
  notificationCreated: 'notification.created',
  /** Client -> server */
  subscribeProject: 'project.subscribe',
  unsubscribeProject: 'project.unsubscribe',
} as const;

export interface TaskChangedEvent {
  projectId: string;
  taskId: string;
  change: 'created' | 'updated' | 'moved' | 'deleted';
  /** The user who did it, or null for a system change (webhook). Lets a client ignore its own echo. */
  actorId: string | null;
}

export const subscribeProjectSchema = z.object({
  workspaceId: z.uuid(),
  projectId: z.uuid(),
});
export type SubscribeProjectInput = z.infer<typeof subscribeProjectSchema>;
