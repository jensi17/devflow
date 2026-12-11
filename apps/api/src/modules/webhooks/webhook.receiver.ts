import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { decryptSecret } from '../../common/token-crypto';
import type { Env } from '../../config/env';
import { logger } from '../../config/logger';
import type { JobQueue } from './job-queue';
import type { WebhookRepository } from './webhook.repository';
import { verifySignature } from './webhook.signature';

const uuid = z.uuid();

/** One answer for every "not allowed" case, so callers cannot tell which check failed. */
const unauthorized = () => new AppError(401, 'INVALID_SIGNATURE', 'Invalid webhook signature');

/**
 * Receives GitHub deliveries. The order of steps is the whole point:
 *
 *   1. verify the HMAC over the raw bytes      (reject forgeries before touching anything)
 *   2. SAVE the event                          (outbox: it now survives a crash)
 *   3. try to enqueue a job                    (best effort)
 *   4. answer 202 quickly
 *
 * If step 3 fails (queue down, process killed), the event is still in the database and the
 * sweeper re-enqueues it, so no delivery is lost. GitHub does not retry on its own for a 2xx.
 */
export class WebhookReceiver {
  constructor(
    private readonly repo: WebhookRepository,
    private readonly queue: JobQueue,
    private readonly env: Env,
  ) {}

  handle: RequestHandler = async (req, res) => {
    const outcome = await this.receive(req);
    res.status(outcome === 'accepted' ? 202 : 200).json({
      success: true,
      message: outcome === 'accepted' ? 'Accepted' : 'Already received',
      data: null,
    });
  };

  private async receive(req: Request): Promise<'accepted' | 'duplicate'> {
    const key = this.env.TOKEN_ENCRYPTION_KEY;
    if (!key) {
      throw new AppError(
        503,
        'GITHUB_NOT_CONFIGURED',
        'GitHub integration is not configured on this server.',
      );
    }
    // `express.raw` only fills a Buffer for application/json; anything else leaves {} or undefined.
    if (!Buffer.isBuffer(req.body)) {
      throw new AppError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Webhook content type must be application/json',
      );
    }
    const rawBody = req.body;

    const repositoryId = uuid.safeParse(req.params.repositoryId);
    const repository = repositoryId.success
      ? await this.repo.findRepository(repositoryId.data)
      : null;
    if (!repository?.webhookSecretEnc) throw unauthorized();

    let secret: string;
    try {
      secret = decryptSecret(repository.webhookSecretEnc, key);
    } catch {
      throw unauthorized();
    }
    if (!verifySignature(rawBody, secret, req.get('x-hub-signature-256'))) {
      logger.warn({ repositoryId: repository.id }, 'Rejected webhook with invalid signature');
      throw unauthorized();
    }

    // Only now is the body trusted enough to parse.
    const deliveryId = req.get('x-github-delivery');
    const eventType = req.get('x-github-event');
    if (!deliveryId || !eventType || !uuid.safeParse(deliveryId).success) {
      throw new AppError(400, 'BAD_WEBHOOK', 'Missing or invalid delivery headers');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError(400, 'BAD_WEBHOOK', 'Body is not valid JSON');
    }
    const action =
      typeof payload === 'object' &&
      payload !== null &&
      typeof (payload as { action?: unknown }).action === 'string'
        ? (payload as { action: string }).action
        : null;

    const event = await this.repo.insertEvent({
      deliveryId,
      repositoryId: repository.id,
      eventType,
      action,
      payload: payload as object,
    });
    if (!event) return 'duplicate'; // GitHub redelivered: already stored, nothing more to do

    try {
      await this.queue.enqueueWebhook(event.id);
      await this.repo.markEnqueued(event.id, new Date());
    } catch (err) {
      // Not fatal: the event is saved and the sweeper will queue it. Say so in the logs.
      logger.error(
        { err, eventId: event.id },
        'Could not enqueue webhook job; the sweeper will retry',
      );
    }
    return 'accepted';
  }
}
