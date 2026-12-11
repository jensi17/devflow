import { ANALYTICS_STATUSES, type ProjectAnalyticsDto } from '@devflow/shared';
import type { Cache } from '../../common/cache';
import type { GitHubDataRepository } from '../github/github.repository';
import { average, daysBetween, median, passRate, round1, weeklyCounts } from './analytics.math';
import type { AnalyticsRepository } from './analytics.repository';

const DAY_MS = 86_400_000;
/** Numbers a minute old are fine for a dashboard, and this caps load from refreshing the page. */
export const ANALYTICS_CACHE_SECONDS = 60;

export class AnalyticsService {
  constructor(
    private readonly repo: AnalyticsRepository,
    private readonly github: GitHubDataRepository,
    private readonly cache: Cache,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async forProject(projectId: string): Promise<ProjectAnalyticsDto> {
    // Keyed by project id only: the caller was already authorised for this project, and the
    // numbers do not depend on who asks.
    const key = `devflow:analytics:${projectId}`;
    const cached = await this.cache.get<ProjectAnalyticsDto>(key);
    if (cached) return cached;
    const fresh = await this.compute(projectId);
    await this.cache.set(key, fresh, ANALYTICS_CACHE_SECONDS);
    return fresh;
  }

  private async compute(projectId: string): Promise<ProjectAnalyticsDto> {
    const now = this.now();
    const [counts, overdue, unassigned, completions, repository] = await Promise.all([
      this.repo.statusCounts(projectId),
      this.repo.overdueCount(projectId, now),
      this.repo.unassignedCount(projectId),
      this.repo.completions(projectId, new Date(now.getTime() - 56 * DAY_MS)),
      this.github.findRepositoryByProject(projectId),
    ]);

    const byStatus = Object.fromEntries(
      ANALYTICS_STATUSES.map((s) => [s, counts[s] ?? 0]),
    ) as ProjectAnalyticsDto['tasks']['byStatus'];

    const monthAgo = now.getTime() - 30 * DAY_MS;
    const lead = completions
      .filter((c) => c.doneAt.getTime() >= monthAgo)
      .map((c) => Math.max(0, daysBetween(c.createdAt, c.doneAt)));

    let pullRequests: ProjectAnalyticsDto['pullRequests'] = null;
    let ci: ProjectAnalyticsDto['ci'] = null;
    if (repository) {
      const [prs, { runs, last }] = await Promise.all([
        this.repo.pullRequestStats(repository.id, now),
        this.repo.ciRuns(repository.id, now),
      ]);
      pullRequests = prs;
      const finished = runs.filter((r) => r.status === 'completed');
      const minutes = finished.flatMap((r) =>
        r.runStartedAt ? [(r.githubUpdatedAt.getTime() - r.runStartedAt.getTime()) / 60_000] : [],
      );
      ci = {
        runsLast30Days: runs.length,
        passRate: passRate(finished.map((r) => r.conclusion)),
        averageMinutes: round1(average(minutes)),
        lastRun: last
          ? {
              name: last.name,
              status: last.status,
              conclusion: last.conclusion,
              url: last.url,
              updatedAt: last.githubUpdatedAt.toISOString(),
            }
          : null,
      };
    }

    return {
      generatedAt: now.toISOString(),
      tasks: {
        total: Object.values(byStatus).reduce((a, b) => a + b, 0),
        byStatus,
        overdue,
        unassigned,
      },
      throughput: weeklyCounts(
        completions.map((c) => c.doneAt),
        now,
      ),
      leadTime: {
        completedCount: lead.length,
        averageDays: round1(average(lead)),
        medianDays: round1(median(lead)),
      },
      pullRequests,
      ci,
    };
  }
}
