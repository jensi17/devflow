import path from 'node:path';
import dotenv from 'dotenv';

// Local development: read the single .env at the repo root. In production the platform
// (Render) injects real environment variables and this file does not exist, which is fine.
// Must run before anything reads process.env.
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

import { createApp } from './app';
import { loadEnv } from './config/env';
import { logger } from './config/logger';
import { createPrismaClient } from './db/client';
import { startWebhookRuntime } from './modules/webhooks/webhook.runtime';

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);

async function main() {
  // The queue must exist before the app, because the webhook route enqueues into it.
  const runtime = await startWebhookRuntime({ env, prisma });
  const app = createApp(env, { prisma, queue: runtime.queue });

  const server = app.listen(env.PORT, () => {
    logger.info(`DevFlow API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  // Stop taking requests, let the worker finish its current job, then close the database pool.
  async function shutdown(signal: string): Promise<void> {
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      await runtime.stop();
      await prisma.$disconnect();
      process.exit(0);
    });
  }
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Failed to start');
  process.exit(1);
});
