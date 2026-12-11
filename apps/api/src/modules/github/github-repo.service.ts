import {
  extractTaskKeys,
  type ConnectRepositoryInput,
  type ProjectRepositoryDto,
  type SyncResultDto,
  type TaskGitHubDto,
} from '@devflow/shared';
import { AppError, notFound } from '../../common/errors';
import type { GitHubRepository, Project } from '../../generated/prisma/client';
import type { GitHubAccountService } from './github-account.service';
import type { GitHubDataRepository } from './github.repository';

/** Connecting a GitHub repository to a project, syncing it, and reading task links. */
export class GitHubRepoService {
  constructor(
    private readonly data: GitHubDataRepository,
    private readonly accounts: GitHubAccountService,
  ) {}

  private async toDto(repo: GitHubRepository): Promise<ProjectRepositoryDto> {
    const counts = await this.data.counts(repo.id);
    return {
      owner: repo.owner,
      name: repo.name,
      url: repo.url,
      defaultBranch: repo.defaultBranch,
      commitCount: counts.commits,
      pullRequestCount: counts.pullRequests,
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
      repo = await this.data.createRepository(project.id, info);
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
    const result = sync ? await this.runSync(project, repo, userId) : null;
    return { repository: await this.toDto(repo), sync: result };
  }

  async disconnect(project: Project): Promise<void> {
    const repo = await this.data.findRepositoryByProject(project.id);
    if (!repo) throw notFound('No repository is connected to this project');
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
    // Only keys that carry THIS project's key count: `OTHER-5` or `UTF-8` never link anything here.
    const refsFor = (text: string) =>
      extractTaskKeys(text)
        .filter((r) => r.projectKey === project.key)
        .map((r) => r.number);

    const { linksCreated } = await this.data.saveSync({
      repositoryId: repo.id,
      projectId: project.id,
      commits,
      pulls,
      refsFor,
    });
    return { commits: commits.length, pullRequests: pulls.length, linksCreated };
  }

  async linksForTask(project: Project, taskId: string): Promise<TaskGitHubDto> {
    // The task must be a live task of the project that was already authorised for this request.
    if (!(await this.data.findTaskInProject(project.id, taskId))) throw notFound('Task not found');
    const { commits, pullRequests } = await this.data.linksForTask(taskId);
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
      })),
    };
  }
}
