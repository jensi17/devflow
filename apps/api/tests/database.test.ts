import { createTestPrisma, resetDatabase } from './helpers/db';
import type { PrismaClient } from '../src/db/client';

const prisma: PrismaClient = createTestPrisma();

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

// ---- small factories -------------------------------------------------------------------------

let counter = 0;
const uid = () => `${Date.now()}-${++counter}`;

async function makeUser(email = `user-${uid()}@test.dev`) {
  return prisma.user.create({ data: { email, name: 'Test User', passwordHash: 'x' } });
}

async function makeWorkspace(ownerId: string, slug = `ws-${uid()}`) {
  return prisma.workspace.create({
    data: {
      name: slug,
      slug,
      createdById: ownerId,
      members: { create: { userId: ownerId, role: 'ADMIN' } },
    },
  });
}

async function makeProject(workspaceId: string, key = 'DEV') {
  return prisma.project.create({ data: { workspaceId, key, name: `Project ${key}` } });
}

async function makeRepo(projectId: string) {
  return prisma.gitHubRepository.create({
    data: {
      projectId,
      githubRepoId: BigInt(Date.now() + ++counter),
      owner: 'acme',
      name: 'repo',
      url: 'https://github.com/acme/repo',
      defaultBranch: 'main',
    },
  });
}

// ---- tests -----------------------------------------------------------------------------------

describe('connection', () => {
  it('connects and runs a query', async () => {
    const rows = await prisma.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    expect(rows[0]?.ok).toBe(1);
  });
});

