import { PgBoss } from 'pg-boss';
import type { Env } from '../../config/env';
import { logger } from '../../config/logger';
import type { PrismaClient } from '../../generated/prisma/client';
import { GitHubDataRepository } from '../github/github.repository';
import { PgBossQueue, SWEEP_QUEUE, WEBHOOK_QUEUE, type JobQueue } from './job-queue';
import { NotificationRepository } from '../notifications/notification.repository';
import { NotificationService } from '../notifications/notification.service';
import { noopBus, type RealtimeBus } from '../realtime/realtime.bus';
import { WebhookProcessor } from './webhook.processor';
import { WebhookRepository } from './webhook.repository';
import { sweepOnce } from './webhook.sweeper';

export interface WebhookRuntime {
  queue: JobQueue;
  stop: () => Promise<void>;
}

/**
 * Starts pg-boss, the worker that processes webhook events, and the once-a-minute sweeper.
 * pg-boss keeps its jobs in its own `pgboss` schema inside our Postgres, so no Redis or
 * extra service is needed.
 */
export async function startWebhookRuntime(deps: {
  env: Env;
  prisma: PrismaClient;
  bus?: RealtimeBus;
}): Promise<WebhookRuntime> {
  const boss = new PgBoss({ connectionString: deps.env.DATABASE_URL, schema: 'pgboss' });
  boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));
  await boss.start();

  // Failed jobs retry with exponential backoff (30s, 60s, 120s...). After the last retry the
  // processor has already marked the event FAILED, so nothing is lost silently.
  await boss.createQueue(WEBHOOK_QUEUE, {
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
  });
  await boss.createQueue(SWEEP_QUEUE);

  const events = new WebhookRepository(deps.prisma);
  const queue = new PgBossQueue(boss);
  const processor = new WebhookProcessor(
    events,
    new GitHubDataRepository(deps.prisma),
    new NotificationService(new NotificationRepository(deps.prisma), deps.bus ?? noopBus),
    deps.bus ?? noopBus,
  );

  await boss.work<{ eventId: string }>(WEBHOOK_QUEUE, async (jobs) => {
    // If this throws, pg-boss retries the job; if it returns, the job completes.
    for (const job of jobs) await processor.process(job.data.eventId);
  });

  await boss.work(SWEEP_QUEUE, async () => {
    await sweepOnce(events, queue);
  });
  await boss.schedule(SWEEP_QUEUE, '* * * * *'); // every minute, on one instance at a time

  logger.info('Webhook worker and sweeper started');
  return { queue, stop: () => boss.stop({ graceful: true, timeout: 10_000 }) };
}
