import type { PgBoss } from 'pg-boss';

export const WEBHOOK_QUEUE = 'github-webhook';
export const SWEEP_QUEUE = 'github-webhook-sweep';

/**
 * What the receiver and sweeper need from a queue. Kept this small so tests can swap in an
 * in-memory fake and the rest of the code never imports pg-boss.
 */
export interface JobQueue {
  /** Ask a worker to process the stored event with this id. May throw; the outbox covers that. */
  enqueueWebhook(eventId: string): Promise<void>;
}

/** Production queue: jobs are rows in Postgres (pg-boss), so no extra infrastructure is needed. */
export class PgBossQueue implements JobQueue {
  constructor(private readonly boss: PgBoss) {}

  async enqueueWebhook(eventId: string): Promise<void> {
    // No custom job id on purpose: a re-enqueue from the sweeper must always create a new job.
    // Running the same event twice is safe because the worker is idempotent.
    const id = await this.boss.send(WEBHOOK_QUEUE, { eventId });
    if (id === null) throw new Error('pg-boss did not accept the job');
  }
}

/** Used when no queue was configured (for example in tests that never receive webhooks). */
export const disabledQueue: JobQueue = {
  enqueueWebhook: () => Promise.reject(new Error('No job queue is configured')),
};
