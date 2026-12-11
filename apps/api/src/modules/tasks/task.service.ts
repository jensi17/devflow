import type {
  CommentDto,
  CreateTaskInput,
  MoveTaskInput,
  TaskActivityDto,
  TaskDto,
  UpdateTaskInput,
} from '@devflow/shared';
import { randomUUID } from 'node:crypto';
import { AppError, notFound } from '../../common/errors';
import type { Project } from '../../generated/prisma/client';
import type { WorkspaceRole } from '../../generated/prisma/enums';
import type { NotificationService } from '../notifications/notification.service';
import type { ProjectRepository } from '../projects/project.repository';
import { toLabelDto } from '../projects/project.service';
import { hasAtLeastRole } from '../rbac/roles';
import { noopBus, type RealtimeBus } from '../realtime/realtime.bus';
import type {
  CommentRow,
  TaskActivityRow,
  TaskFilters,
  TaskPatch,
  TaskRepository,
  TaskRow,
} from './task.repository';

/** Who is asking, in which project. Built from verified request state, never from the body. */
export interface TaskContext {
  project: Project;
  userId: string;
  role: WorkspaceRole;
}

/** A board shows the whole project at once, so the list is capped rather than paged. */
export const BOARD_TASK_LIMIT = 500;
const ACTIVITY_LIMIT = 100;

