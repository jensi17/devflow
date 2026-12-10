import { createHash, randomBytes } from 'node:crypto';
import type {
  ActivityDto,
  CreateInvitationInput,
  CreatedInvitationDto,
  InvitationDto,
  MemberDto,
  WorkspaceDto,
  WorkspaceWithRoleDto,
} from '@devflow/shared';
import { AppError, notFound } from '../../common/errors';
import type { Workspace, WorkspaceInvitation } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import { hasAtLeastRole } from '../rbac/roles';
import type {
  ActivityWithActor,
  MemberWithUser,
  WorkspaceRepository,
} from './workspace.repository';

const INVITATION_TTL_DAYS = 7;
const ACTIVITY_PAGE_SIZE = 50;

const toWorkspaceDto = (w: Workspace): WorkspaceDto => ({
  id: w.id,
  name: w.name,
  slug: w.slug,
  createdAt: w.createdAt.toISOString(),
});

const toMemberDto = (m: MemberWithUser): MemberDto => ({
  userId: m.user.id,
  name: m.user.name,
  email: m.user.email,
  role: m.role,
  joinedAt: m.createdAt.toISOString(),
});

const toInvitationDto = (i: WorkspaceInvitation): InvitationDto => ({
  id: i.id,
  email: i.email,
  role: i.role,
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(),
});

const toActivityDto = (a: ActivityWithActor): ActivityDto => ({
  id: a.id,
  action: a.action,
  entityType: a.entityType,
  entityId: a.entityId,
  actor: a.actor,
  meta: (a.meta as Record<string, unknown> | null) ?? null,
  createdAt: a.createdAt.toISOString(),
});

/** "Acme Engineering!" -> "acme-engineering". Falls back to "workspace" for names with no letters. */
export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'workspace';
}

/** Invitation tokens are 256-bit random strings; only the SHA-256 hash is stored. */
const hashInviteToken = (token: string) => createHash('sha256').update(token).digest('hex');

const invalidInvitation = () =>
  // One message for unknown, expired, revoked, used and wrong-recipient links: reveals nothing.
  new AppError(400, 'INVALID_INVITATION', 'This invitation link is invalid or has expired');

export class WorkspaceService {
  constructor(private readonly repo: WorkspaceRepository) {}

  async create(userId: string, name: string): Promise<WorkspaceWithRoleDto> {
    // The random suffix makes collisions practically impossible; the unique index is the backstop.
    let slug = `${slugify(name)}-${randomBytes(3).toString('hex')}`;
    if (await this.repo.slugExists(slug))
      slug = `${slugify(name)}-${randomBytes(5).toString('hex')}`;
    const workspace = await this.repo.createWithAdmin({ name, slug, userId });
    return { ...toWorkspaceDto(workspace), role: 'ADMIN' };
  }

  async listMine(userId: string): Promise<WorkspaceWithRoleDto[]> {
    const rows = await this.repo.listForUser(userId);
    return rows.map((r) => ({ ...toWorkspaceDto(r.workspace), role: r.role }));
  }

  async get(workspaceId: string, role: WorkspaceRole): Promise<WorkspaceWithRoleDto> {
    const workspace = await this.repo.findById(workspaceId);
    if (!workspace) throw notFound('Workspace not found');
    return { ...toWorkspaceDto(workspace), role };
  }

  async rename(workspaceId: string, name: string, actorId: string): Promise<WorkspaceDto> {
    return toWorkspaceDto(await this.repo.rename(workspaceId, name, actorId));
  }

  async listMembers(workspaceId: string): Promise<MemberDto[]> {
    return (await this.repo.listMembers(workspaceId)).map(toMemberDto);
  }

  async changeRole(args: {
    workspaceId: string;
    targetUserId: string;
    role: WorkspaceRole;
    actorId: string;
  }): Promise<void> {
    const result = await this.repo.changeMemberRole(args);
    if (result.status === 'NOT_FOUND') throw notFound('Member not found');
    if (result.status === 'LAST_ADMIN') {
      throw new AppError(409, 'LAST_ADMIN', 'A workspace must keep at least one admin');
    }
  }

  /** Admins can remove anyone; every member can remove themselves (leave). */
  async removeMember(args: {
    workspaceId: string;
    targetUserId: string;
    actorId: string;
    actorRole: WorkspaceRole;
  }): Promise<void> {
    const isSelf = args.targetUserId === args.actorId;
    if (!isSelf && !hasAtLeastRole(args.actorRole, 'ADMIN')) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this');
    }
    const result = await this.repo.removeMember(args);
    if (result.status === 'NOT_FOUND') throw notFound('Member not found');
    if (result.status === 'LAST_ADMIN') {
      throw new AppError(409, 'LAST_ADMIN', 'A workspace must keep at least one admin');
    }
  }

  async createInvitation(args: {
    workspaceId: string;
    actorId: string;
    actorRole: WorkspaceRole;
    input: CreateInvitationInput;
  }): Promise<CreatedInvitationDto> {
    // Nobody can hand out a role higher than their own (a manager cannot mint admins).
    if (!hasAtLeastRole(args.actorRole, args.input.role)) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot invite someone to a role above your own');
    }
    const token = randomBytes(32).toString('base64url');
    const invitation = await this.repo.createInvitation({
      workspaceId: args.workspaceId,
      invitedById: args.actorId,
      email: args.input.email ?? null,
      role: args.input.role,
      tokenHash: hashInviteToken(token),
      expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000),
    });
    return { ...toInvitationDto(invitation), token };
  }

  async listInvitations(workspaceId: string): Promise<InvitationDto[]> {
    return (await this.repo.listPendingInvitations(workspaceId)).map(toInvitationDto);
  }

  async revokeInvitation(args: {
    workspaceId: string;
    invitationId: string;
    actorId: string;
  }): Promise<void> {
    if (!(await this.repo.revokeInvitation(args))) throw notFound('Invitation not found');
  }

  async acceptInvitation(userId: string, token: string): Promise<WorkspaceWithRoleDto> {
    const email = await this.repo.findUserEmail(userId);
    if (!email) throw invalidInvitation();

    const result = await this.repo.acceptInvitation({
      tokenHash: hashInviteToken(token),
      userId,
      userEmail: email,
    });
    if (result.status === 'INVALID') throw invalidInvitation();
    if (result.status === 'ALREADY_MEMBER') {
      throw new AppError(409, 'ALREADY_MEMBER', 'You are already a member of this workspace');
    }
    return { ...toWorkspaceDto(result.workspace), role: result.role };
  }

  async listActivity(workspaceId: string): Promise<ActivityDto[]> {
    return (await this.repo.listActivity(workspaceId, ACTIVITY_PAGE_SIZE)).map(toActivityDto);
  }
}
