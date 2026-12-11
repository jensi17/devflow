import type { PrismaClient } from '../../generated/prisma/client';

export interface NewNotification {
  workspaceId: string;
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  data?: Record<string, string>;
  /** Same key for the same fact, so a retried job or duplicate webhook never notifies twice. */
  dedupeKey: string;
}

export class NotificationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** Inserts each one; a (userId, dedupeKey) that already exists is skipped. Returns only NEW rows. */
  async createMany(items: NewNotification[]): Promise<{ id: string; userId: string }[]> {
    const created: { id: string; userId: string }[] = [];
    for (const n of items) {
      try {
        const row = await this.prisma.notification.create({
          data: {
            workspaceId: n.workspaceId,
            userId: n.userId,
            type: n.type,
            title: n.title,
            body: n.body ?? null,
            data: n.data ?? undefined,
            dedupeKey: n.dedupeKey,
          },
          select: { id: true, userId: true },
        });
        created.push(row);
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err; // duplicate: already notified
      }
    }
    return created;
  }

  list(userId: string, limit: number) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  find(userId: string, id: string) {
    return this.prisma.notification.findFirst({ where: { id, userId } });
  }

  async markRead(userId: string, id: string): Promise<boolean> {
    const res = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    return res.count > 0;
  }

  async markAllRead(userId: string): Promise<number> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return res.count;
  }
}
