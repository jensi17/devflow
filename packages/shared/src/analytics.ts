import type { CiRunDto } from './github';

export const ANALYTICS_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const;

export interface ProjectAnalyticsDto {
  generatedAt: string;
  tasks: {
    total: number;
    byStatus: Record<(typeof ANALYTICS_STATUSES)[number], number>;
    /** Past due and not DONE. */
    overdue: number;
    /** Not DONE and nobody assigned. */
    unassigned: number;
  };
  /** Tasks finished per week, last 8 weeks, oldest first. Weeks start on Monday (UTC). */
  throughput: { weekStart: string; completed: number }[];
  /** Created-to-done time of tasks finished in the last 30 days. */
  leadTime: { completedCount: number; averageDays: number | null; medianDays: number | null };
  /** Null when no repository is connected. */
  pullRequests: { open: number; mergedLast30Days: number; changesRequested: number } | null;
  ci: {
    runsLast30Days: number;
    /** success / (success + failure) among finished runs, 0..1; null with no such runs. */
    passRate: number | null;
    averageMinutes: number | null;
    lastRun: CiRunDto | null;
  } | null;
}
