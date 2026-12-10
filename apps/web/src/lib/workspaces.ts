import type {
  ActivityDto,
  CreatedInvitationDto,
  InvitationDto,
  MemberDto,
  WorkspaceRoleName,
  WorkspaceWithRoleDto,
} from '@devflow/shared';
import { apiRequest } from '@/lib/api';

/** Query keys in one place so mutations can invalidate exactly what they changed. */
export const workspaceKeys = {
  all: ['workspaces'] as const,
  detail: (id: string) => ['workspaces', id] as const,
  members: (id: string) => ['workspaces', id, 'members'] as const,
  invitations: (id: string) => ['workspaces', id, 'invitations'] as const,
  activity: (id: string) => ['workspaces', id, 'activity'] as const,
};

const base = (id: string) => `/workspaces/${id}`;

export const listWorkspaces = () =>
  apiRequest<{ workspaces: WorkspaceWithRoleDto[] }>('/workspaces', { auth: true });

export const createWorkspace = (name: string) =>
  apiRequest<{ workspace: WorkspaceWithRoleDto }>('/workspaces', {
    method: 'POST',
    body: { name },
    auth: true,
  });

export const getWorkspace = (id: string) =>
  apiRequest<{ workspace: WorkspaceWithRoleDto }>(base(id), { auth: true });

export const renameWorkspace = (id: string, name: string) =>
  apiRequest<unknown>(base(id), { method: 'PATCH', body: { name }, auth: true });

export const listMembers = (id: string) =>
  apiRequest<{ members: MemberDto[] }>(`${base(id)}/members`, { auth: true });

export const changeMemberRole = (id: string, userId: string, role: WorkspaceRoleName) =>
  apiRequest<null>(`${base(id)}/members/${userId}`, {
    method: 'PATCH',
    body: { role },
    auth: true,
  });

export const removeMember = (id: string, userId: string) =>
  apiRequest<null>(`${base(id)}/members/${userId}`, { method: 'DELETE', auth: true });

export const listInvitations = (id: string) =>
  apiRequest<{ invitations: InvitationDto[] }>(`${base(id)}/invitations`, { auth: true });

export const createInvitation = (id: string, input: { role: WorkspaceRoleName; email?: string }) =>
  apiRequest<{ invitation: CreatedInvitationDto }>(`${base(id)}/invitations`, {
    method: 'POST',
    body: input,
    auth: true,
  });

export const revokeInvitation = (id: string, invitationId: string) =>
  apiRequest<null>(`${base(id)}/invitations/${invitationId}`, { method: 'DELETE', auth: true });

export const listActivity = (id: string) =>
  apiRequest<{ activity: ActivityDto[] }>(`${base(id)}/activity`, { auth: true });

export const acceptInvitation = (token: string) =>
  apiRequest<{ workspace: WorkspaceWithRoleDto }>('/invitations/accept', {
    method: 'POST',
    body: { token },
    auth: true,
  });

/** Roles ranked like the server's hierarchy. Used only to decide which controls to SHOW. */
const RANK: Record<WorkspaceRoleName, number> = { DEVELOPER: 1, MANAGER: 2, ADMIN: 3 };
export const atLeast = (actual: WorkspaceRoleName, required: WorkspaceRoleName) =>
  RANK[actual] >= RANK[required];
