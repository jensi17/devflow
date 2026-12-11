import { Router } from 'express';
import type { Cache } from '../../common/cache';
import { ok } from '../../common/response';
import type { Env } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma/client';
import { authenticate } from '../auth/auth.middleware';
import { GitHubDataRepository } from '../github/github.repository';
import { requireProjectAccess } from '../projects/project-access.middleware';
import { requireWorkspaceRole } from '../rbac/workspace-role.middleware';
import { AnalyticsRepository } from './analytics.repository';
import { AnalyticsService } from './analytics.service';

/** Mounted at /api/v1. Same access rule as the board: any member who can see the project. */
export function createAnalyticsRouter(deps: {
  prisma: PrismaClient;
  env: Env;
  cache: Cache;
}): Router {
  const service = new AnalyticsService(
    new AnalyticsRepository(deps.prisma),
    new GitHubDataRepository(deps.prisma),
    deps.cache,
  );
  const router = Router();
  router.get(
    '/workspaces/:workspaceId/projects/:projectId/analytics',
    authenticate(deps.env),
    requireWorkspaceRole(deps.prisma, 'DEVELOPER'),
    requireProjectAccess(deps.prisma),
    async (req, res) => {
      res.json(ok({ analytics: await service.forProject(req.project!.id) }));
    },
  );
  return router;
}
