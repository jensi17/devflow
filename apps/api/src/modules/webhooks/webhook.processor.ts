import { z } from 'zod';
import { logger } from '../../config/logger';
import type { GitHubCommitInfo, GitHubPullInfo } from '../github/github.client';
import type { GitHubDataRepository, MovedTask } from '../github/github.repository';
import type { NotificationService } from '../notifications/notification.service';
import { noopBus, type RealtimeBus } from '../realtime/realtime.bus';
import { taskRefsFor } from '../github/task-refs';
import type { WebhookRepository } from './webhook.repository';

/** After this many failed attempts an event is marked FAILED and left for a human. */
export const MAX_ATTEMPTS = 5;

/** An error that retrying cannot fix (bad payload, wrong repository). No further attempts. */
export class PermanentWebhookError extends Error {}

const repoRef = z.object({ id: z.number() });

const pullObject = z.object({
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  merged: z.boolean().optional(),
  merged_at: z.string().nullish(),
  html_url: z.string(),
  updated_at: z.string(),
  head: z.object({ ref: z.string() }),
  base: z.object({ ref: z.string() }),
  user: z.object({ login: z.string() }).nullish(),
});

const workflowRunPayload = z.object({
  action: z.string(),
  repository: repoRef,
  workflow_run: z.object({
    id: z.number(),
    name: z.string().nullish(),
    status: z.string(),
    conclusion: z.string().nullish(),
    head_branch: z.string().nullish(),
    head_sha: z.string(),
    html_url: z.string(),
    run_started_at: z.string().nullish(),
    updated_at: z.string(),
  }),
});

const pushPayload = z.object({
  ref: z.string(),
  deleted: z.boolean().optional(),
  repository: repoRef,
  commits: z.array(
    z.object({
      id: z.string(),
      message: z.string(),
      timestamp: z.string(),
      url: z.string(),
      author: z.object({ name: z.string().nullish(), username: z.string().nullish() }).nullish(),
    }),
  ),
});

const pullPayload = z.object({
  action: z.string(),
  repository: repoRef,
  pull_request: pullObject,
});

const reviewPayload = z.object({
  action: z.string(),
  repository: repoRef,
  pull_request: pullObject,
  review: z.object({
    id: z.number(),
    state: z.string(),
    user: z.object({ login: z.string() }).nullish(),
    submitted_at: z.string().nullish(),
  }),
});

type PullObject = z.infer<typeof pullObject>;

function toPullInfo(p: PullObject): GitHubPullInfo {
  const merged = Boolean(p.merged_at) || p.merged === true;
  return {
    number: p.number,
    title: p.title,
    body: p.body ?? null,
    state: merged ? 'MERGED' : p.state === 'open' ? 'OPEN' : 'CLOSED',
    headBranch: p.head.ref,
    baseBranch: p.base.ref,
    authorLogin: p.user?.login ?? 'ghost',
    url: p.html_url,
    mergedAt: p.merged_at ?? null,
    updatedAt: p.updated_at,
  };
}

function parse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload);
  if (!result.success) throw new PermanentWebhookError('Payload does not have the expected shape');
  return result.data;
}

/**
 * Turns one stored webhook event into database changes. Called by the queue worker.
 *
 * Must be IDEMPOTENT: the same event may run twice (the sweeper re-queues, pg-boss retries). That
 * holds because every write is an upsert or a skip-duplicates insert, a pull request is only
 * overwritten by newer GitHub data, and the merged-PR rule fires only on the transition to MERGED.
 */
export class WebhookProcessor {
  constructor(
    private readonly events: WebhookRepository,
    private readonly data: GitHubDataRepository,
    private readonly notifications: Pick<NotificationService, 'notify'> = {
      notify: async () => {},
    },
    private readonly bus: RealtimeBus = noopBus,
  ) {}

