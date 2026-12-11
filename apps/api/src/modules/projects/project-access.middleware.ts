import type { RequestHandler } from 'express';
import { z } from 'zod';
import { notFound } from '../../common/errors';
import type { PrismaClient, Project } from '../../generated/prisma/client';
import { ProjectRepository } from './project.repository';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the only way to extend Express's Request
  namespace Express {
    interface Request {
      /** Set by `requireProjectAccess`: a project the caller is allowed to see, in the URL's workspace. */
      project?: Project;
    }
  }
}

const uuid = z.uuid();

/**
 * For routes shaped /workspaces/:workspaceId/projects/:projectId/... Runs after `authenticate`
 * and `requireWorkspaceRole`.
 *
 * The project must belong to the workspace in the URL (so an id from another workspace finds
 * nothing), must not be deleted, and a DEVELOPER must be a member of it. Anything else is a 404,
 * so a project's existence is not revealed to people who cannot see it.
 */
export function requireProjectAccess(prisma: PrismaClient): RequestHandler {
  const repo = new ProjectRepository(prisma);
  return async (req, _res, next) => {
    const parsed = uuid.safeParse(req.params.projectId);
    const membership = req.membership;
    const userId = req.user?.id;
    if (!parsed.success || !membership || !userId) throw notFound('Project not found');

    const project = await repo.findVisible({
      workspaceId: membership.workspaceId,
      projectId: parsed.data,
      userId,
      role: membership.role,
    });
    if (!project) throw notFound('Project not found');

    req.project = project;
    next();
  };
}
