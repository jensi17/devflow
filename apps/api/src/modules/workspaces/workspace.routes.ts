import { Router } from 'express';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  createWorkspaceSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
} from '@devflow/shared';
import type { Redis } from '../../common/redis';
import { createAuthLimiters } from '../../common/rate-limit';
import { validateBody } from '../../common/validate';
import type { Env } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import { authenticate } from '../auth/auth.middleware';
import { requireWorkspaceRole } from '../rbac/workspace-role.middleware';
import { WorkspaceController } from './workspace.controller';
import { WorkspaceRepository } from './workspace.repository';
import { WorkspaceService } from './workspace.service';

/**
 * Mounted at /api/v1. `authenticate` is applied per route (not router-wide) so unknown paths
 * still fall through to the 404 handler instead of answering 401.
 *
 * Minimum roles: DEVELOPER read, MANAGER invitations and activity, ADMIN rename and member roles.
 */
export function createWorkspaceRouter(deps: {
  prisma: PrismaClient;
  env: Env;
  redis?: Redis | null;
}): Router {
  const { prisma, env } = deps;
  const controller = new WorkspaceController(new WorkspaceService(new WorkspaceRepository(prisma)));
  const limits = createAuthLimiters(env, deps.redis);
  const auth = authenticate(env);
  const role = (minimum: WorkspaceRole) => [auth, requireWorkspaceRole(prisma, minimum)];
  const router = Router();

  router.post('/workspaces', auth, validateBody(createWorkspaceSchema), controller.create);
  router.get('/workspaces', auth, controller.listMine);

  router.get('/workspaces/:workspaceId', ...role('DEVELOPER'), controller.get);
  router.patch(
    '/workspaces/:workspaceId',
    ...role('ADMIN'),
    validateBody(updateWorkspaceSchema),
    controller.rename,
  );

  router.get('/workspaces/:workspaceId/members', ...role('DEVELOPER'), controller.listMembers);
  router.patch(
    '/workspaces/:workspaceId/members/:userId',
    ...role('ADMIN'),
    validateBody(updateMemberRoleSchema),
    controller.changeRole,
  );
  // DEVELOPER minimum on purpose: everyone may leave. The service requires ADMIN to remove others.
  router.delete(
    '/workspaces/:workspaceId/members/:userId',
    ...role('DEVELOPER'),
    controller.removeMember,
  );

  router.post(
    '/workspaces/:workspaceId/invitations',
    ...role('MANAGER'),
    validateBody(createInvitationSchema),
    controller.createInvitation,
  );
  router.get(
    '/workspaces/:workspaceId/invitations',
    ...role('MANAGER'),
    controller.listInvitations,
  );
  router.delete(
    '/workspaces/:workspaceId/invitations/:invitationId',
    ...role('MANAGER'),
    controller.revokeInvitation,
  );

  router.get('/workspaces/:workspaceId/activity', ...role('MANAGER'), controller.listActivity);

  router.post(
    '/invitations/accept',
    limits.credentials,
    auth,
    validateBody(acceptInvitationSchema),
    controller.acceptInvitation,
  );

  return router;
}
