import type {
  GitHubAccount,
  GitHubRepository,
  GitHubWorkflowRun,
  PrismaClient,
} from '../../generated/prisma/client';
import type { GitHubCommitInfo, GitHubPullInfo, GitHubRepoInfo } from './github.client';
import type { TaskStatus } from '../../generated/prisma/enums';
import { computeReviewStatus, type ReviewState } from '../webhooks/review-status';

/** What is searched for task keys in a pull request. */
export const pullText = (p: Pick<GitHubPullInfo, 'title' | 'headBranch' | 'body'>) =>
  `${p.title} ${p.headBranch} ${p.body ?? ''}`;

/** All GitHub-related database access. Nothing outside this file touches Prisma for these tables. */
/** A task touched by a pull request event. */
export interface MovedTask {
  id: string;
  status: string;
  number: number;
  title: string;
  assigneeId: string | null;
}

export class GitHubDataRepository {
  constructor(private readonly prisma: PrismaClient) {}

  // ───── account (one per DevFlow user) ─────

  findAccount(userId: string): Promise<GitHubAccount | null> {
    return this.prisma.gitHubAccount.findUnique({ where: { userId } });
  }

  upsertAccount(input: {
    userId: string;
    githubUserId: number;
    login: string;
    encryptedToken: string;
    scopes: string;
  }): Promise<GitHubAccount> {
    const data = {
      githubUserId: BigInt(input.githubUserId),
      login: input.login,
      encryptedToken: input.encryptedToken,
      scopes: input.scopes,
    };
    return this.prisma.gitHubAccount.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId, ...data },
      update: data,
    });
  }

  async deleteAccount(userId: string): Promise<void> {
    await this.prisma.gitHubAccount.deleteMany({ where: { userId } });
  }

  // ───── repository connected to a project ─────

  findRepositoryByProject(projectId: string): Promise<GitHubRepository | null> {
    return this.prisma.gitHubRepository.findFirst({ where: { projectId } });
  }

  /** A repository with the project fields the webhook worker needs. */
  findRepositoryWithProject(id: string) {
    return this.prisma.gitHubRepository.findUnique({
      where: { id },
      include: {
        project: {
          select: {
            id: true,
            key: true,
            workspaceId: true,
            onPrMergedStatus: true,
            deletedAt: true,
          },
        },
      },
    });
  }

  findRepositoryByGitHubId(githubRepoId: number): Promise<GitHubRepository | null> {
    return this.prisma.gitHubRepository.findUnique({
      where: { githubRepoId: BigInt(githubRepoId) },
    });
  }

  createRepository(
    projectId: string,
    repo: GitHubRepoInfo,
    webhookSecretEnc: string | null = null,
  ): Promise<GitHubRepository> {
    return this.prisma.gitHubRepository.create({
      data: {
        projectId,
        webhookSecretEnc,
        githubRepoId: BigInt(repo.id),
        owner: repo.owner,
        name: repo.name,
        url: repo.url,
        defaultBranch: repo.defaultBranch,
      },
    });
  }

  async deleteRepository(id: string): Promise<void> {
    // Commits, pull requests and links cascade with the repository.
    await this.prisma.gitHubRepository.delete({ where: { id } });
  }

  async setWebhook(id: string, webhookId: number | null, secretEnc?: string): Promise<void> {
    await this.prisma.gitHubRepository.update({
      where: { id },
      data: {
        webhookId: webhookId === null ? null : BigInt(webhookId),
        ...(secretEnc ? { webhookSecretEnc: secretEnc } : {}),
      },
    });
  }

  /** How the webhook pipeline is doing for one repository. */
  async webhookHealth(repositoryId: string) {
    const [failed, pending, last] = await Promise.all([
      this.prisma.gitHubWebhookEvent.count({ where: { repositoryId, status: 'FAILED' } }),
      this.prisma.gitHubWebhookEvent.count({ where: { repositoryId, status: 'RECEIVED' } }),
      this.prisma.gitHubWebhookEvent.findFirst({
        where: { repositoryId },
        orderBy: { receivedAt: 'desc' },
        select: { receivedAt: true },
      }),
    ]);
    return { failed, pending, lastEventAt: last?.receivedAt ?? null };
  }

  async counts(repositoryId: string): Promise<{ commits: number; pullRequests: number }> {
    const [commits, pullRequests] = await Promise.all([
      this.prisma.gitHubCommit.count({ where: { repositoryId } }),
      this.prisma.gitHubPullRequest.count({ where: { repositoryId } }),
    ]);
    return { commits, pullRequests };
  }

  // ───── sync ─────

  /**
   * Stores fetched commits and PRs, then links them to tasks. `refsFor` turns a piece of text into
   * the task numbers (of THIS project) that it mentions; it is passed in so this class stays
   * free of parsing rules.
   *
   * Everything runs in one transaction, so a failure half-way leaves no partial state.
   */
  async saveSync(input: {
    repositoryId: string;
    projectId: string;
    commits: GitHubCommitInfo[];
    pulls: GitHubPullInfo[];
    refsFor: (text: string) => number[];
  }): Promise<{ linksCreated: number; newlyMerged: number[] }> {
    const { repositoryId, projectId, commits, pulls, refsFor } = input;
    return this.prisma.$transaction(async (tx) => {
      // Commits never change, so existing ones are skipped.
      await tx.gitHubCommit.createMany({
        data: commits.map((c) => ({
          repositoryId,
          sha: c.sha,
          message: c.message,
          authorName: c.authorName,
          authorLogin: c.authorLogin,
          url: c.url,
          committedAt: new Date(c.committedAt),
          branch: c.branch ?? null,
        })),
        skipDuplicates: true,
      });

      // Pull requests do change. Only overwrite a stored row with data that is newer, so an old
      // answer arriving late (or this sync racing a webhook later) cannot roll a PR back.
      const existing = await tx.gitHubPullRequest.findMany({
        where: { repositoryId, number: { in: pulls.map((p) => p.number) } },
        select: { id: true, number: true, githubUpdatedAt: true, state: true },
      });
      const byNumber = new Map(existing.map((e) => [e.number, e]));
      // PRs that became MERGED because of THIS write (not ones already stored as merged).
      const newlyMerged: number[] = [];
      for (const p of pulls) {
        const fields = {
          title: p.title,
          state: p.state,
          headBranch: p.headBranch,
          baseBranch: p.baseBranch,
          authorLogin: p.authorLogin,
          url: p.url,
          mergedAt: p.mergedAt ? new Date(p.mergedAt) : null,
          githubUpdatedAt: new Date(p.updatedAt),
        };
        const row = byNumber.get(p.number);
        if (!row) {
          await tx.gitHubPullRequest.create({
            data: { repositoryId, number: p.number, ...fields },
          });
          if (p.state === 'MERGED') newlyMerged.push(p.number);
        } else if (row.githubUpdatedAt < fields.githubUpdatedAt) {
          await tx.gitHubPullRequest.update({ where: { id: row.id }, data: fields });
          if (p.state === 'MERGED' && row.state !== 'MERGED') newlyMerged.push(p.number);
        }
      }

      // Link by task number, only to live tasks of this project (other projects are never touched).
      const wanted = new Set<number>();
      for (const c of commits) refsFor(c.message).forEach((n) => wanted.add(n));
      for (const p of pulls) refsFor(pullText(p)).forEach((n) => wanted.add(n));
      if (wanted.size === 0) return { linksCreated: 0, newlyMerged };

      const tasks = await tx.task.findMany({
        where: { projectId, deletedAt: null, number: { in: [...wanted] } },
        select: { id: true, number: true },
      });
      const taskByNumber = new Map(tasks.map((t) => [t.number, t.id]));

      const commitRows = await tx.gitHubCommit.findMany({
        where: { repositoryId, sha: { in: commits.map((c) => c.sha) } },
        select: { id: true, sha: true },
      });
      const commitId = new Map(commitRows.map((c) => [c.sha, c.id]));
      const prRows = await tx.gitHubPullRequest.findMany({
        where: { repositoryId, number: { in: pulls.map((p) => p.number) } },
        select: { id: true, number: true },
      });
      const prId = new Map(prRows.map((p) => [p.number, p.id]));

      const links: { taskId: string; commitId?: string; pullRequestId?: string }[] = [];
      for (const c of commits) {
        const id = commitId.get(c.sha);
        for (const n of refsFor(c.message)) {
          const taskId = taskByNumber.get(n);
          if (id && taskId) links.push({ taskId, commitId: id });
        }
      }
      for (const p of pulls) {
        const id = prId.get(p.number);
        for (const n of refsFor(pullText(p))) {
          const taskId = taskByNumber.get(n);
          if (id && taskId) links.push({ taskId, pullRequestId: id });
        }
      }
      const created = await tx.taskGitHubLink.createMany({ data: links, skipDuplicates: true });
      return { linksCreated: created.count, newlyMerged };
    });
  }

  // ───── reviews ─────

  /** Stores one review and recomputes the pull request's overall review status from all of them. */
  async applyReview(input: {
    repositoryId: string;
    prNumber: number;
    review: { id: number; state: ReviewState; reviewer: string; submittedAt: Date };
    dismissed: boolean;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const pr = await tx.gitHubPullRequest.findUnique({
        where: {
          repositoryId_number: { repositoryId: input.repositoryId, number: input.prNumber },
        },
        select: { id: true },
      });
      if (!pr) return;
      const githubReviewId = BigInt(input.review.id);
      if (input.dismissed) {
        await tx.gitHubPullRequestReview.deleteMany({ where: { githubReviewId } });
      } else {
        const data = {
          state: input.review.state,
          reviewerLogin: input.review.reviewer,
          submittedAt: input.review.submittedAt,
        };
        await tx.gitHubPullRequestReview.upsert({
          where: { githubReviewId },
          create: { pullRequestId: pr.id, githubReviewId, ...data },
          update: data,
        });
      }
      const all = await tx.gitHubPullRequestReview.findMany({
        where: { pullRequestId: pr.id },
        select: { state: true, reviewerLogin: true, submittedAt: true },
      });
      await tx.gitHubPullRequest.update({
        where: { id: pr.id },
        data: { reviewStatus: computeReviewStatus(all) },
      });
    });
  }

  // ───── the "when a PR is merged" rule ─────

  /**
   * Moves the tasks linked to a merged PR to `target`, as a system action (no actor).
   * Tasks already in the target column, or already DONE, are left alone: automation never
   * reopens finished work. Cards go to the bottom of the target column.
   * Returns how many tasks moved.
   */
  async moveLinkedTasks(input: {
    projectId: string;
    repositoryId: string;
    prNumber: number;
    target: TaskStatus;
  }): Promise<MovedTask[]> {
    return this.prisma.$transaction(async (tx) => {
      // Same lock the board uses, so this cannot interleave with a user's drag.
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${input.projectId}::uuid FOR UPDATE`;
      const links = await tx.taskGitHubLink.findMany({
        where: {
          pullRequest: { repositoryId: input.repositoryId, number: input.prNumber },
          task: {
            deletedAt: null,
            projectId: input.projectId,
            status: { notIn: [input.target, 'DONE'] },
          },
        },
        select: {
          task: { select: { id: true, status: true, number: true, title: true, assigneeId: true } },
        },
      });
      if (links.length === 0) return [];
      const last = await tx.task.aggregate({
        where: { projectId: input.projectId, status: input.target, deletedAt: null },
        _max: { position: true },
      });
      let position = (last._max.position ?? 0) + 1024;
      for (const { task } of links) {
        await tx.task.update({ where: { id: task.id }, data: { status: input.target, position } });
        await tx.taskActivity.create({
          data: {
            taskId: task.id,
            actorId: null,
            type: 'STATUS_CHANGED',
            meta: {
              from: task.status,
              to: input.target,
              via: 'github_pull_request',
              pullRequest: input.prNumber,
            },
          },
        });
        position += 1024;
      }
      return links.map(({ task }) => task);
    });
  }

  /** Live tasks linked to a pull request: who to tell when it is reviewed. */
  async tasksLinkedToPullRequest(repositoryId: string, prNumber: number): Promise<MovedTask[]> {
    const links = await this.prisma.taskGitHubLink.findMany({
      where: {
        pullRequest: { repositoryId, number: prNumber },
        task: { deletedAt: null },
      },
      select: {
        task: { select: { id: true, status: true, number: true, title: true, assigneeId: true } },
      },
    });
    return links.map(({ task }) => task);
  }

  // ───── CI (GitHub Actions) ─────

  /**
   * Stores a workflow run. Like pull requests, an older update never overwrites a newer one, so
   * out-of-order deliveries (queued arriving after completed) cannot move a run backwards.
   * Returns false when the incoming data was stale and ignored.
   */
  async saveWorkflowRun(
    repositoryId: string,
    run: {
      githubRunId: number;
      name: string;
      status: string;
      conclusion: string | null;
      branch: string | null;
      headSha: string;
      url: string;
      runStartedAt: Date | null;
      githubUpdatedAt: Date;
    },
  ): Promise<boolean> {
    const existing = await this.prisma.gitHubWorkflowRun.findUnique({
      where: { githubRunId: BigInt(run.githubRunId) },
      select: { githubUpdatedAt: true },
    });
    if (existing && existing.githubUpdatedAt > run.githubUpdatedAt) return false;
    const data = { ...run, githubRunId: BigInt(run.githubRunId), repositoryId };
    await this.prisma.gitHubWorkflowRun.upsert({
      where: { githubRunId: data.githubRunId },
      create: data,
      update: data,
    });
    return true;
  }

  /** The newest run for each of the given branches. */
  async latestRunsByBranch(repositoryId: string, branches: string[]) {
    if (branches.length === 0) return new Map<string, GitHubWorkflowRun>();
    const runs = await this.prisma.gitHubWorkflowRun.findMany({
      where: { repositoryId, branch: { in: branches } },
      orderBy: { githubUpdatedAt: 'desc' },
      take: 200,
    });
    const latest = new Map<string, GitHubWorkflowRun>();
    for (const r of runs) if (r.branch && !latest.has(r.branch)) latest.set(r.branch, r);
    return latest;
  }

  /** Live tasks linked to OPEN pull requests from this branch: who to tell when its CI fails. */
  async tasksLinkedToBranch(repositoryId: string, branch: string): Promise<MovedTask[]> {
    const links = await this.prisma.taskGitHubLink.findMany({
      where: {
        pullRequest: { repositoryId, headBranch: branch, state: 'OPEN' },
        task: { deletedAt: null },
      },
      select: {
        task: { select: { id: true, status: true, number: true, title: true, assigneeId: true } },
      },
    });
    return links.map(({ task }) => task);
  }

  // ───── reading links for a task ─────

  findTaskInProject(projectId: string, taskId: string): Promise<{ id: string } | null> {
    return this.prisma.task.findFirst({
      where: { id: taskId, projectId, deletedAt: null },
      select: { id: true },
    });
  }

  async linksForTask(taskId: string) {
    const rows = await this.prisma.taskGitHubLink.findMany({
      where: { taskId },
      include: { commit: true, pullRequest: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      commits: rows.flatMap((r) => (r.commit ? [r.commit] : [])),
      pullRequests: rows.flatMap((r) => (r.pullRequest ? [r.pullRequest] : [])),
    };
  }
}
