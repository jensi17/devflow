import type { RequestHandler } from 'express';
import { z } from 'zod';
import { notFound } from '../../common/errors';
import { ok } from '../../common/response';
import type { ProjectService } from './project.service';
import { toProjectDto } from './project.service';

const uuid = z.uuid();

function idParam(value: unknown, what: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw notFound(`${what} not found`);
  return parsed.data;
}

/** HTTP only. `req.project` was authorised by `requireProjectAccess`; nothing here trusts client ids. */
export class ProjectController {
  constructor(private readonly service: ProjectService) {}

  create: RequestHandler = async (req, res) => {
    const project = await this.service.create({
      workspaceId: req.membership!.workspaceId,
      userId: req.user!.id,
      input: req.body,
    });
    res.status(201).json(ok({ project }, 'Project created'));
  };

  list: RequestHandler = async (req, res) => {
    const { workspaceId, role } = req.membership!;
    res.json(ok({ projects: await this.service.list(workspaceId, req.user!.id, role) }));
  };

  get: RequestHandler = (req, res) => {
    res.json(ok({ project: toProjectDto(req.project!) }));
  };

  update: RequestHandler = async (req, res) => {
    const project = await this.service.update(req.project!, req.body, req.user!.id);
    res.json(ok({ project }, 'Project updated'));
  };

  remove: RequestHandler = async (req, res) => {
    await this.service.delete(req.project!, req.user!.id);
    res.json(ok(null, 'Project deleted'));
  };

  listMembers: RequestHandler = async (req, res) => {
    res.json(ok({ members: await this.service.listMembers(req.project!.id) }));
  };

  addMember: RequestHandler = async (req, res) => {
    await this.service.addMember(req.project!, req.body.userId);
    res.status(201).json(ok(null, 'Member added'));
  };

  removeMember: RequestHandler = async (req, res) => {
    await this.service.removeMember(req.project!.id, idParam(req.params.userId, 'Member'));
    res.json(ok(null, 'Member removed'));
  };

  listLabels: RequestHandler = async (req, res) => {
    res.json(ok({ labels: await this.service.listLabels(req.project!.id) }));
  };

  createLabel: RequestHandler = async (req, res) => {
    const label = await this.service.createLabel(req.project!.id, req.body);
    res.status(201).json(ok({ label }, 'Label created'));
  };

  deleteLabel: RequestHandler = async (req, res) => {
    await this.service.deleteLabel(req.project!.id, idParam(req.params.labelId, 'Label'));
    res.json(ok(null, 'Label deleted'));
  };
}
