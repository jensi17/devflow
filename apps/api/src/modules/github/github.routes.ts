import { Router } from 'express';
import { connectRepositorySchema, connectTokenSchema } from '@devflow/shared';
import { validateBody } from '../../common/validate';
import type { Env } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import { authenticate } from '../auth/auth.middleware';
import { requireProjectAccess } from '../projects/project-access.middleware';
import { requireWorkspaceRole } from '../rbac/workspace-role.middleware';
import { GitHubAccountService } from './github-account.service';
import { GitHubRepoService } from './github-repo.service';
import { GitHubController } from './github.controller';
import { GitHubDataRepository } from './github.repository';

/**
 * Mounted at /api/v1.
 *
 * - /github/*: about the signed-in user's own GitHub connection (no workspace involved).
 * - /workspaces/:workspaceId/projects/:projectId/github*: the repository linked to a project.
 *   Reading needs project access; connecting, disconnecting and syncing need MANAGER.
 *
 * `fetchFn` is injectable so tests can fake GitHub; production uses the global `fetch`.
 */
export function createGitHubRouter(deps: {
  prisma: PrismaClient;
  env: Env;
  fetchFn?: typeof fetch;
}): Router {
  const { prisma, env, fetchFn } = deps;
  const data = new GitHubDataRepository(prisma);
  const accounts = new GitHubAccountService(data, env, fetchFn);
  const c = new GitHubController(accounts, new GitHubRepoService(data, accounts, env), env);
  const auth = authenticate(env);
  const inProject = (minimum: WorkspaceRole) => [
    auth,
    requireWorkspaceRole(prisma, minimum),
    requireProjectAccess(prisma),
  ];
  const router = Router();

  router.get('/github/status', auth, c.status);
  router.post('/github/connect', auth, c.connect);
  router.put('/github/token', auth, validateBody(connectTokenSchema), c.connectToken);
  router.get('/github/callback', c.callback);
  router.delete('/github/connection', auth, c.disconnect);
  router.get('/github/repos', auth, c.listRepos);

  const P = '/workspaces/:workspaceId/projects/:projectId';
  router.get(`${P}/github`, ...inProject('DEVELOPER'), c.getRepository);
  router.put(
    `${P}/github`,
    ...inProject('MANAGER'),
    validateBody(connectRepositorySchema),
    c.connectRepository,
  );
  router.delete(`${P}/github`, ...inProject('MANAGER'), c.disconnectRepository);
  router.post(`${P}/github/webhook`, ...inProject('MANAGER'), c.registerWebhook);
  router.post(`${P}/github/sync`, ...inProject('MANAGER'), c.sync);
  router.get(`${P}/tasks/:taskId/github`, ...inProject('DEVELOPER'), c.taskLinks);

  return router;
}
