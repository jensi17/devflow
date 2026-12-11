import { logger } from '../../config/logger';
import type { JobQueue } from './job-queue';
import type { WebhookRepository } from './webhook.repository';

/** Saved but never queued for this long means the enqueue after the save failed. */
export const NEVER_ENQUEUED_AFTER_MS = 30_000;
/** Queued this long ago and still unprocessed means the job was probably lost. */
export const ENQUEUED_STALE_AFTER_MS = 15 * 60_000;

/**
 * The outbox's second half. Looks for events the pipeline dropped and queues them again.
 * Safe to run on several instances at once: a duplicate job is a no-op, because the processor
 * ignores events that are already PROCESSED.
 */
export async function sweepOnce(
  repo: WebhookRepository,
  queue: JobQueue,
  now: Date = new Date(),
): Promise<number> {
  const stale = await repo.findStale({
    neverEnqueuedBefore: new Date(now.getTime() - NEVER_ENQUEUED_AFTER_MS),
    enqueuedBefore: new Date(now.getTime() - ENQUEUED_STALE_AFTER_MS),
    limit: 100,
  });
  let requeued = 0;
  for (const { id } of stale) {
    try {
      await queue.enqueueWebhook(id);
      await repo.markEnqueued(id, now);
      requeued += 1;
    } catch (err) {
      logger.error({ err, eventId: id }, 'Sweeper could not re-enqueue webhook event');
    }
  }
  if (requeued > 0) logger.info({ requeued }, 'Sweeper re-enqueued webhook events');
  return requeued;
}
