import type { NotificationDto, NotificationListDto } from '@devflow/shared';
import { notFound } from '../../common/errors';
import type { Notification } from '../../generated/prisma/client';
import type { RealtimeBus } from '../realtime/realtime.bus';
import type { NewNotification, NotificationRepository } from './notification.repository';

const LIST_LIMIT = 50;

const toDto = (n: Notification): NotificationDto => ({
  id: n.id,
  workspaceId: n.workspaceId,
  type: n.type,
  title: n.title,
  body: n.body,
  data: (n.data as NotificationDto['data']) ?? null,
  read: n.readAt !== null,
  createdAt: n.createdAt.toISOString(),
});

/**
 * Creating notifications (used by other modules) and reading them (used by the API).
 * Store first, push second: the database row is the truth; the socket message is only a nudge
 * telling an open browser to refetch. If the push is lost the bell still shows it on next load.
 */
export class NotificationService {
  constructor(
    private readonly repo: NotificationRepository,
    private readonly bus: RealtimeBus,
  ) {}

  /** Never throws: a failed notification must not fail the task update or webhook that caused it. */
  async notify(items: NewNotification[]): Promise<void> {
    if (items.length === 0) return;
    try {
      const created = await this.repo.createMany(items);
      for (const c of created) this.bus.notificationCreated(c.userId, c.id);
    } catch {
      // Logged by the caller's request logger if it matters; notifications are best effort.
    }
  }

  async list(userId: string): Promise<NotificationListDto> {
    const [rows, unreadCount] = await Promise.all([
      this.repo.list(userId, LIST_LIMIT),
      this.repo.unreadCount(userId),
    ]);
    return { notifications: rows.map(toDto), unreadCount };
  }

  async markRead(userId: string, id: string): Promise<void> {
    // Scoped to the caller: someone else's notification is simply "not found".
    if (!(await this.repo.find(userId, id))) throw notFound('Notification not found');
    await this.repo.markRead(userId, id);
  }

  markAllRead(userId: string): Promise<number> {
    return this.repo.markAllRead(userId);
  }
}
