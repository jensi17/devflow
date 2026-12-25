import type {
  ConnectRepositoryInput,
  GitHubRepoOptionDto,
  GitHubStatusDto,
  ProjectRepositoryDto,
  SyncResultDto,
  TaskGitHubDto,
} from '@devflow/shared';
import { apiRequest } from '@/lib/api';

export const githubKeys = {
  status: ['github', 'status'] as const,
  repos: ['github', 'repos'] as const,
  repository: (ws: string, p: string) => ['workspaces', ws, 'projects', p, 'github'] as const,
  taskLinks: (ws: string, p: string, t: string) =>
    ['workspaces', ws, 'projects', p, 'tasks', t, 'github'] as const,
};

const proj = (ws: string, p: string) => `/workspaces/${ws}/projects/${p}`;

export const getGitHubStatus = () => apiRequest<GitHubStatusDto>('/github/status', { auth: true });

/** Returns the GitHub authorisation URL; the caller sends the browser there. */
export const startGitHubConnect = () =>
  apiRequest<{ url: string }>('/github/connect', { method: 'POST', auth: true });

/** The token goes in the request body over HTTPS and is never kept in the browser. */
export const connectGitHubToken = (token: string) =>
  apiRequest<GitHubStatusDto>('/github/token', { method: 'PUT', body: { token }, auth: true });

export const disconnectGitHub = () =>
  apiRequest<null>('/github/connection', { method: 'DELETE', auth: true });

export const listGitHubRepos = () =>
  apiRequest<{ repositories: GitHubRepoOptionDto[] }>('/github/repos', { auth: true });

export const getProjectRepository = (ws: string, p: string) =>
  apiRequest<{ repository: ProjectRepositoryDto | null }>(`${proj(ws, p)}/github`, { auth: true });

export const connectProjectRepository = (ws: string, p: string, input: ConnectRepositoryInput) =>
  apiRequest<{ repository: ProjectRepositoryDto; sync: SyncResultDto | null }>(
    `${proj(ws, p)}/github`,
    { method: 'PUT', body: input, auth: true },
  );

export const disconnectProjectRepository = (ws: string, p: string) =>
  apiRequest<null>(`${proj(ws, p)}/github`, { method: 'DELETE', auth: true });

export const syncProjectRepository = (ws: string, p: string) =>
  apiRequest<SyncResultDto>(`${proj(ws, p)}/github/sync`, { method: 'POST', auth: true });

export const getTaskGitHub = (ws: string, p: string, t: string) =>
  apiRequest<TaskGitHubDto>(`${proj(ws, p)}/tasks/${t}/github`, { auth: true });

export const registerProjectWebhook = (ws: string, p: string) =>
  apiRequest<{ repository: ProjectRepositoryDto }>(`${proj(ws, p)}/github/webhook`, {
    method: 'POST',
    auth: true,
  });
