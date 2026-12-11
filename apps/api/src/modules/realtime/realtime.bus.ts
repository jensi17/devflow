import type { TaskChangedEvent } from '@devflow/shared';

/**
 * What the rest of the app may say to connected browsers. Services depend on this small interface,
 * not on Socket.IO, so tests can swap in a recorder and the app still works with no socket server.
 */
export interface RealtimeBus {
  taskChanged(event: TaskChangedEvent): void;
  notificationCreated(userId: string, notificationId: string): void;
}

export const noopBus: RealtimeBus = {
  taskChanged: () => undefined,
  notificationCreated: () => undefined,
};

export const projectRoom = (projectId: string) => `project:${projectId}`;
export const userRoom = (userId: string) => `user:${userId}`;
