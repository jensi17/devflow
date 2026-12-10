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

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const app = createApp(env, { prisma });

const server = app.listen(env.PORT, () => {
  logger.info(`DevFlow API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

// Close the HTTP server and the database pool cleanly on Ctrl+C or a platform restart.
async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
