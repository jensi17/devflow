import {
  Prisma,
  type PrismaClient,
  type Workspace,
  type WorkspaceInvitation,
  type WorkspaceMember,
} from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';

export type MemberWithUser = Prisma.WorkspaceMemberGetPayload<{
  include: { user: { select: { id: true; name: true; email: true } } };
}>;

export type ActivityWithActor = Prisma.ActivityLogGetPayload<{
  include: { actor: { select: { id: true; name: true } } };
}>;

export type ChangeRoleResult =
  { status: 'OK'; member: WorkspaceMember } | { status: 'NOT_FOUND' } | { status: 'LAST_ADMIN' };

export type RemoveMemberResult =
  { status: 'OK' } | { status: 'NOT_FOUND' } | { status: 'LAST_ADMIN' };

export type AcceptInvitationResult =
  | { status: 'OK'; workspace: Workspace; role: WorkspaceRole }
  | { status: 'INVALID' }
  | { status: 'ALREADY_MEMBER' };

const memberUserSelect = { select: { id: true, name: true, email: true } } as const;

/** Only this layer talks to Prisma for workspace data. */
export class WorkspaceRepository {
  constructor(private readonly prisma: PrismaClient) {}

  // ───────────── Workspaces ─────────────

  /** Workspace, its first ADMIN member and the audit entry are created together or not at all. */
  createWithAdmin(data: { name: string; slug: string; userId: string }): Promise<Workspace> {
    return this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: { name: data.name, slug: data.slug, createdById: data.userId },
      });
      await tx.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: data.userId, role: 'ADMIN' },
      });
      await tx.activityLog.create({
        data: {
          workspaceId: workspace.id,
          actorId: data.userId,
          action: 'WORKSPACE_CREATED',
          entityType: 'Workspace',
          entityId: workspace.id,
          meta: { name: workspace.name },
        },
      });
      return workspace;
    });
  }

  /** Only workspaces the user belongs to. The join on membership is the isolation boundary. */
  listForUser(userId: string): Promise<(WorkspaceMember & { workspace: Workspace })[]> {
    return this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findUserEmail(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    return user?.email ?? null;
  }

  findById(id: string): Promise<Workspace | null> {
    return this.prisma.workspace.findUnique({ where: { id } });
  }

  rename(id: string, name: string, actorId: string): Promise<Workspace> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.workspace.findUniqueOrThrow({
        where: { id },
        select: { name: true },
      });
      const workspace = await tx.workspace.update({ where: { id }, data: { name } });
      await tx.activityLog.create({
        data: {
          workspaceId: id,
          actorId,
          action: 'WORKSPACE_RENAMED',
          entityType: 'Workspace',
          entityId: id,
          meta: { from: before.name, to: name },
        },
      });
      return workspace;
    });
  }

  /** True if the slug is already used (slugs are unique across all workspaces). */
  async slugExists(slug: string): Promise<boolean> {
    return (await this.prisma.workspace.count({ where: { slug } })) > 0;
  }

  // ───────────── Members ─────────────

  listMembers(workspaceId: string): Promise<MemberWithUser[]> {
    return this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: memberUserSelect },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Locks the workspace row for the duration of the transaction. Two concurrent "demote/remove
   * the other admin" requests would otherwise both see 2 admins and both succeed, leaving none.
   * With the lock they run one after another, and the second sees the true count.
   */
  private lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string) {
    return tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId}::uuid FOR UPDATE`;
  }

  changeMemberRole(args: {
    workspaceId: string;
    targetUserId: string;
    role: WorkspaceRole;
    actorId: string;
  }): Promise<ChangeRoleResult> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockWorkspace(tx, args.workspaceId);

      const target = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId: args.workspaceId, userId: args.targetUserId },
        },
      });
      if (!target) return { status: 'NOT_FOUND' } as const;
      if (target.role === args.role) return { status: 'OK', member: target } as const;

      if (target.role === 'ADMIN') {
        const admins = await tx.workspaceMember.count({
          where: { workspaceId: args.workspaceId, role: 'ADMIN' },
        });
        if (admins <= 1) return { status: 'LAST_ADMIN' } as const;
      }

      const member = await tx.workspaceMember.update({
        where: { id: target.id },
        data: { role: args.role },
      });
      await tx.activityLog.create({
        data: {
          workspaceId: args.workspaceId,
          actorId: args.actorId,
          action: 'MEMBER_ROLE_CHANGED',
          entityType: 'User',
          entityId: args.targetUserId,
          meta: { from: target.role, to: args.role },
        },
      });
      return { status: 'OK', member } as const;
    });
  }

  removeMember(args: {
    workspaceId: string;
    targetUserId: string;
    actorId: string;
  }): Promise<RemoveMemberResult> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockWorkspace(tx, args.workspaceId);

      const target = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId: args.workspaceId, userId: args.targetUserId },
        },
      });
      if (!target) return { status: 'NOT_FOUND' } as const;

      if (target.role === 'ADMIN') {
        const admins = await tx.workspaceMember.count({
          where: { workspaceId: args.workspaceId, role: 'ADMIN' },
        });
        if (admins <= 1) return { status: 'LAST_ADMIN' } as const;
      }

      // ProjectMember rows for this person are removed by the composite foreign key's cascade.
      // Task assignees are not covered by a foreign key to ProjectMember (see docs/PROJECTS.md),
      // so unassign their tasks here, in the same transaction.
      await tx.task.updateMany({
        where: { assigneeId: args.targetUserId, project: { workspaceId: args.workspaceId } },
        data: { assigneeId: null },
      });
      await tx.workspaceMember.delete({ where: { id: target.id } });
      await tx.activityLog.create({
        data: {
          workspaceId: args.workspaceId,
          actorId: args.actorId,
          action: args.actorId === args.targetUserId ? 'MEMBER_LEFT' : 'MEMBER_REMOVED',
          entityType: 'User',
          entityId: args.targetUserId,
          meta: { role: target.role },
        },
      });
      return { status: 'OK' } as const;
    });
  }

  // ───────────── Invitations ─────────────

  createInvitation(data: {
    workspaceId: string;
    invitedById: string;
    email: string | null;
    role: WorkspaceRole;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<WorkspaceInvitation> {
    return this.prisma.$transaction(async (tx) => {
      const invitation = await tx.workspaceInvitation.create({ data });
      await tx.activityLog.create({
        data: {
          workspaceId: data.workspaceId,
          actorId: data.invitedById,
          action: 'INVITATION_CREATED',
          entityType: 'WorkspaceInvitation',
          entityId: invitation.id,
          meta: { role: data.role, email: data.email },
        },
      });
      return invitation;
    });
  }

  listPendingInvitations(workspaceId: string): Promise<WorkspaceInvitation[]> {
    return this.prisma.workspaceInvitation.findMany({
      where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Scoped by workspaceId so an admin of workspace A can never revoke an invite of workspace B. */
  async revokeInvitation(args: {
    workspaceId: string;
    invitationId: string;
    actorId: string;
  }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.workspaceInvitation.updateMany({
        where: {
          id: args.invitationId,
          workspaceId: args.workspaceId,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      if (result.count !== 1) return false;
      await tx.activityLog.create({
        data: {
          workspaceId: args.workspaceId,
          actorId: args.actorId,
          action: 'INVITATION_REVOKED',
          entityType: 'WorkspaceInvitation',
          entityId: args.invitationId,
        },
      });
      return true;
    });
  }

  /**
   * Consumes a single-use invitation and adds the user, atomically.
   * The conditional updateMany is a compare-and-swap: two people racing for the same link
   * cannot both succeed. If adding the member fails, the whole transaction (including the
   * "accepted" mark) rolls back, so a failed accept never burns the link.
   */
  async acceptInvitation(args: {
    tokenHash: string;
    userId: string;
    userEmail: string;
  }): Promise<AcceptInvitationResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.workspaceInvitation.findUnique({
          where: { tokenHash: args.tokenHash },
        });
        if (!invitation) return { status: 'INVALID' } as const;
        // An invite addressed to someone else must not work for a different account.
        if (invitation.email && invitation.email !== args.userEmail) {
          return { status: 'INVALID' } as const;
        }

        const existing = await tx.workspaceMember.findUnique({
          where: {
            workspaceId_userId: { workspaceId: invitation.workspaceId, userId: args.userId },
          },
        });
        if (existing) return { status: 'ALREADY_MEMBER' } as const;

        const consumed = await tx.workspaceInvitation.updateMany({
          where: {
            id: invitation.id,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { acceptedAt: new Date() },
        });
        if (consumed.count !== 1) return { status: 'INVALID' } as const;

        await tx.workspaceMember.create({
          data: {
            workspaceId: invitation.workspaceId,
            userId: args.userId,
            role: invitation.role,
          },
        });
        await tx.activityLog.create({
          data: {
            workspaceId: invitation.workspaceId,
            actorId: args.userId,
            action: 'INVITATION_ACCEPTED',
            entityType: 'WorkspaceInvitation',
            entityId: invitation.id,
            meta: { role: invitation.role },
          },
        });
        const workspace = await tx.workspace.findUniqueOrThrow({
          where: { id: invitation.workspaceId },
        });
        return { status: 'OK', workspace, role: invitation.role } as const;
      });
    } catch (err) {
      // Two accepts by the same user racing: the unique (workspaceId, userId) index decides.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { status: 'ALREADY_MEMBER' };
      }
      throw err;
    }
  }

  // ───────────── Activity ─────────────

  listActivity(workspaceId: string, limit: number): Promise<ActivityWithActor[]> {
    return this.prisma.activityLog.findMany({
      where: { workspaceId },
      include: { actor: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}
