import { randomBytes } from 'node:crypto';
import type {
  ConnectRepositoryInput,
  ProjectRepositoryDto,
  SyncResultDto,
  TaskGitHubDto,
} from '@devflow/shared';
import { AppError, notFound } from '../../common/errors';
import { encryptSecret } from '../../common/token-crypto';
import type { Env } from '../../config/env';
import { logger } from '../../config/logger';
import type { GitHubRepository, Project } from '../../generated/prisma/client';
import type { GitHubAccountService } from './github-account.service';
import type { GitHubDataRepository } from './github.repository';
import { isPublicUrl } from './public-url';
import { taskRefsFor } from './task-refs';

/** The GitHub events the pipeline understands (see webhook.processor.ts). */
export const WEBHOOK_EVENTS = ['push', 'pull_request', 'pull_request_review', 'workflow_run'];

/** Connecting a GitHub repository to a project, syncing it, webhooks, and reading task links. */
export class GitHubRepoService {
  constructor(
    private readonly data: GitHubDataRepository,
    private readonly accounts: GitHubAccountService,
    private readonly env: Env,
  ) {}

  private async toDto(repo: GitHubRepository): Promise<ProjectRepositoryDto> {
    const [counts, health] = await Promise.all([
      this.data.counts(repo.id),
      this.data.webhookHealth(repo.id),
    ]);
    return {
      owner: repo.owner,
      name: repo.name,
      url: repo.url,
      defaultBranch: repo.defaultBranch,
      commitCount: counts.commits,
      pullRequestCount: counts.pullRequests,
      webhook: {
        registered: repo.webhookId !== null,
        publicUrlConfigured: isPublicUrl(this.env.API_PUBLIC_URL),
        pendingEvents: health.pending,
        failedEvents: health.failed,
        lastEventAt: health.lastEventAt?.toISOString() ?? null,
      },
    };
  }

  async get(project: Project): Promise<ProjectRepositoryDto | null> {
    const repo = await this.data.findRepositoryByProject(project.id);
    return repo ? this.toDto(repo) : null;
  }

  /**
   * The client sends only owner and name. GitHub is asked, with the CALLER's token, whether that
   * repo exists and is visible to them; its answer (numeric id, canonical casing, URL) is what we
   * store. So nobody can attach a repository they cannot actually see.
   */
  async connect(
    project: Project,
    userId: string,
    input: ConnectRepositoryInput,
    sync = true,
  ): Promise<{ repository: ProjectRepositoryDto; sync: SyncResultDto | null }> {
    if (await this.data.findRepositoryByProject(project.id)) {
      throw new AppError(
        409,
        'REPOSITORY_ALREADY_CONNECTED',
        'This project already has a repository. Disconnect it first.',
      );
    }
    const client = await this.accounts.clientFor(userId);
    const info = await client.getRepo(input.owner, input.name);

    // One GitHub repository belongs to exactly one project (unique githubRepoId).
    if (await this.data.findRepositoryByGitHubId(info.id)) {
      throw new AppError(
        409,
        'REPOSITORY_IN_USE',
        'That repository is already connected to a project.',
      );
    }
    let repo: GitHubRepository;
    try {
      // Every repository gets its own random webhook secret, stored encrypted.
      repo = await this.data.createRepository(project.id, info, this.newEncryptedSecret());
    } catch (err) {
      // The checks above can both pass for two simultaneous requests; the unique constraints
      // (one repository per project, one project per repository) then reject the loser.
      if ((err as { code?: string }).code === 'P2002') {
        throw new AppError(
          409,
          'REPOSITORY_CONFLICT',
          'That repository or project was just connected by someone else.',
        );
      }
      throw err;
    }
    // Live updates are a bonus: if GitHub cannot reach us (local development) or refuses, the
    // repository is still connected and can be synced by hand.
    repo = await this.tryRegisterWebhook(repo, userId);
    const result = sync ? await this.runSync(project, repo, userId) : null;
    return { repository: await this.toDto(repo), sync: result };
  }

  private newEncryptedSecret(): string {
    return encryptSecret(randomBytes(32).toString('hex'), this.env.TOKEN_ENCRYPTION_KEY!);
  }

  /** Never throws: returns the repository, with `webhookId` set when registration worked. */
  private async tryRegisterWebhook(
    repo: GitHubRepository,
    userId: string,
  ): Promise<GitHubRepository> {
    try {
      return await this.registerWebhookFor(repo, userId);
    } catch (err) {
      logger.info(
        { repositoryId: repo.id, reason: err instanceof AppError ? err.code : 'unknown' },
        'Webhook not registered at connect time',
      );
      return repo;
    }
  }

