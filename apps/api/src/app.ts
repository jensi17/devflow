import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { errorHandler, notFoundHandler } from './common/error-handler';
import { healthRouter } from './modules/health/health.routes';
import type { Env } from './config/env';
import { logger } from './config/logger';

/** Builds the Express app without listening, so tests can use it directly with Supertest. */
export function createApp(env: Env): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(pinoHttp({ logger }));
  app.use(helmet());
  app.use(cors({ origin: env.FRONTEND_ORIGIN, credentials: true }));
  // NOTE: the GitHub webhook route (Phase 6) must be mounted BEFORE this with express.raw(),
  // because HMAC verification needs the exact raw bytes.
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1', healthRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
