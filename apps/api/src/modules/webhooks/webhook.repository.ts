import type { Prisma, PrismaClient } from '../../generated/prisma/client';

/** The webhook outbox. Only this class (and the processor's transaction code) touches these rows. */
export class WebhookRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** The repository row plus its (still encrypted) secret, to verify a delivery. */
  findRepository(id: string) {
    return this.prisma.gitHubRepository.findUnique({
      where: { id },
      select: { id: true, webhookSecretEnc: true },
    });
  }

  /**
   * Step 1 of the outbox: save the event. `deliveryId` is unique, so GitHub redelivering the same
   * delivery (or two requests racing) cannot create a second row.
   * Returns null when it already existed.
   */
  async insertEvent(input: {
    deliveryId: string;
    repositoryId: string;
    eventType: string;
    action: string | null;
    payload: Prisma.InputJsonValue;
  }): Promise<{ id: string } | null> {
    try {
      return await this.prisma.gitHubWebhookEvent.create({
        data: input,
        select: { id: true },
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return null;
      throw err;
    }
  }

  /** Step 2 bookkeeping: remember that the job was queued (so the sweeper leaves it alone). */
  async markEnqueued(id: string, at: Date): Promise<void> {
    await this.prisma.gitHubWebhookEvent.update({ where: { id }, data: { enqueuedAt: at } });
  }

  /** Events saved but never queued, or queued so long ago that the job is probably lost. */
  findStale(args: { neverEnqueuedBefore: Date; enqueuedBefore: Date; limit: number }) {
    return this.prisma.gitHubWebhookEvent.findMany({
      where: {
        status: 'RECEIVED',
        OR: [
          { enqueuedAt: null, receivedAt: { lt: args.neverEnqueuedBefore } },
          { enqueuedAt: { lt: args.enqueuedBefore } },
        ],
      },
      orderBy: { receivedAt: 'asc' },
      take: args.limit,
      select: { id: true },
    });
  }

  findEvent(id: string) {
    return this.prisma.gitHubWebhookEvent.findUnique({ where: { id } });
  }

  async markProcessed(id: string): Promise<void> {
    await this.prisma.gitHubWebhookEvent.update({
      where: { id },
      data: {
        status: 'PROCESSED',
        processedAt: new Date(),
        attempts: { increment: 1 },
        lastError: null,
      },
    });
  }

  /** For errors retrying cannot fix (malformed payload, wrong repository): no more attempts. */
  async markFailed(id: string, error: string): Promise<void> {
    await this.prisma.gitHubWebhookEvent.update({
      where: { id },
      data: { status: 'FAILED', attempts: { increment: 1 }, lastError: error.slice(0, 500) },
    });
  }

  /** Records a failed attempt. After `maxAttempts` the event is FAILED and the sweeper stops retrying. */
  async markAttemptFailed(id: string, error: string, maxAttempts: number): Promise<void> {
    const row = await this.prisma.gitHubWebhookEvent.update({
      where: { id },
      data: { attempts: { increment: 1 }, lastError: error.slice(0, 500) },
      select: { attempts: true },
    });
    if (row.attempts >= maxAttempts) {
      await this.prisma.gitHubWebhookEvent.update({ where: { id }, data: { status: 'FAILED' } });
    }
  }
}
