import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AppError, notFound } from '../../common/errors';
import type { PrismaClient } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import { hasAtLeastRole } from './roles';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the only way to extend Express's Request
  namespace Express {
    interface Request {
      /** Set by `requireWorkspaceRole`: the caller's verified membership in the requested workspace. */
      membership?: { workspaceId: string; role: WorkspaceRole };
    }
  }
}

const uuid = z.uuid();

/**
 * Authorization for any route shaped like /workspaces/:workspaceId/...
 * Must run after `authenticate`.
 *
 * The role always comes from the database for (workspace in the URL, user from the token).
 * Nothing the client sends about roles or membership is trusted.
 *
 * Non-members get 404, not 403: answering 403 would confirm that the workspace exists.
 */
export function requireWorkspaceRole(
  prisma: PrismaClient,
  minimumRole: WorkspaceRole = 'DEVELOPER',
): RequestHandler {
  return async (req, _res, next) => {
    const userId = req.user?.id;
    if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');

    const workspaceId = req.params.workspaceId;
    if (typeof workspaceId !== 'string' || !uuid.safeParse(workspaceId).success) {
      throw notFound('Workspace not found');
    }

    const membership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (!membership) throw notFound('Workspace not found');

    if (!hasAtLeastRole(membership.role, minimumRole)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this');
    }

    req.membership = { workspaceId, role: membership.role };
    next();
  };
}
