import { Router } from 'express';
import {
  addProjectMemberSchema,
  commentSchema,
  createLabelSchema,
  createProjectSchema,
  createTaskSchema,
  moveTaskSchema,
  updateProjectSchema,
  updateTaskSchema,
} from '@devflow/shared';
import { validateBody } from '../../common/validate';
import type { Env } from '../../config/env';
import type { PrismaClient } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import { authenticate } from '../auth/auth.middleware';
import type { NotificationService } from '../notifications/notification.service';
import type { RealtimeBus } from '../realtime/realtime.bus';
import { requireWorkspaceRole } from '../rbac/workspace-role.middleware';
import { TaskController } from '../tasks/task.controller';
import { TaskRepository } from '../tasks/task.repository';
import { TaskService } from '../tasks/task.service';
import { requireProjectAccess } from './project-access.middleware';
import { ProjectController } from './project.controller';
import { ProjectRepository } from './project.repository';
import { ProjectService } from './project.service';

/**
 * Mounted at /api/v1. Every route first authenticates, then checks the workspace role, and (for
 * anything inside a project) that the caller may see that project.
 *
 * Minimum roles: MANAGER creates/edits/deletes projects, members and labels; any project member
 * works with tasks and comments (finer rules, such as "developers edit only their own or
 * unassigned tasks", live in the task service).
 */
export function createProjectRouter(deps: {
  prisma: PrismaClient;
  env: Env;
  notifications?: NotificationService;
  bus?: RealtimeBus;
}): Router {
  const { prisma, env } = deps;
  const projectRepo = new ProjectRepository(prisma);
  const projects = new ProjectController(new ProjectService(projectRepo));
  const tasks = new TaskController(
    new TaskService(new TaskRepository(prisma), projectRepo, deps.notifications, deps.bus),
  );
  const auth = authenticate(env);
  const inWorkspace = (minimum: WorkspaceRole) => [auth, requireWorkspaceRole(prisma, minimum)];
  const inProject = (minimum: WorkspaceRole) => [
    ...inWorkspace(minimum),
    requireProjectAccess(prisma),
  ];
  const router = Router();

  const P = '/workspaces/:workspaceId/projects';
  const T = `${P}/:projectId/tasks`;

  // Projects
  router.post(P, ...inWorkspace('MANAGER'), validateBody(createProjectSchema), projects.create);
  router.get(P, ...inWorkspace('DEVELOPER'), projects.list);
  router.get(`${P}/:projectId`, ...inProject('DEVELOPER'), projects.get);
  router.patch(
    `${P}/:projectId`,
    ...inProject('MANAGER'),
    validateBody(updateProjectSchema),
    projects.update,
  );
  router.delete(`${P}/:projectId`, ...inProject('MANAGER'), projects.remove);

  // Project members
  router.get(`${P}/:projectId/members`, ...inProject('DEVELOPER'), projects.listMembers);
  router.post(
    `${P}/:projectId/members`,
    ...inProject('MANAGER'),
    validateBody(addProjectMemberSchema),
    projects.addMember,
  );
  router.delete(`${P}/:projectId/members/:userId`, ...inProject('MANAGER'), projects.removeMember);

  // Labels
  router.get(`${P}/:projectId/labels`, ...inProject('DEVELOPER'), projects.listLabels);
  router.post(
    `${P}/:projectId/labels`,
    ...inProject('MANAGER'),
    validateBody(createLabelSchema),
    projects.createLabel,
  );
  router.delete(`${P}/:projectId/labels/:labelId`, ...inProject('MANAGER'), projects.deleteLabel);

  // Tasks
  router.get(T, ...inProject('DEVELOPER'), tasks.list);
  router.post(T, ...inProject('DEVELOPER'), validateBody(createTaskSchema), tasks.create);
  router.get(`${T}/:taskId`, ...inProject('DEVELOPER'), tasks.get);
  router.patch(
    `${T}/:taskId`,
    ...inProject('DEVELOPER'),
    validateBody(updateTaskSchema),
    tasks.update,
  );
  router.post(
    `${T}/:taskId/move`,
    ...inProject('DEVELOPER'),
    validateBody(moveTaskSchema),
    tasks.move,
  );
  router.delete(`${T}/:taskId`, ...inProject('DEVELOPER'), tasks.remove);

  // Comments and task history
  router.get(`${T}/:taskId/comments`, ...inProject('DEVELOPER'), tasks.listComments);
  router.post(
    `${T}/:taskId/comments`,
    ...inProject('DEVELOPER'),
    validateBody(commentSchema),
    tasks.addComment,
  );
  router.patch(
    `${T}/:taskId/comments/:commentId`,
    ...inProject('DEVELOPER'),
    validateBody(commentSchema),
    tasks.editComment,
  );
  router.delete(`${T}/:taskId/comments/:commentId`, ...inProject('DEVELOPER'), tasks.deleteComment);
  router.get(`${T}/:taskId/activity`, ...inProject('DEVELOPER'), tasks.listActivity);

  return router;
}
