import path from 'node:path';
import dotenv from 'dotenv';

// Local development: read the single .env at the repo root. In production the platform
// (Render) injects real environment variables and this file does not exist, which is fine.
// Must run before anything reads process.env.
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

import http from 'node:http';
import { createApp } from './app';
import { loadEnv } from './config/env';
import { logger } from './config/logger';
import { createPrismaClient } from './db/client';
import { attachSocketServer } from './modules/realtime/socket.server';
import { startWebhookRuntime } from './modules/webhooks/webhook.runtime';

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);

async function main() {
  // Socket.IO needs the raw HTTP server, so it is created first and Express is plugged in after.
  const server = http.createServer();
  const sockets = attachSocketServer(server, { env, prisma });
  // The queue must exist before the app, because the webhook route enqueues into it.
  const runtime = await startWebhookRuntime({ env, prisma, bus: sockets.bus });
  server.on('request', createApp(env, { prisma, queue: runtime.queue, bus: sockets.bus }));
  server.listen(env.PORT, () => {
    logger.info(`DevFlow API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  // Stop taking requests, let the worker finish its current job, then close the database pool.
  // A hung connection must not keep the old version alive forever, so a timer forces the exit.
  let stopping = false;
  async function shutdown(signal: string, exitCode = 0): Promise<void> {
    if (stopping) return;
    stopping = true;
    logger.info(`${signal} received, shutting down`);
    setTimeout(() => {
      logger.error('Shutdown took too long, forcing exit');
      process.exit(1);
    }, 15_000).unref();
    try {
      await sockets.close(); // closes websockets and the HTTP server
      await runtime.stop();
      await prisma.$disconnect();
      process.exit(exitCode);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  }
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  // After an unexpected error the process state is unknown: log it, clean up, and exit non-zero
  // so the platform restarts a fresh process instead of leaving a half-broken one serving.
  process.on('unhandledRejection', (err) => {
    logger.fatal({ err }, 'Unhandled promise rejection');
    void shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception');
    void shutdown('uncaughtException', 1);
  });
}

main().catch((err) => {
  logger.error({ err }, 'Failed to start');
  process.exit(1);
});
