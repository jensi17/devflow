import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from './docs/openapi';
import { errorHandler, notFoundHandler } from './common/error-handler';
import { randomUUID } from 'node:crypto';
import { FallbackCache, type Cache } from './common/cache';
import { createGeneralLimiter } from './common/rate-limit';
import { createRedis, type Redis } from './common/redis';
import type { Env } from './config/env';
import { logger } from './config/logger';
import type { PrismaClient } from './generated/prisma/client';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createGitHubRouter } from './modules/github/github.routes';
import { disabledQueue, type JobQueue } from './modules/webhooks/job-queue';
import { createWebhookRouter } from './modules/webhooks/webhook.routes';
import { createHealthRouter } from './modules/health/health.routes';
import { createAnalyticsRouter } from './modules/analytics/analytics.routes';
import { NotificationRepository } from './modules/notifications/notification.repository';
import { createNotificationRouter } from './modules/notifications/notification.routes';
import { NotificationService } from './modules/notifications/notification.service';
import { noopBus, type RealtimeBus } from './modules/realtime/realtime.bus';
import { createProjectRouter } from './modules/projects/project.routes';
import { createWorkspaceRouter } from './modules/workspaces/workspace.routes';

export interface AppDeps {
  /** Replaces the Redis client (tests); normally built from the Upstash env vars. */
  redis?: Redis | null;
  cache?: Cache;
  prisma: PrismaClient;
  /** Replaces the global `fetch` for calls to GitHub. Only tests set this. */
  fetchFn?: typeof fetch;
  /** Where received webhooks are queued for processing. Defaults to "none configured". */
  queue?: JobQueue;
  /** Pushes live hints to browsers. Defaults to doing nothing (tests, or no socket server). */
  bus?: RealtimeBus;
}

/** Builds the Express app without listening, so tests can use it directly with Supertest. */
export function createApp(env: Env, deps: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  // Behind Render's proxy, req.ip would be the proxy's address and rate limiting would
  // treat every user as one client. Only enable when we really sit behind one proxy.
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  // One Redis client (or none) shared by rate limiting and the cache.
  const redis = deps.redis === undefined ? createRedis(env, deps.fetchFn) : deps.redis;
  const cache = deps.cache ?? new FallbackCache(redis);

  // Every request gets an id, returned in X-Request-Id and attached to its log lines, so one
  // user-reported failure can be found in the logs. Never trust a client-supplied id.
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
    }),
  );

  // Swagger UI needs inline scripts, which Helmet's strict CSP blocks, so the docs get their own
  // relaxed policy and are mounted before the global Helmet. Everything else keeps the strict one.
  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use(
    '/api/docs',
    helmet({ contentSecurityPolicy: false }),
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec as unknown as Record<string, unknown>),
  );

  app.use(helmet());
  app.use(cors({ origin: env.FRONTEND_ORIGIN, credentials: true }));
  // The GitHub webhook route needs the RAW body (its signature covers the exact bytes), so it must
  // be mounted BEFORE express.json(). Moving it below would silently break signature checks.
  app.use(
    '/api/v1',
    createWebhookRouter({ prisma: deps.prisma, env, queue: deps.queue ?? disabledQueue }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // API responses can hold private data and short-lived tokens: never let a browser or proxy
  // store them. (Applied to /api/v1 only, so Swagger's static assets stay cacheable.)
  app.use('/api/v1', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/v1', createHealthRouter(deps.prisma));
  app.use('/api/v1', createGeneralLimiter(env, redis));
  app.use('/api/v1/auth', createAuthRouter({ prisma: deps.prisma, env, redis }));
  app.use('/api/v1', createWorkspaceRouter({ prisma: deps.prisma, env, redis }));
  const notifications = new NotificationService(
    new NotificationRepository(deps.prisma),
    deps.bus ?? noopBus,
  );
  app.use('/api/v1', createAnalyticsRouter({ prisma: deps.prisma, env, cache }));
  app.use('/api/v1', createNotificationRouter({ env, notifications }));
  app.use(
    '/api/v1',
    createProjectRouter({ prisma: deps.prisma, env, notifications, bus: deps.bus }),
  );
  app.use('/api/v1', createGitHubRouter({ prisma: deps.prisma, env, fetchFn: deps.fetchFn }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
