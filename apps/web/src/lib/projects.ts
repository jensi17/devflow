import type {
  CommentDto,
  LabelDto,
  ProjectDto,
  ProjectMemberDto,
  TaskActivityDto,
  TaskDto,
  TaskPriorityName,
  TaskStatusName,
  UpdateProjectInput,
} from '@devflow/shared';
import { apiRequest } from '@/lib/api';

/** Query keys nest under the workspace, so invalidating a workspace refreshes everything in it. */
export const projectKeys = {
  list: (ws: string) => ['workspaces', ws, 'projects'] as const,
  detail: (ws: string, p: string) => ['workspaces', ws, 'projects', p] as const,
  tasks: (ws: string, p: string) => ['workspaces', ws, 'projects', p, 'tasks'] as const,
  members: (ws: string, p: string) => ['workspaces', ws, 'projects', p, 'members'] as const,
  labels: (ws: string, p: string) => ['workspaces', ws, 'projects', p, 'labels'] as const,
  comments: (ws: string, p: string, t: string) =>
    ['workspaces', ws, 'projects', p, 'tasks', t, 'comments'] as const,
  activity: (ws: string, p: string, t: string) =>
    ['workspaces', ws, 'projects', p, 'tasks', t, 'activity'] as const,
};

const proj = (ws: string, p: string) => `/workspaces/${ws}/projects/${p}`;

// Projects
export const listProjects = (ws: string) =>
  apiRequest<{ projects: ProjectDto[] }>(`/workspaces/${ws}/projects`, { auth: true });
export const getProject = (ws: string, p: string) =>
  apiRequest<{ project: ProjectDto }>(proj(ws, p), { auth: true });
export const createProject = (ws: string, input: { key: string; name: string }) =>
  apiRequest<{ project: ProjectDto }>(`/workspaces/${ws}/projects`, {
    method: 'POST',
    body: input,
    auth: true,
  });
export const updateProject = (ws: string, p: string, input: UpdateProjectInput) =>
  apiRequest<{ project: ProjectDto }>(proj(ws, p), { method: 'PATCH', body: input, auth: true });

// Members and labels
export const listProjectMembers = (ws: string, p: string) =>
  apiRequest<{ members: ProjectMemberDto[] }>(`${proj(ws, p)}/members`, { auth: true });
export const addProjectMember = (ws: string, p: string, userId: string) =>
  apiRequest<null>(`${proj(ws, p)}/members`, { method: 'POST', body: { userId }, auth: true });
export const removeProjectMember = (ws: string, p: string, userId: string) =>
  apiRequest<null>(`${proj(ws, p)}/members/${userId}`, { method: 'DELETE', auth: true });
export const listLabels = (ws: string, p: string) =>
  apiRequest<{ labels: LabelDto[] }>(`${proj(ws, p)}/labels`, { auth: true });
export const createLabel = (ws: string, p: string, input: { name: string; color: string }) =>
  apiRequest<{ label: LabelDto }>(`${proj(ws, p)}/labels`, {
    method: 'POST',
    body: input,
    auth: true,
  });
export const deleteLabel = (ws: string, p: string, labelId: string) =>
  apiRequest<null>(`${proj(ws, p)}/labels/${labelId}`, { method: 'DELETE', auth: true });

// Tasks
export const listTasks = (ws: string, p: string) =>
  apiRequest<{ tasks: TaskDto[] }>(`${proj(ws, p)}/tasks`, { auth: true });
export const createTask = (
  ws: string,
  p: string,
  input: { title: string; status?: TaskStatusName; priority?: TaskPriorityName },
) =>
  apiRequest<{ task: TaskDto }>(`${proj(ws, p)}/tasks`, {
    method: 'POST',
    body: input,
    auth: true,
  });
export const updateTask = (
  ws: string,
  p: string,
  taskId: string,
  input: {
    title?: string;
    description?: string | null;
    priority?: TaskPriorityName;
    assigneeId?: string | null;
    dueDate?: string | null;
    labelIds?: string[];
  },
) =>
  apiRequest<{ task: TaskDto }>(`${proj(ws, p)}/tasks/${taskId}`, {
    method: 'PATCH',
    body: input,
    auth: true,
  });
export const moveTask = (
  ws: string,
  p: string,
  taskId: string,
  input: { status: TaskStatusName; afterTaskId?: string | null },
) =>
  apiRequest<{ task: TaskDto }>(`${proj(ws, p)}/tasks/${taskId}/move`, {
    method: 'POST',
    body: input,
    auth: true,
  });
export const deleteTask = (ws: string, p: string, taskId: string) =>
  apiRequest<null>(`${proj(ws, p)}/tasks/${taskId}`, { method: 'DELETE', auth: true });

// Comments and history
export const listComments = (ws: string, p: string, t: string) =>
  apiRequest<{ comments: CommentDto[] }>(`${proj(ws, p)}/tasks/${t}/comments`, { auth: true });
export const addComment = (ws: string, p: string, t: string, body: string) =>
  apiRequest<{ comment: CommentDto }>(`${proj(ws, p)}/tasks/${t}/comments`, {
    method: 'POST',
    body: { body },
    auth: true,
  });
export const deleteComment = (ws: string, p: string, t: string, commentId: string) =>
  apiRequest<null>(`${proj(ws, p)}/tasks/${t}/comments/${commentId}`, {
    method: 'DELETE',
    auth: true,
  });
export const listTaskActivity = (ws: string, p: string, t: string) =>
  apiRequest<{ activity: TaskActivityDto[] }>(`${proj(ws, p)}/tasks/${t}/activity`, { auth: true });
