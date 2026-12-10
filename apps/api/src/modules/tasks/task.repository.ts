import { Prisma, type PrismaClient } from '../../generated/prisma/client';
import type { TaskPriority, TaskStatus } from '../../generated/prisma/enums';

const person = { select: { id: true, name: true } } as const;

const taskInclude = {
  assignee: person,
  creator: person,
  labels: { include: { label: true } },
} satisfies Prisma.TaskInclude;

export type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;
export type CommentRow = Prisma.TaskCommentGetPayload<{ include: { author: typeof person } }>;
export type TaskActivityRow = Prisma.TaskActivityGetPayload<{ include: { actor: typeof person } }>;

export interface TaskFilters {
  status?: TaskStatus;
  assigneeId?: string;
  search?: string;
}

export interface TaskPatch {
  title?: string;
  description?: string | null;
  priority?: TaskPriority;
  assigneeId?: string | null;
  dueDate?: Date | null;
  labelIds?: string[];
}

export type MoveResult =
  { status: 'OK'; task: TaskRow } | { status: 'NOT_FOUND' } | { status: 'BAD_AFTER' };

/** Gap below which two neighbouring positions are renumbered instead of split again. */
const MIN_GAP = 1e-6;
const RENUMBER_STEP = 1024;

const sameInstant = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/** Only this layer talks to Prisma for task, comment and task-activity data. */
export class TaskRepository {
  constructor(private readonly prisma: PrismaClient) {}

  // ───────────── Reads ─────────────

  list(projectId: string, filters: TaskFilters, limit: number): Promise<TaskRow[]> {
    return this.prisma.task.findMany({
      where: {
        projectId,
        deletedAt: null,
        status: filters.status,
        assigneeId: filters.assigneeId,
        title: filters.search ? { contains: filters.search, mode: 'insensitive' } : undefined,
      },
      include: taskInclude,
      orderBy: [{ status: 'asc' }, { position: 'asc' }, { number: 'asc' }],
      take: limit,
    });
  }

  /** Scoped by projectId, so a task id from another project (or workspace) finds nothing. */
  find(projectId: string, taskId: string): Promise<TaskRow | null> {
    return this.prisma.task.findFirst({
      where: { id: taskId, projectId, deletedAt: null },
      include: taskInclude,
    });
  }

  async countLabels(projectId: string, labelIds: string[]): Promise<number> {
    if (labelIds.length === 0) return 0;
    return this.prisma.label.count({ where: { projectId, id: { in: labelIds } } });
  }

  // ───────────── Writes ─────────────

