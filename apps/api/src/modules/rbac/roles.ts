import type { WorkspaceRole } from '../../generated/prisma/enums';

/**
 * ADMIN > MANAGER > DEVELOPER. Each role can do everything the roles below it can, so a
 * permission check is "does the caller have at least this role".
 *
 *  ADMIN     manages members, roles, integrations and projects
 *  MANAGER   creates and manages projects, assigns tasks
 *  DEVELOPER views assigned projects, updates permitted tasks, comments, links GitHub activity
 */
const ROLE_RANK: Record<WorkspaceRole, number> = {
  DEVELOPER: 1,
  MANAGER: 2,
  ADMIN: 3,
};

export function hasAtLeastRole(actual: WorkspaceRole, required: WorkspaceRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}