export const toTaskDto = (t: TaskRow, projectKey: string): TaskDto => ({
  id: t.id,
  key: `${projectKey}-${t.number}`,
  number: t.number,
  projectId: t.projectId,
  title: t.title,
  description: t.description,
  status: t.status,
  priority: t.priority,
  position: t.position,
  assignee: t.assignee,
  creator: t.creator,
  dueDate: t.dueDate?.toISOString() ?? null,
  labels: t.labels.map((l) => toLabelDto(l.label)),
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

const toCommentDto = (c: CommentRow): CommentDto => ({
  id: c.id,
  body: c.body,
  author: c.author,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

const toActivityDto = (a: TaskActivityRow): TaskActivityDto => ({
  id: a.id,
  type: a.type,
  actor: a.actor,
  meta: (a.meta as Record<string, unknown> | null) ?? null,
  createdAt: a.createdAt.toISOString(),
});

const forbidden = (message = 'You do not have permission to do this') =>
  new AppError(403, 'FORBIDDEN', message);

/**
 * Who may change a task:
 *  - managers and admins: any task
 *  - developers: tasks they created, tasks assigned to them, and unassigned tasks (to pick up work)
 */
function canEdit(ctx: TaskContext, task: TaskRow): boolean {
  if (hasAtLeastRole(ctx.role, 'MANAGER')) return true;
  return (
    task.creatorId === ctx.userId || task.assigneeId === ctx.userId || task.assigneeId === null
  );
}

const toDate = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(value);

export class TaskService {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly projects: ProjectRepository,
    private readonly notifications: Pick<NotificationService, 'notify'> = {
      notify: async () => {},
    },
    private readonly bus: RealtimeBus = noopBus,
  ) {}

  private changed(
    ctx: TaskContext,
    taskId: string,
    change: 'created' | 'updated' | 'moved' | 'deleted',
  ) {
    this.bus.taskChanged({ projectId: ctx.project.id, taskId, change, actorId: ctx.userId });
  }

  /** Tell a person they were given a task. Never notify someone about their own action. */
  private async notifyAssigned(
    ctx: TaskContext,
    task: TaskRow,
    assigneeId: string | null | undefined,
  ) {
    if (!assigneeId || assigneeId === ctx.userId) return;
    const key = `${ctx.project.key}-${task.number}`;
    await this.notifications.notify([
      {
        workspaceId: ctx.project.workspaceId,
        userId: assigneeId,
        type: 'TASK_ASSIGNED',
        title: `You were assigned ${key}`,
        body: task.title,
        data: { projectId: ctx.project.id, taskId: task.id, taskKey: key },
        dedupeKey: `assigned:${task.id}:${randomUUID()}`,
      },
    ]);
  }

  private async load(ctx: TaskContext, taskId: string): Promise<TaskRow> {
    const task = await this.tasks.find(ctx.project.id, taskId);
    if (!task) throw notFound('Task not found');
    return task;
  }

  /** Everything the client may name as an assignee or label must belong to THIS project. */
  private async checkAssignee(ctx: TaskContext, assigneeId: string | null | undefined) {
    if (!assigneeId) return;
    if (!(await this.projects.isMember(ctx.project.id, assigneeId))) {
      throw new AppError(400, 'ASSIGNEE_NOT_IN_PROJECT', 'The assignee must be a project member', {
        assigneeId: 'Not a member of this project',
      });
    }
    // Developers can only assign work to themselves; managers can assign anyone on the project.
    if (!hasAtLeastRole(ctx.role, 'MANAGER') && assigneeId !== ctx.userId) {
      throw forbidden('You can only assign tasks to yourself');
    }
  }

  private async checkLabels(ctx: TaskContext, labelIds: string[] | undefined) {
    if (!labelIds || labelIds.length === 0) return;
    const unique = [...new Set(labelIds)];
    if ((await this.tasks.countLabels(ctx.project.id, unique)) !== unique.length) {
      throw new AppError(400, 'INVALID_LABEL', 'One or more labels do not belong to this project', {
        labelIds: 'Unknown label',
      });
    }
  }

  async list(ctx: TaskContext, filters: TaskFilters): Promise<TaskDto[]> {
    const rows = await this.tasks.list(ctx.project.id, filters, BOARD_TASK_LIMIT);
    return rows.map((t) => toTaskDto(t, ctx.project.key));
  }

  async get(ctx: TaskContext, taskId: string): Promise<TaskDto> {
    return toTaskDto(await this.load(ctx, taskId), ctx.project.key);
  }

  async create(ctx: TaskContext, input: CreateTaskInput): Promise<TaskDto> {
    await this.checkAssignee(ctx, input.assigneeId);
    const labelIds = [...new Set(input.labelIds ?? [])];
    await this.checkLabels(ctx, labelIds);

    const task = await this.tasks.create({
      projectId: ctx.project.id,
      creatorId: ctx.userId,
      title: input.title,
      description: input.description,
      status: input.status ?? 'BACKLOG',
      priority: input.priority ?? 'MEDIUM',
      assigneeId: input.assigneeId ?? null,
      dueDate: toDate(input.dueDate) ?? null,
      labelIds,
    });
    await this.notifyAssigned(ctx, task, input.assigneeId);
    this.changed(ctx, task.id, 'created');
    return toTaskDto(task, ctx.project.key);
  }

  async update(ctx: TaskContext, taskId: string, input: UpdateTaskInput): Promise<TaskDto> {
    const task = await this.load(ctx, taskId);
    if (!canEdit(ctx, task)) throw forbidden();
    await this.checkAssignee(ctx, input.assigneeId);
    await this.checkLabels(ctx, input.labelIds);

    const patch: TaskPatch = {
      ...input,
      labelIds: input.labelIds ? [...new Set(input.labelIds)] : undefined,
      dueDate: toDate(input.dueDate),
    };
    const updated = await this.tasks.update(task, patch, ctx.userId);
    // Only a REAL change of assignee notifies; saving the form with the same assignee does not.
    if (input.assigneeId !== undefined && input.assigneeId !== task.assigneeId) {
      await this.notifyAssigned(ctx, updated, input.assigneeId);
    }
    this.changed(ctx, taskId, 'updated');
    return toTaskDto(updated, ctx.project.key);
  }

  async move(ctx: TaskContext, taskId: string, input: MoveTaskInput): Promise<TaskDto> {
    const task = await this.load(ctx, taskId);
    if (!canEdit(ctx, task)) throw forbidden();

    const result = await this.tasks.move({
      projectId: ctx.project.id,
      taskId,
      status: input.status,
      afterTaskId: input.afterTaskId,
      actorId: ctx.userId,
    });
    if (result.status === 'NOT_FOUND') throw notFound('Task not found');
    if (result.status === 'BAD_AFTER') {
      throw new AppError(400, 'INVALID_POSITION', 'That card is not in the target column', {
        afterTaskId: 'Not a card in the target column',
      });
    }
    this.changed(ctx, taskId, 'moved');
    return toTaskDto(result.task, ctx.project.key);
  }

  /** Managers and admins, or the person who created the task. */
  async delete(ctx: TaskContext, taskId: string): Promise<void> {
    const task = await this.load(ctx, taskId);
    if (!hasAtLeastRole(ctx.role, 'MANAGER') && task.creatorId !== ctx.userId) throw forbidden();
    if (!(await this.tasks.softDelete(ctx.project.id, taskId, ctx.userId))) {
      throw notFound('Task not found');
    }
    this.changed(ctx, taskId, 'deleted');
  }

  // ───────────── Comments ─────────────

  async listComments(ctx: TaskContext, taskId: string): Promise<CommentDto[]> {
    await this.load(ctx, taskId);
    return (await this.tasks.listComments(taskId)).map(toCommentDto);
  }

  async addComment(ctx: TaskContext, taskId: string, body: string): Promise<CommentDto> {
    const task = await this.load(ctx, taskId);
    const comment = await this.tasks.addComment(taskId, ctx.userId, body);
    const key = `${ctx.project.key}-${task.number}`;
    const people = new Set([task.assigneeId, task.creatorId]);
    people.delete(null);
    people.delete(ctx.userId);
    await this.notifications.notify(
      [...people].map((userId) => ({
        workspaceId: ctx.project.workspaceId,
        userId: userId!,
        type: 'TASK_COMMENTED',
        title: `New comment on ${key}`,
        body: body.length > 140 ? `${body.slice(0, 137)}...` : body,
        data: { projectId: ctx.project.id, taskId, taskKey: key },
        dedupeKey: `comment:${comment.id}`,
      })),
    );
    return toCommentDto(comment);
  }

  /** Only the author can edit their comment. */
  async editComment(
    ctx: TaskContext,
    taskId: string,
    commentId: string,
    body: string,
  ): Promise<CommentDto> {
    await this.load(ctx, taskId);
    const comment = await this.tasks.findComment(taskId, commentId);
    if (!comment) throw notFound('Comment not found');
    if (comment.authorId !== ctx.userId) throw forbidden('You can only edit your own comments');
    return toCommentDto(await this.tasks.updateComment(commentId, body));
  }

  /** The author, or a manager or admin (moderation). */
  async deleteComment(ctx: TaskContext, taskId: string, commentId: string): Promise<void> {
    await this.load(ctx, taskId);
    const comment = await this.tasks.findComment(taskId, commentId);
    if (!comment) throw notFound('Comment not found');
    if (comment.authorId !== ctx.userId && !hasAtLeastRole(ctx.role, 'MANAGER')) throw forbidden();
    await this.tasks.deleteComment(commentId);
  }

  async listActivity(ctx: TaskContext, taskId: string): Promise<TaskActivityDto[]> {
    await this.load(ctx, taskId);
    return (await this.tasks.listActivity(taskId, ACTIVITY_LIMIT)).map(toActivityDto);
  }
}
