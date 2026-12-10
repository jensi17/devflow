import { z } from 'zod';
import { emailSchema } from './auth';

export const WORKSPACE_ROLES = ['ADMIN', 'MANAGER', 'DEVELOPER'] as const;
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export type WorkspaceRoleName = z.infer<typeof workspaceRoleSchema>;

const workspaceName = z
  .string()
  .trim()
  .min(2, 'Use at least 2 characters')
  .max(60, 'Name is too long');

export const createWorkspaceSchema = z.object({ name: workspaceName });
export const updateWorkspaceSchema = z.object({ name: workspaceName });

export const updateMemberRoleSchema = z.object({ role: workspaceRoleSchema });

/** `email` is optional: without it the invite is an open link anyone holding it can accept. */
export const createInvitationSchema = z.object({
  role: workspaceRoleSchema,
  email: emailSchema.optional(),
});

export const acceptInvitationSchema = z.object({
  token: z.string().trim().min(20, 'Invalid invitation link').max(200, 'Invalid invitation link'),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

// ───────────── DTOs: exactly what the API returns ─────────────

export interface WorkspaceDto {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

/** A workspace as seen by one member: includes that member's own role. */
export interface WorkspaceWithRoleDto extends WorkspaceDto {
  role: WorkspaceRoleName;
}

export interface MemberDto {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRoleName;
  joinedAt: string;
}

export interface InvitationDto {
  id: string;
  email: string | null;
  role: WorkspaceRoleName;
  expiresAt: string;
  createdAt: string;
}

/** Returned once at creation. The raw token is never stored or shown again. */
export interface CreatedInvitationDto extends InvitationDto {
  token: string;
}

export interface ActivityDto {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actor: { id: string; name: string } | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}