  /** Throws for retryable failures (so the queue retries); returns normally otherwise. */
  async process(eventId: string): Promise<void> {
    const event = await this.events.findEvent(eventId);
    if (!event || event.status !== 'RECEIVED') return; // already done, failed for good, or gone
    try {
      await this.dispatch({ ...event, eventId: event.id });
      await this.events.markProcessed(event.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      if (err instanceof PermanentWebhookError) {
        await this.events.markFailed(event.id, message);
        logger.warn(
          { eventId, eventType: event.eventType, reason: message },
          'Webhook event failed permanently',
        );
        return; // do not rethrow: retrying cannot help
      }
      await this.events.markAttemptFailed(event.id, message, MAX_ATTEMPTS);
      throw err; // let the queue retry with backoff
    }
  }

  private async dispatch(event: {
    eventId: string;
    repositoryId: string | null;
    eventType: string;
    payload: unknown;
  }) {
    if (!event.repositoryId) return; // the repository was unlinked meanwhile; nothing to update
    const repo = await this.data.findRepositoryWithProject(event.repositoryId);
    if (!repo || repo.project.deletedAt) return;

    switch (event.eventType) {
      case 'push':
        return this.onPush(repo, parse(pushPayload, event.payload));
      case 'pull_request':
        return this.onPullRequest(repo, parse(pullPayload, event.payload), event.eventId);
      case 'pull_request_review':
        return this.onReview(repo, parse(reviewPayload, event.payload), event.eventId);
      case 'workflow_run':
        return this.onWorkflowRun(repo, parse(workflowRunPayload, event.payload), event.eventId);
      default:
        return; // ping and events we did not subscribe to are acknowledged and ignored
    }
  }

  private assertSameRepository(repo: { githubRepoId: bigint }, payloadRepoId: number) {
    // The signature proves the delivery came for THIS repository's secret; this guards against a
    // misconfigured hook pointing one repository's payloads at another's URL.
    if (Number(repo.githubRepoId) !== payloadRepoId) {
      throw new PermanentWebhookError('Payload belongs to a different repository');
    }
  }

  private async onPush(repo: Repo, p: z.infer<typeof pushPayload>) {
    this.assertSameRepository(repo, p.repository.id);
    if (p.deleted || p.commits.length === 0) return;
    const branch = p.ref.startsWith('refs/heads/') ? p.ref.slice('refs/heads/'.length) : null;
    const commits: GitHubCommitInfo[] = p.commits.map((c) => ({
      sha: c.id,
      message: c.message,
      authorName: c.author?.name ?? c.author?.username ?? 'unknown',
      authorLogin: c.author?.username ?? null,
      url: c.url,
      committedAt: c.timestamp,
      branch,
    }));
    await this.data.saveSync({
      repositoryId: repo.id,
      projectId: repo.project.id,
      commits,
      pulls: [],
      refsFor: taskRefsFor(repo.project.key),
    });
  }

  private async onWorkflowRun(repo: Repo, p: z.infer<typeof workflowRunPayload>, eventId: string) {
    this.assertSameRepository(repo, p.repository.id);
    const run = p.workflow_run;
    const stored = await this.data.saveWorkflowRun(repo.id, {
      githubRunId: run.id,
      name: run.name ?? 'workflow',
      status: run.status,
      conclusion: run.conclusion ?? null,
      branch: run.head_branch ?? null,
      headSha: run.head_sha,
      url: run.html_url,
      runStartedAt: run.run_started_at ? new Date(run.run_started_at) : null,
      githubUpdatedAt: new Date(run.updated_at),
    });
    // A stale delivery changed nothing, so it must not announce anything either.
    if (!stored || run.status !== 'completed' || run.conclusion !== 'failure' || !run.head_branch) {
      return;
    }
    const tasks = await this.data.tasksLinkedToBranch(repo.id, run.head_branch);
    await this.notifyAssignees(repo, tasks, (t) => ({
      type: 'CI_FAILED',
      title: `CI failed on ${repo.project.key}-${t.number}`,
      body: `${run.name ?? 'workflow'} on ${run.head_branch}`,
      dedupeKey: `ci-failed:${eventId}:${t.id}`,
    }));
  }

  private async onPullRequest(repo: Repo, p: z.infer<typeof pullPayload>, eventId: string) {
    this.assertSameRepository(repo, p.repository.id);
    await this.savePullRequest(repo, p.pull_request, eventId);
  }

  private async onReview(repo: Repo, p: z.infer<typeof reviewPayload>, eventId: string) {
    this.assertSameRepository(repo, p.repository.id);
    // The review event carries the whole PR, so a review that arrives before the PR's own event
    // still finds a row to attach to.
    await this.savePullRequest(repo, p.pull_request, eventId);

    const state = p.review.state.toLowerCase();
    const dismissed = p.action === 'dismissed' || state === 'dismissed';
    const mapped =
      state === 'approved'
        ? 'APPROVED'
        : state === 'changes_requested'
          ? 'CHANGES_REQUESTED'
          : state === 'commented'
            ? 'COMMENTED'
            : null;
    if (!dismissed && !mapped) return; // e.g. "pending" (a draft review): not visible to others yet
    await this.data.applyReview({
      repositoryId: repo.id,
      prNumber: p.pull_request.number,
      review: {
        id: p.review.id,
        state: mapped ?? 'COMMENTED',
        reviewer: p.review.user?.login ?? 'ghost',
        submittedAt: new Date(p.review.submitted_at ?? p.pull_request.updated_at),
      },
      dismissed,
    });
    if (!dismissed && (mapped === 'APPROVED' || mapped === 'CHANGES_REQUESTED')) {
      await this.notifyReview(repo, p.pull_request.number, mapped, p.review.user?.login, eventId);
    }
  }

  private async notifyReview(
    repo: Repo,
    prNumber: number,
    verdict: 'APPROVED' | 'CHANGES_REQUESTED',
    reviewer: string | undefined,
    eventId: string,
  ) {
    const tasks = await this.data.tasksLinkedToPullRequest(repo.id, prNumber);
    await this.notifyAssignees(repo, tasks, (t) => ({
      type: 'PR_REVIEW',
      title:
        verdict === 'APPROVED'
          ? `PR #${prNumber} approved (${repo.project.key}-${t.number})`
          : `Changes requested on PR #${prNumber} (${repo.project.key}-${t.number})`,
      body: reviewer ? `Review by ${reviewer}` : null,
      dedupeKey: `pr-review:${eventId}:${t.id}`,
    }));
  }

  /** One notification per task assignee; unassigned tasks have nobody to tell. */
  private async notifyAssignees(
    repo: Repo,
    tasks: MovedTask[],
    build: (t: MovedTask) => {
      type: string;
      title: string;
      body: string | null;
      dedupeKey: string;
    },
  ) {
    await this.notifications.notify(
      tasks
        .filter((t) => t.assigneeId)
        .map((t) => ({
          workspaceId: repo.project.workspaceId,
          userId: t.assigneeId!,
          ...build(t),
          data: {
            projectId: repo.project.id,
            taskId: t.id,
            taskKey: `${repo.project.key}-${t.number}`,
          },
        })),
    );
  }

  private async savePullRequest(repo: Repo, pull: PullObject, eventId: string) {
    const info = toPullInfo(pull);
    const { newlyMerged } = await this.data.saveSync({
      repositoryId: repo.id,
      projectId: repo.project.id,
      commits: [],
      pulls: [info],
      refsFor: taskRefsFor(repo.project.key),
    });
    // The rule fires only on the transition to MERGED. A replayed or repeated event finds the PR
    // already merged, so a task someone later moved back by hand is not dragged forward again.
    if (newlyMerged.includes(info.number) && repo.project.onPrMergedStatus) {
      const moved = await this.data.moveLinkedTasks({
        projectId: repo.project.id,
        repositoryId: repo.id,
        prNumber: info.number,
        target: repo.project.onPrMergedStatus,
      });
      for (const t of moved) {
        this.bus.taskChanged({
          projectId: repo.project.id,
          taskId: t.id,
          change: 'moved',
          actorId: null,
        });
      }
      await this.notifyAssignees(repo, moved, (t) => ({
        type: 'PR_MERGED',
        title: `PR #${info.number} merged: ${repo.project.key}-${t.number} moved`,
        body: t.title,
        dedupeKey: `pr-merged:${eventId}:${t.id}`,
      }));
    }
  }
}

type Repo = NonNullable<Awaited<ReturnType<GitHubDataRepository['findRepositoryWithProject']>>>;
