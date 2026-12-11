import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from './docs/openapi';
import { errorHandler, notFoundHandler } from './common/error-handler';
import type { Env } from './config/env';
import { logger } from './config/logger';
import type { PrismaClient } from './generated/prisma/client';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createGitHubRouter } from './modules/github/github.routes';
import { healthRouter } from './modules/health/health.routes';
import { createProjectRouter } from './modules/projects/project.routes';
import { createWorkspaceRouter } from './modules/workspaces/workspace.routes';

export interface AppDeps {
  prisma: PrismaClient;
  /** Replaces the global `fetch` for calls to GitHub. Only tests set this. */
  fetchFn?: typeof fetch;
}

/** Builds the Express app without listening, so tests can use it directly with Supertest. */
export function createApp(env: Env, deps: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  // Behind Render's proxy, req.ip would be the proxy's address and rate limiting would
  // treat every user as one client. Only enable when we really sit behind one proxy.
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(pinoHttp({ logger }));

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
  // NOTE: the GitHub webhook route (Phase 6) must be mounted BEFORE this with express.raw(),
  // because HMAC verification needs the exact raw bytes.
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/v1', healthRouter);
  app.use('/api/v1/auth', createAuthRouter({ prisma: deps.prisma, env }));
  app.use('/api/v1', createWorkspaceRouter({ prisma: deps.prisma, env }));
  app.use('/api/v1', createProjectRouter({ prisma: deps.prisma, env }));
  app.use('/api/v1', createGitHubRouter({ prisma: deps.prisma, env, fetchFn: deps.fetchFn }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