describe('task numbering', () => {
  it('rejects a duplicate (projectId, number)', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    const project = await makeProject(ws.id);
    const data = { projectId: project.id, number: 1, title: 't', creatorId: user.id };
    await prisma.task.create({ data });
    await expect(prisma.task.create({ data })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('allocates unique sequential numbers under concurrency', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    const project = await makeProject(ws.id);

    // Same allocation pattern the task service will use: atomic increment inside a transaction.
    const create = (i: number) =>
      prisma.$transaction(async (tx) => {
        const { nextTaskNumber } = await tx.project.update({
          where: { id: project.id },
          data: { nextTaskNumber: { increment: 1 } },
          select: { nextTaskNumber: true },
        });
        return tx.task.create({
          data: {
            projectId: project.id,
            number: nextTaskNumber - 1,
            title: `task ${i}`,
            creatorId: user.id,
          },
        });
      });

    const tasks = await Promise.all(Array.from({ length: 20 }, (_, i) => create(i)));
    const numbers = tasks.map((t) => t.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('rejects number < 1 and a task that is its own parent', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    const project = await makeProject(ws.id);
    await expect(
      prisma.task.create({
        data: { projectId: project.id, number: 0, title: 't', creatorId: user.id },
      }),
    ).rejects.toThrow();

    const task = await prisma.task.create({
      data: { projectId: project.id, number: 1, title: 't', creatorId: user.id },
    });
    await expect(
      prisma.task.update({ where: { id: task.id }, data: { parentId: task.id } }),
    ).rejects.toThrow();
  });
});

describe('project keys', () => {
  it('allows the same key in different workspaces but not within one', async () => {
    const user = await makeUser();
    const wsA = await makeWorkspace(user.id);
    const wsB = await makeWorkspace(user.id);
    await makeProject(wsA.id, 'DEV');
    await expect(makeProject(wsB.id, 'DEV')).resolves.toBeDefined();
    await expect(makeProject(wsA.id, 'DEV')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects malformed keys', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    await expect(makeProject(ws.id, 'dev')).rejects.toThrow();
    await expect(makeProject(ws.id, 'D')).rejects.toThrow();
    await expect(makeProject(ws.id, '1DEV')).rejects.toThrow();
  });
});

describe('project members stay inside the project workspace (condition 2)', () => {
  it('accepts a user who is a member of the project workspace', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    const project = await makeProject(ws.id);
    await expect(
      prisma.projectMember.create({
        data: { projectId: project.id, workspaceId: ws.id, userId: user.id },
      }),
    ).resolves.toBeDefined();
  });

  it('rejects a user who belongs only to a different workspace', async () => {
    const owner = await makeUser();
    const outsider = await makeUser();
    const wsA = await makeWorkspace(owner.id);
    const wsB = await makeWorkspace(outsider.id);
    const projectA = await makeProject(wsA.id);

    // Honest attempt: outsider is in wsB, not wsA, so (wsA, outsider) has no WorkspaceMember row.
    await expect(
      prisma.projectMember.create({
        data: { projectId: projectA.id, workspaceId: wsA.id, userId: outsider.id },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    // Sneaky attempt: claim wsB so the user check passes; the project/workspace pair must fail.
    await expect(
      prisma.projectMember.create({
        data: { projectId: projectA.id, workspaceId: wsB.id, userId: outsider.id },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('removes project memberships when the workspace member is removed', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    const project = await makeProject(ws.id);
    await prisma.projectMember.create({
      data: { projectId: project.id, workspaceId: ws.id, userId: user.id },
    });
    await prisma.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: user.id } },
    });
    expect(await prisma.projectMember.count({ where: { projectId: project.id } })).toBe(0);
  });
});

describe('GitHub duplicate prevention', () => {
  it('rejects a duplicate commit (repositoryId, sha)', async () => {
    const user = await makeUser();
    const project = await makeProject((await makeWorkspace(user.id)).id);
    const repo = await makeRepo(project.id);
    const data = {
      repositoryId: repo.id,
      sha: 'abc123',
      message: 'DEV-1 x',
      authorName: 'a',
      url: 'u',
      committedAt: new Date(),
    };
    await prisma.gitHubCommit.create({ data });
    await expect(prisma.gitHubCommit.create({ data })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a duplicate pull request (repositoryId, number)', async () => {
    const user = await makeUser();
    const project = await makeProject((await makeWorkspace(user.id)).id);
    const repo = await makeRepo(project.id);
    const data = {
      repositoryId: repo.id,
      number: 1,
      title: 't',
      state: 'OPEN' as const,
      headBranch: 'a',
      baseBranch: 'main',
      authorLogin: 'x',
      url: 'u',
      githubUpdatedAt: new Date(),
    };
    await prisma.gitHubPullRequest.create({ data });
    await expect(prisma.gitHubPullRequest.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('rejects a duplicate webhook deliveryId', async () => {
    const data = { deliveryId: 'delivery-1', eventType: 'push', payload: {} };
    await prisma.gitHubWebhookEvent.create({ data });
    await expect(prisma.gitHubWebhookEvent.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('stores new webhook events as RECEIVED and not yet enqueued (outbox)', async () => {
    const event = await prisma.gitHubWebhookEvent.create({
      data: { deliveryId: 'delivery-2', eventType: 'push', payload: {} },
    });
    expect(event.status).toBe('RECEIVED');
    expect(event.enqueuedAt).toBeNull();
  });
});

describe('task <-> GitHub links', () => {
  async function setup() {
    const user = await makeUser();
    const project = await makeProject((await makeWorkspace(user.id)).id);
    const repo = await makeRepo(project.id);
    const task = await prisma.task.create({
      data: { projectId: project.id, number: 1, title: 't', creatorId: user.id },
    });
    const commit = await prisma.gitHubCommit.create({
      data: {
        repositoryId: repo.id,
        sha: 'sha1',
        message: 'm',
        authorName: 'a',
        url: 'u',
        committedAt: new Date(),
      },
    });
    return { task, commit };
  }

  it('rejects the same task-commit link twice', async () => {
    const { task, commit } = await setup();
    await prisma.taskGitHubLink.create({ data: { taskId: task.id, commitId: commit.id } });
    await expect(
      prisma.taskGitHubLink.create({ data: { taskId: task.id, commitId: commit.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a link with no target', async () => {
    const { task } = await setup();
    await expect(prisma.taskGitHubLink.create({ data: { taskId: task.id } })).rejects.toThrow();
  });
});

describe('other integrity rules', () => {
  it('rejects a non-lowercase email', async () => {
    await expect(
      prisma.user.create({ data: { email: 'Mixed@Case.dev', name: 'x', passwordHash: 'x' } }),
    ).rejects.toThrow();
  });

  it('rejects duplicate notifications for the same user and dedupeKey', async () => {
    const user = await makeUser();
    const ws = await makeWorkspace(user.id);
    const data = {
      workspaceId: ws.id,
      userId: user.id,
      type: 'PR_MERGED',
      title: 't',
      dedupeKey: 'pr-merged:delivery-1',
    };
    await prisma.notification.create({ data });
    await expect(prisma.notification.create({ data })).rejects.toMatchObject({ code: 'P2002' });
  });
});
