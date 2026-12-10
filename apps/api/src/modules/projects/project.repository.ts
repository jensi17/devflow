import { Prisma, type Label, type PrismaClient, type Project } from '../../generated/prisma/client';
import type { TaskStatus, WorkspaceRole } from '../../generated/prisma/enums';

export type ProjectMemberRow = Prisma.ProjectMemberGetPayload<{
  include: {
    workspaceMember: { include: { user: { select: { id: true; name: true; email: true } } } };
  };
}>;

export type CreateProjectResult = { status: 'OK'; project: Project } | { status: 'KEY_TAKEN' };
export type AddMemberResult =
  { status: 'OK' } | { status: 'NOT_WORKSPACE_MEMBER' } | { status: 'ALREADY_MEMBER' };

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Only this layer talks to Prisma for project, project-member and label data. */
export class ProjectRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(args: {
    workspaceId: string;
    creatorId: string;
    key: string;
    name: string;
    description?: string;
  }): Promise<CreateProjectResult> {
    try {
      const project = await this.prisma.$transaction(async (tx) => {
        const created = await tx.project.create({
          data: {
            workspaceId: args.workspaceId,
            key: args.key,
            name: args.name,
            description: args.description,
          },
        });
        // The creator joins so they can be assigned work; the composite FK checks they are in the workspace.
        await tx.projectMember.create({
          data: { projectId: created.id, workspaceId: args.workspaceId, userId: args.creatorId },
        });
        await tx.activityLog.create({
          data: {
            workspaceId: args.workspaceId,
            actorId: args.creatorId,
            action: 'PROJECT_CREATED',
            entityType: 'Project',
            entityId: created.id,
            meta: { key: created.key, name: created.name },
          },
        });
        return created;
      });
      return { status: 'OK', project };
    } catch (err) {
      // (workspaceId, key) is unique, including soft-deleted projects: a key is never reused.
      if (isUniqueViolation(err)) return { status: 'KEY_TAKEN' };
      throw err;
    }
  }

  /**
   * Managers and admins see every project in the workspace. Developers only see projects they are
   * a member of. Used for both listing and single lookups, so the rule cannot be bypassed by id.
   */
  private visibility(userId: string, role: WorkspaceRole): Prisma.ProjectWhereInput {
    return role === 'DEVELOPER' ? { members: { some: { userId } } } : {};
  }

  listVisible(workspaceId: string, userId: string, role: WorkspaceRole): Promise<Project[]> {
    return this.prisma.project.findMany({
      where: { workspaceId, deletedAt: null, ...this.visibility(userId, role) },
      orderBy: { createdAt: 'asc' },
    });
  }

  findVisible(args: {
    workspaceId: string;
    projectId: string;
    userId: string;
    role: WorkspaceRole;
  }): Promise<Project | null> {
    return this.prisma.project.findFirst({
      where: {
        id: args.projectId,
        workspaceId: args.workspaceId,
        deletedAt: null,
        ...this.visibility(args.userId, args.role),
      },
    });
  }

  update(
    project: Project,
    data: { name?: string; description?: string | null; onPrMergedStatus?: TaskStatus | null },
    actorId: string,
  ): Promise<Project> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.project.update({ where: { id: project.id }, data });
      await tx.activityLog.create({
        data: {
          workspaceId: project.workspaceId,
          actorId,
          action: 'PROJECT_UPDATED',
          entityType: 'Project',
          entityId: project.id,
          meta: { fields: Object.keys(data) },
        },
      });
      return updated;
    });
  }

  /** Soft delete: tasks and history stay, the key stays reserved. */
  softDelete(project: Project, actorId: string): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      await tx.project.update({ where: { id: project.id }, data: { deletedAt: new Date() } });
      await tx.activityLog.create({
        data: {
          workspaceId: project.workspaceId,
          actorId,
          action: 'PROJECT_DELETED',
          entityType: 'Project',
          entityId: project.id,
          meta: { key: project.key },
        },
      });
    });
  }

  // ───────────── Members ─────────────

  listMembers(projectId: string): Promise<ProjectMemberRow[]> {
    return this.prisma.projectMember.findMany({
      where: { projectId },
      include: {
        workspaceMember: { include: { user: { select: { id: true, name: true, email: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  isMember(projectId: string, userId: string): Promise<boolean> {
    return this.prisma.projectMember.count({ where: { projectId, userId } }).then((n) => n > 0);
  }

  async addMember(project: Project, userId: string): Promise<AddMemberResult> {
    const inWorkspace = await this.prisma.workspaceMember.count({
      where: { workspaceId: project.workspaceId, userId },
    });
    if (inWorkspace === 0) return { status: 'NOT_WORKSPACE_MEMBER' };
    try {
      await this.prisma.projectMember.create({
        data: { projectId: project.id, workspaceId: project.workspaceId, userId },
      });
      return { status: 'OK' };
    } catch (err) {
      if (isUniqueViolation(err)) return { status: 'ALREADY_MEMBER' };
      throw err;
    }
  }

  /** Removing someone also unassigns their tasks in this project (no FK covers that, see docs). */
  async removeMember(projectId: string, userId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const removed = await tx.projectMember.deleteMany({ where: { projectId, userId } });
      if (removed.count === 0) return false;
      await tx.task.updateMany({
        where: { projectId, assigneeId: userId },
        data: { assigneeId: null },
      });
      return true;
    });
  }

  // ───────────── Labels ─────────────

  listLabels(projectId: string): Promise<Label[]> {
    return this.prisma.label.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  }

  async createLabel(
    projectId: string,
    data: { name: string; color: string },
  ): Promise<Label | null> {
    try {
      return await this.prisma.label.create({ data: { projectId, ...data } });
    } catch (err) {
      if (isUniqueViolation(err)) return null;
      throw err;
    }
  }

  /** Scoped by projectId: a label id from another project matches nothing. */
  async deleteLabel(projectId: string, labelId: string): Promise<boolean> {
    const result = await this.prisma.label.deleteMany({ where: { id: labelId, projectId } });
    return result.count === 1;
  }
}
