import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { taskStatusSchema, toFieldErrors } from '@devflow/shared';
import { AppError, notFound } from '../../common/errors';
import { ok } from '../../common/response';
import type { TaskContext, TaskService } from './task.service';

const uuid = z.uuid();

function idParam(value: unknown, what: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw notFound(`${what} not found`);
  return parsed.data;
}

const listQuerySchema = z.object({
  status: taskStatusSchema.optional(),
  assigneeId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
});

/** Built only from state set by authenticate / requireWorkspaceRole / requireProjectAccess. */
const contextOf = (req: Request): TaskContext => ({
  project: req.project!,
  userId: req.user!.id,
  role: req.membership!.role,
});

export class TaskController {
  constructor(private readonly service: TaskService) {}

  list: RequestHandler = async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid filters', toFieldErrors(parsed.error));
    }
    const { status, assigneeId, q } = parsed.data;
    const tasks = await this.service.list(contextOf(req), {
      status,
      assigneeId,
      search: q || undefined,
    });
    res.json(ok({ tasks }));
  };

  get: RequestHandler = async (req, res) => {
    const task = await this.service.get(contextOf(req), idParam(req.params.taskId, 'Task'));
    res.json(ok({ task }));
  };

  create: RequestHandler = async (req, res) => {
    const task = await this.service.create(contextOf(req), req.body);
    res.status(201).json(ok({ task }, 'Task created'));
  };

  update: RequestHandler = async (req, res) => {
    const task = await this.service.update(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
      req.body,
    );
    res.json(ok({ task }, 'Task updated'));
  };

  move: RequestHandler = async (req, res) => {
    const task = await this.service.move(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
      req.body,
    );
    res.json(ok({ task }, 'Task moved'));
  };

  remove: RequestHandler = async (req, res) => {
    await this.service.delete(contextOf(req), idParam(req.params.taskId, 'Task'));
    res.json(ok(null, 'Task deleted'));
  };

  listComments: RequestHandler = async (req, res) => {
    const comments = await this.service.listComments(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
    );
    res.json(ok({ comments }));
  };

  addComment: RequestHandler = async (req, res) => {
    const comment = await this.service.addComment(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
      req.body.body,
    );
    res.status(201).json(ok({ comment }, 'Comment added'));
  };

  editComment: RequestHandler = async (req, res) => {
    const comment = await this.service.editComment(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
      idParam(req.params.commentId, 'Comment'),
      req.body.body,
    );
    res.json(ok({ comment }, 'Comment updated'));
  };

  deleteComment: RequestHandler = async (req, res) => {
    await this.service.deleteComment(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
      idParam(req.params.commentId, 'Comment'),
    );
    res.json(ok(null, 'Comment deleted'));
  };

  listActivity: RequestHandler = async (req, res) => {
    const activity = await this.service.listActivity(
      contextOf(req),
      idParam(req.params.taskId, 'Task'),
    );
    res.json(ok({ activity }));
  };
}
