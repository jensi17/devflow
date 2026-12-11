import type { PrismaClient } from '../../generated/prisma/client';

const DAY_MS = 86_400_000;

/** Read-only queries for the analytics page. Everything is scoped to one project. */
export class AnalyticsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async statusCounts(projectId: string): Promise<Record<string, number>> {
    const rows = await this.prisma.task.groupBy({
      by: ['status'],
      where: { projectId, deletedAt: null },
      _count: { _all: true },
    });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }

  overdueCount(projectId: string, now: Date): Promise<number> {
    return this.prisma.task.count({
      where: { projectId, deletedAt: null, status: { not: 'DONE' }, dueDate: { lt: now } },
    });
  }

  unassignedCount(projectId: string): Promise<number> {
    return this.prisma.task.count({
      where: { projectId, deletedAt: null, status: { not: 'DONE' }, assigneeId: null },
    });
  }

  /**
   * When did each still-DONE task last reach DONE (within `days`)? Read from the activity log,
   * which records every status change. A task that was reopened and finished again counts once,
   * at its latest finish.
   */
  async completions(
    projectId: string,
    since: Date,
  ): Promise<{ taskId: string; doneAt: Date; createdAt: Date }[]> {
    const rows = await this.prisma.taskActivity.findMany({
      where: {
        type: 'STATUS_CHANGED',
        createdAt: { gte: since },
        task: { projectId, deletedAt: null, status: 'DONE' },
      },
      orderBy: { createdAt: 'asc' },
      select: { taskId: true, createdAt: true, meta: true, task: { select: { createdAt: true } } },
      take: 5000,
    });
    const latest = new Map<string, { taskId: string; doneAt: Date; createdAt: Date }>();
    for (const r of rows) {
      if ((r.meta as { to?: string } | null)?.to === 'DONE') {
        latest.set(r.taskId, {
          taskId: r.taskId,
          doneAt: r.createdAt,
          createdAt: r.task.createdAt,
        });
      }
    }
    return [...latest.values()];
  }

  async pullRequestStats(repositoryId: string, now: Date) {
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [open, mergedLast30Days, changesRequested] = await Promise.all([
      this.prisma.gitHubPullRequest.count({ where: { repositoryId, state: 'OPEN' } }),
      this.prisma.gitHubPullRequest.count({
        where: { repositoryId, state: 'MERGED', mergedAt: { gte: since } },
      }),
      this.prisma.gitHubPullRequest.count({
        where: { repositoryId, state: 'OPEN', reviewStatus: 'CHANGES_REQUESTED' },
      }),
    ]);
    return { open, mergedLast30Days, changesRequested };
  }

  async ciRuns(repositoryId: string, now: Date) {
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [runs, last] = await Promise.all([
      this.prisma.gitHubWorkflowRun.findMany({
        where: { repositoryId, githubUpdatedAt: { gte: since } },
        select: { status: true, conclusion: true, runStartedAt: true, githubUpdatedAt: true },
        take: 2000,
      }),
      this.prisma.gitHubWorkflowRun.findFirst({
        where: { repositoryId },
        orderBy: { githubUpdatedAt: 'desc' },
      }),
    ]);
    return { runs, last };
  }
}
