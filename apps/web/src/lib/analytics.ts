import type { ProjectAnalyticsDto } from '@devflow/shared';
import { apiRequest } from './api';

export const analyticsKey = (ws: string, p: string) =>
  ['workspaces', ws, 'projects', p, 'analytics'] as const;

export const getProjectAnalytics = (ws: string, p: string) =>
  apiRequest<{ analytics: ProjectAnalyticsDto }>(`/workspaces/${ws}/projects/${p}/analytics`, {
    auth: true,
  });