  /** (Re)creates the webhook on GitHub with a fresh secret. */
  private async registerWebhookFor(
    repo: GitHubRepository,
    userId: string,
  ): Promise<GitHubRepository> {
    if (!isPublicUrl(this.env.API_PUBLIC_URL)) {
      // AWAITING CONFIG: GitHub's servers cannot call localhost.
      throw new AppError(
        409,
        'WEBHOOK_URL_NOT_PUBLIC',
        'GitHub cannot reach this server. Set API_PUBLIC_URL to a public https address (or use a tunnel) first.',
      );
    }
    const client = await this.accounts.clientFor(userId);
    // Replace an old hook instead of stacking duplicates (best effort: it may already be gone).
    if (repo.webhookId !== null) {
      await client
        .deleteWebhook(repo.owner, repo.name, Number(repo.webhookId))
        .catch(() => undefined);
    }
    const secret = randomBytes(32).toString('hex');
    const hook = await client.createWebhook(repo.owner, repo.name, {
      url: `${this.env.API_PUBLIC_URL}/api/v1/webhooks/github/${repo.id}`,
      secret,
      events: WEBHOOK_EVENTS,
    });
    const encrypted = encryptSecret(secret, this.env.TOKEN_ENCRYPTION_KEY!);
    await this.data.setWebhook(repo.id, hook.id, encrypted);
    return { ...repo, webhookId: BigInt(hook.id), webhookSecretEnc: encrypted };
  }

  async registerWebhook(project: Project, userId: string): Promise<ProjectRepositoryDto> {
    const repo = await this.data.findRepositoryByProject(project.id);
    if (!repo) throw notFound('No repository is connected to this project');
    return this.toDto(await this.registerWebhookFor(repo, userId));
  }

  async disconnect(project: Project, userId: string): Promise<void> {
    const repo = await this.data.findRepositoryByProject(project.id);
    if (!repo) throw notFound('No repository is connected to this project');
    // Remove our hook from GitHub too, so it stops sending events to a repository we forgot.
    // Best effort: the user may have no token, or the hook may already be deleted.
    if (repo.webhookId !== null) {
      try {
        const client = await this.accounts.clientFor(userId);
        await client.deleteWebhook(repo.owner, repo.name, Number(repo.webhookId));
      } catch {
        logger.info({ repositoryId: repo.id }, 'Could not delete the GitHub webhook on unlink');
      }
    }
    await this.data.deleteRepository(repo.id);
  }

  async sync(project: Project, userId: string): Promise<SyncResultDto> {
    const repo = await this.data.findRepositoryByProject(project.id);
    if (!repo) throw notFound('No repository is connected to this project');
    return this.runSync(project, repo, userId);
  }

  private async runSync(
    project: Project,
    repo: GitHubRepository,
    userId: string,
  ): Promise<SyncResultDto> {
    const client = await this.accounts.clientFor(userId);
    const [commits, pulls] = await Promise.all([
      client.listCommits(repo.owner, repo.name),
      client.listPulls(repo.owner, repo.name),
    ]);

    // A manual sync only records history. It never applies the "when a PR is merged" rule
    // (`newlyMerged` is ignored), otherwise connecting a repository would move every old task.
    const { linksCreated } = await this.data.saveSync({
      repositoryId: repo.id,
      projectId: project.id,
      commits,
      pulls,
      refsFor: taskRefsFor(project.key),
    });
    return { commits: commits.length, pullRequests: pulls.length, linksCreated };
  }

  async linksForTask(project: Project, taskId: string): Promise<TaskGitHubDto> {
    // The task must be a live task of the project that was already authorised for this request.
    if (!(await this.data.findTaskInProject(project.id, taskId))) throw notFound('Task not found');
    const { commits, pullRequests } = await this.data.linksForTask(taskId);
    const repo = await this.data.findRepositoryByProject(project.id);
    const runs = repo
      ? await this.data.latestRunsByBranch(
          repo.id,
          pullRequests.map((p) => p.headBranch),
        )
      : new Map();
    return {
      commits: commits.map((c) => ({
        sha: c.sha,
        message: c.message,
        authorName: c.authorName,
        url: c.url,
        committedAt: c.committedAt.toISOString(),
      })),
      pullRequests: pullRequests.map((p) => ({
        number: p.number,
        title: p.title,
        state: p.state,
        reviewStatus: p.reviewStatus,
        authorLogin: p.authorLogin,
        url: p.url,
        ci: runs.get(p.headBranch)
          ? {
              name: runs.get(p.headBranch)!.name,
              status: runs.get(p.headBranch)!.status,
              conclusion: runs.get(p.headBranch)!.conclusion,
              url: runs.get(p.headBranch)!.url,
              updatedAt: runs.get(p.headBranch)!.githubUpdatedAt.toISOString(),
            }
          : null,
      })),
    };
  }
}
