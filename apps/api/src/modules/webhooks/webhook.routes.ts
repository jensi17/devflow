import express, { Router } from 'express';
import type { Env } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma/client';
import type { JobQueue } from './job-queue';
import { WebhookReceiver } from './webhook.receiver';
import { WebhookRepository } from './webhook.repository';

/**
 * Mounted at /api/v1 BEFORE `express.json()` (see app.ts).
 *
 * `express.raw()` hands the handler the untouched request bytes as a Buffer. The signature is an
 * HMAC over exactly those bytes, so the body must not be parsed (and re-serialised) first.
 * Only `application/json` is accepted: GitHub's form-encoded mode signs a different string.
 */
export function createWebhookRouter(deps: {
  prisma: PrismaClient;
  env: Env;
  queue: JobQueue;
}): Router {
  const receiver = new WebhookReceiver(new WebhookRepository(deps.prisma), deps.queue, deps.env);
  const router = Router();
  router.post(
    '/webhooks/github/:repositoryId',
    express.raw({ type: 'application/json', limit: '2mb' }),
    receiver.handle,
  );
  return router;
}
