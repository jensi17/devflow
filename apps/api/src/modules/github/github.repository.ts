import type { GitHubAccount, GitHubRepository, PrismaClient } from '../../generated/prisma/client';
import type { GitHubCommitInfo, GitHubPullInfo, GitHubRepoInfo } from './github.client';

/** All GitHub-related database access. Nothing outside this file touches Prisma for these tables. */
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

  findRepositoryByGitHubId(githubRepoId: number): Promise<GitHubRepository | null> {
    return this.prisma.gitHubRepository.findUnique({
      where: { githubRepoId: BigInt(githubRepoId) },
    });
  }

  createRepository(projectId: string, repo: GitHubRepoInfo): Promise<GitHubRepository> {
    return this.prisma.gitHubRepository.create({
      data: {
        projectId,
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
  }): Promise<{ linksCreated: number }> {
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
        })),
        skipDuplicates: true,
      });

      // Pull requests do change. Only overwrite a stored row with data that is newer, so an old
      // answer arriving late (or this sync racing a webhook later) cannot roll a PR back.
      const existing = await tx.gitHubPullRequest.findMany({
        where: { repositoryId, number: { in: pulls.map((p) => p.number) } },
        select: { id: true, number: true, githubUpdatedAt: true },
      });
      const byNumber = new Map(existing.map((e) => [e.number, e]));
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
        } else if (row.githubUpdatedAt < fields.githubUpdatedAt) {
          await tx.gitHubPullRequest.update({ where: { id: row.id }, data: fields });
        }
      }

      // Link by task number, only to live tasks of this project (other projects are never touched).
      const wanted = new Set<number>();
      for (const c of commits) refsFor(c.message).forEach((n) => wanted.add(n));
      for (const p of pulls) refsFor(`${p.title} ${p.headBranch}`).forEach((n) => wanted.add(n));
      if (wanted.size === 0) return { linksCreated: 0 };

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
        for (const n of refsFor(`${p.title} ${p.headBranch}`)) {
          const taskId = taskByNumber.get(n);
          if (id && taskId) links.push({ taskId, pullRequestId: id });
        }
      }
      const created = await tx.taskGitHubLink.createMany({ data: links, skipDuplicates: true });
      return { linksCreated: created.count };
    });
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