  /**
   * The task number comes from an atomic increment on the project row. That UPDATE takes a row
   * lock held until the transaction ends, so two concurrent creates can never get the same number,
   * and the unique (projectId, number) index is the backstop.
   */
  create(args: {
    projectId: string;
    creatorId: string;
    title: string;
    description?: string;
    status: TaskStatus;
    priority: TaskPriority;
    assigneeId: string | null;
    dueDate: Date | null;
    labelIds: string[];
  }): Promise<TaskRow> {
    return this.prisma.$transaction(async (tx) => {
      const { nextTaskNumber } = await tx.project.update({
        where: { id: args.projectId },
        data: { nextTaskNumber: { increment: 1 } },
        select: { nextTaskNumber: true },
      });
      const last = await tx.task.findFirst({
        where: { projectId: args.projectId, status: args.status, deletedAt: null },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      const task = await tx.task.create({
        data: {
          projectId: args.projectId,
          number: nextTaskNumber - 1, // the value before the increment
          title: args.title,
          description: args.description,
          status: args.status,
          priority: args.priority,
          position: (last?.position ?? 0) + 1,
          assigneeId: args.assigneeId,
          creatorId: args.creatorId,
          dueDate: args.dueDate,
          labels: { create: args.labelIds.map((labelId) => ({ labelId })) },
        },
        include: taskInclude,
      });
      await tx.taskActivity.create({
        data: { taskId: task.id, actorId: args.creatorId, type: 'TASK_CREATED' },
      });
      return task;
    });
  }

  /** Applies a patch and records one activity entry per field that really changed. */
  update(task: TaskRow, patch: TaskPatch, actorId: string): Promise<TaskRow> {
    return this.prisma.$transaction(async (tx) => {
      const events: { type: string; meta: Prisma.InputJsonValue }[] = [];

      const data: Prisma.TaskUncheckedUpdateInput = {};
      if (patch.title !== undefined && patch.title !== task.title) {
        data.title = patch.title;
        events.push({ type: 'TITLE_CHANGED', meta: { from: task.title, to: patch.title } });
      }
      if (patch.description !== undefined && patch.description !== task.description) {
        data.description = patch.description;
        events.push({ type: 'DESCRIPTION_CHANGED', meta: {} });
      }
      if (patch.priority !== undefined && patch.priority !== task.priority) {
        data.priority = patch.priority;
        events.push({
          type: 'PRIORITY_CHANGED',
          meta: { from: task.priority, to: patch.priority },
        });
      }
      if (patch.dueDate !== undefined && !sameInstant(patch.dueDate, task.dueDate)) {
        data.dueDate = patch.dueDate;
        events.push({
          type: 'DUE_DATE_CHANGED',
          meta: {
            from: task.dueDate?.toISOString() ?? null,
            to: patch.dueDate?.toISOString() ?? null,
          },
        });
      }
      if (patch.assigneeId !== undefined && patch.assigneeId !== task.assigneeId) {
        data.assigneeId = patch.assigneeId;
        const next = patch.assigneeId
          ? await tx.user.findUnique({ where: { id: patch.assigneeId }, select: { name: true } })
          : null;
        events.push({
          type: 'ASSIGNEE_CHANGED',
          meta: { from: task.assignee?.name ?? null, to: next?.name ?? null },
        });
      }

      if (patch.labelIds !== undefined) {
        const before = new Set(task.labels.map((l) => l.labelId));
        const after = new Set(patch.labelIds);
        const added = patch.labelIds.filter((id) => !before.has(id));
        const removed = [...before].filter((id) => !after.has(id));
        if (added.length > 0 || removed.length > 0) {
          await tx.taskLabel.deleteMany({ where: { taskId: task.id, labelId: { in: removed } } });
          await tx.taskLabel.createMany({
            data: added.map((labelId) => ({ taskId: task.id, labelId })),
          });
          const names = await tx.label.findMany({
            where: { id: { in: [...added, ...removed] } },
            select: { id: true, name: true },
          });
          const nameOf = (id: string) => names.find((n) => n.id === id)?.name ?? id;
          events.push({
            type: 'LABELS_CHANGED',
            meta: { added: added.map(nameOf), removed: removed.map(nameOf) },
          });
        }
      }

      if (Object.keys(data).length > 0) await tx.task.update({ where: { id: task.id }, data });
      if (events.length > 0) {
        await tx.taskActivity.createMany({
          data: events.map((e) => ({ taskId: task.id, actorId, type: e.type, meta: e.meta })),
        });
      }
      return tx.task.findUniqueOrThrow({ where: { id: task.id }, include: taskInclude });
    });
  }

  /**
   * Moves a card to a column and position. The project row is locked first, so two people
   * dragging cards in the same project are applied one after the other, never interleaved.
   * The new position is the midpoint of its two new neighbours; if they are too close to split
   * again, the column is renumbered first.
   */
  move(args: {
    projectId: string;
    taskId: string;
    status: TaskStatus;
    /** undefined = bottom, null = top, otherwise below that card. */
    afterTaskId: string | null | undefined;
    actorId: string;
  }): Promise<MoveResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${args.projectId}::uuid FOR UPDATE`;

      const task = await tx.task.findFirst({
        where: { id: args.taskId, projectId: args.projectId, deletedAt: null },
        include: taskInclude,
      });
      if (!task) return { status: 'NOT_FOUND' } as const;

      const loadColumn = () =>
        tx.task.findMany({
          where: {
            projectId: args.projectId,
            status: args.status,
            deletedAt: null,
            id: { not: args.taskId },
          },
          orderBy: [{ position: 'asc' }, { number: 'asc' }],
          select: { id: true, position: true },
        });

      let column = await loadColumn();
      let index: number;
      if (args.afterTaskId === undefined) index = column.length;
      else if (args.afterTaskId === null) index = 0;
      else {
        const at = column.findIndex((c) => c.id === args.afterTaskId);
        if (at === -1) return { status: 'BAD_AFTER' } as const; // not a card in the target column
        index = at + 1;
      }

      const gapTooSmall = () => {
        const prev = column[index - 1]?.position;
        const next = column[index]?.position;
        return prev !== undefined && next !== undefined && next - prev < MIN_GAP;
      };
      if (gapTooSmall()) {
        for (const [i, c] of column.entries()) {
          await tx.task.update({
            where: { id: c.id },
            data: { position: (i + 1) * RENUMBER_STEP },
          });
        }
        column = await loadColumn();
      }

      const prev = column[index - 1]?.position;
      const next = column[index]?.position;
      let position: number;
      if (prev === undefined && next === undefined) position = RENUMBER_STEP;
      else if (prev === undefined) position = (next as number) - RENUMBER_STEP;
      else if (next === undefined) position = prev + RENUMBER_STEP;
      else position = (prev + next) / 2;

      await tx.task.update({ where: { id: task.id }, data: { status: args.status, position } });
      if (task.status !== args.status) {
        await tx.taskActivity.create({
          data: {
            taskId: task.id,
            actorId: args.actorId,
            type: 'STATUS_CHANGED',
            meta: { from: task.status, to: args.status },
          },
        });
      }
      const updated = await tx.task.findUniqueOrThrow({
        where: { id: task.id },
        include: taskInclude,
      });
      return { status: 'OK', task: updated } as const;
    });
  }

  /** Soft delete: the row, its comments and history stay; the number is never reused. */
  async softDelete(projectId: string, taskId: string, actorId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.task.updateMany({
        where: { id: taskId, projectId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (result.count !== 1) return false;
      await tx.taskActivity.create({ data: { taskId, actorId, type: 'TASK_DELETED' } });
      return true;
    });
  }

  // ───────────── Comments ─────────────

  listComments(taskId: string): Promise<CommentRow[]> {
    return this.prisma.taskComment.findMany({
      where: { taskId },
      include: { author: person },
      orderBy: { createdAt: 'asc' },
    });
  }

  addComment(taskId: string, authorId: string, body: string): Promise<CommentRow> {
    return this.prisma.$transaction(async (tx) => {
      const comment = await tx.taskComment.create({
        data: { taskId, authorId, body },
        include: { author: person },
      });
      await tx.taskActivity.create({
        data: { taskId, actorId: authorId, type: 'COMMENT_ADDED', meta: { commentId: comment.id } },
      });
      return comment;
    });
  }

  /** Scoped by taskId so a comment id from another task cannot be reached through this one. */
  findComment(taskId: string, commentId: string) {
    return this.prisma.taskComment.findFirst({ where: { id: commentId, taskId } });
  }

  updateComment(commentId: string, body: string): Promise<CommentRow> {
    return this.prisma.taskComment.update({
      where: { id: commentId },
      data: { body },
      include: { author: person },
    });
  }

  async deleteComment(commentId: string): Promise<void> {
    await this.prisma.taskComment.delete({ where: { id: commentId } });
  }

  // ───────────── Activity ─────────────

  listActivity(taskId: string, limit: number): Promise<TaskActivityRow[]> {
    return this.prisma.taskActivity.findMany({
      where: { taskId },
      include: { actor: person },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}
