import type { RequestHandler } from 'express';
import { z } from 'zod';
import { notFound } from '../../common/errors';
import { ok } from '../../common/response';
import type { WorkspaceService } from './workspace.service';

const uuid = z.uuid();

/** A malformed id can never match anything, so it is a plain 404 rather than a validation error. */
function idParam(value: unknown, what: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw notFound(`${what} not found`);
  return parsed.data;
}

/**
 * HTTP only. `req.user` is set by `authenticate`; `req.membership` (workspace id and the caller's
 * role from the database) is set by `requireWorkspaceRole`. Neither comes from the client.
 */
export class WorkspaceController {
  constructor(private readonly service: WorkspaceService) {}

  create: RequestHandler = async (req, res) => {
    const workspace = await this.service.create(req.user!.id, req.body.name);
    res.status(201).json(ok({ workspace }, 'Workspace created'));
  };

  listMine: RequestHandler = async (req, res) => {
    res.json(ok({ workspaces: await this.service.listMine(req.user!.id) }));
  };

  get: RequestHandler = async (req, res) => {
    const { workspaceId, role } = req.membership!;
    res.json(ok({ workspace: await this.service.get(workspaceId, role) }));
  };

  rename: RequestHandler = async (req, res) => {
    const workspace = await this.service.rename(
      req.membership!.workspaceId,
      req.body.name,
      req.user!.id,
    );
    res.json(ok({ workspace }, 'Workspace renamed'));
  };

  listMembers: RequestHandler = async (req, res) => {
    res.json(ok({ members: await this.service.listMembers(req.membership!.workspaceId) }));
  };

  changeRole: RequestHandler = async (req, res) => {
    await this.service.changeRole({
      workspaceId: req.membership!.workspaceId,
      targetUserId: idParam(req.params.userId, 'Member'),
      role: req.body.role,
      actorId: req.user!.id,
    });
    res.json(ok(null, 'Role updated'));
  };

  removeMember: RequestHandler = async (req, res) => {
    await this.service.removeMember({
      workspaceId: req.membership!.workspaceId,
      targetUserId: idParam(req.params.userId, 'Member'),
      actorId: req.user!.id,
      actorRole: req.membership!.role,
    });
    res.json(ok(null, 'Member removed'));
  };

  createInvitation: RequestHandler = async (req, res) => {
    const invitation = await this.service.createInvitation({
      workspaceId: req.membership!.workspaceId,
      actorId: req.user!.id,
      actorRole: req.membership!.role,
      input: req.body,
    });
    res.status(201).json(ok({ invitation }, 'Invitation created'));
  };

  listInvitations: RequestHandler = async (req, res) => {
    res.json(ok({ invitations: await this.service.listInvitations(req.membership!.workspaceId) }));
  };

  revokeInvitation: RequestHandler = async (req, res) => {
    await this.service.revokeInvitation({
      workspaceId: req.membership!.workspaceId,
      invitationId: idParam(req.params.invitationId, 'Invitation'),
      actorId: req.user!.id,
    });
    res.json(ok(null, 'Invitation revoked'));
  };

  acceptInvitation: RequestHandler = async (req, res) => {
    const workspace = await this.service.acceptInvitation(req.user!.id, req.body.token);
    res.json(ok({ workspace }, 'Joined workspace'));
  };

  listActivity: RequestHandler = async (req, res) => {
    res.json(ok({ activity: await this.service.listActivity(req.membership!.workspaceId) }));
  };
}
