import { z } from 'zod';

export const TASK_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const;
export const TASK_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);
export type TaskStatusName = z.infer<typeof taskStatusSchema>;
export type TaskPriorityName = z.infer<typeof taskPrioritySchema>;

/** Same rule as the database CHECK constraint on Project.key: 2 to 10 chars, starts with a letter. */
export const projectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Use 2 to 10 letters or digits, starting with a letter');

const description = z.string().trim().max(2000, 'Description is too long');

export const createProjectSchema = z.object({
  key: projectKeySchema,
  name: z.string().trim().min(2, 'Use at least 2 characters').max(80, 'Name is too long'),
  description: description.optional(),
});

/** The key is deliberately not editable: commits and PRs reference it (DEV-123). */
export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(2, 'Use at least 2 characters').max(80, 'Name is too long'),
    description: description.nullable(),
    /** null turns the "merged PR moves the task" rule off. */
    onPrMergedStatus: taskStatusSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const addProjectMemberSchema = z.object({ userId: z.uuid('Invalid user') });

export const createLabelSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(30, 'Name is too long'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #3b82f6'),
});

const dueDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const labelIds = z.array(z.uuid()).max(20, 'At most 20 labels');

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(200, 'Title is too long'),
  description: z.string().trim().max(10000, 'Description is too long').optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  assigneeId: z.uuid().nullable().optional(),
  dueDate: dueDate.nullable().optional(),
  labelIds: labelIds.optional(),
});

/** Status and column position change only through the move endpoint. */
export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1, 'Enter a title').max(200, 'Title is too long'),
    description: z.string().trim().max(10000, 'Description is too long').nullable(),
    priority: taskPrioritySchema,
    assigneeId: z.uuid().nullable(),
    dueDate: dueDate.nullable(),
    labelIds,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

/** `afterTaskId`: drop below this card. null = top of the column. Omitted = bottom of the column. */
export const moveTaskSchema = z.object({
  status: taskStatusSchema,
  afterTaskId: z.uuid().nullable().optional(),
});

export const commentSchema = z.object({
  body: z.string().trim().min(1, 'Write something').max(5000, 'Comment is too long'),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;

// ───────────── DTOs ─────────────

export interface ProjectDto {
  id: string;
  key: string;
  name: string;
  description: string | null;
  onPrMergedStatus: TaskStatusName | null;
  createdAt: string;
}

export interface ProjectMemberDto {
  userId: string;
  name: string;
  email: string;
}

export interface LabelDto {
  id: string;
  name: string;
  color: string;
}

export interface PersonDto {
  id: string;
  name: string;
}

export interface TaskDto {
  id: string;
  /** Human identifier, e.g. "DEV-123". */
  key: string;
  number: number;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatusName;
  priority: TaskPriorityName;
  position: number;
  assignee: PersonDto | null;
  creator: PersonDto;
  dueDate: string | null;
  labels: LabelDto[];
  createdAt: string;
  updatedAt: string;
}

export interface CommentDto {
  id: string;
  body: string;
  author: PersonDto;
  createdAt: string;
  updatedAt: string;
}

export interface TaskActivityDto {
  id: string;
  type: string;
  actor: PersonDto | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}
