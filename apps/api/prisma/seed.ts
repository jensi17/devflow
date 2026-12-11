/**
 * Demo seed: one realistic workspace so every screen has data from day one.
 * DEV-ONLY. Refuses to run in production.
 *
 * Demo users share one password, taken from SEED_DEMO_PASSWORD (default documented in
 * docs/LOCAL_SETUP.md). It is a public demo value, never a real credential.
 */
import path from 'node:path';
import argon2 from 'argon2';
import dotenv from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient, TaskPriority, TaskStatus } from '../src/generated/prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'DevFlow-Demo-1!';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed a production database.');
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    if (await prisma.workspace.findUnique({ where: { slug: 'acme-engineering' } })) {
      console.log(
        'Seed data already present. Run `pnpm --filter @devflow/api db:reset` to reseed.',
      );
      return;
    }
    await seed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function seed(prisma: PrismaClient) {
  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });

  const [priya, marcus, sofia, outsider] = await Promise.all(
    [
      { email: 'priya@acme.dev', name: 'Priya Sharma' },
      { email: 'marcus@acme.dev', name: 'Marcus Lee' },
      { email: 'sofia@acme.dev', name: 'Sofia Rossi' },
      // Belongs to a different workspace; used to demonstrate and test isolation.
      { email: 'olga@rival.dev', name: 'Olga Petrova' },
    ].map((u) => prisma.user.create({ data: { ...u, passwordHash } })),
  );

  const workspace = await prisma.workspace.create({
    data: {
      name: 'Acme Engineering',
      slug: 'acme-engineering',
      createdById: priya!.id,
      members: {
        create: [
          { userId: priya!.id, role: 'ADMIN' },
          { userId: marcus!.id, role: 'MANAGER' },
          { userId: sofia!.id, role: 'DEVELOPER' },
        ],
      },
    },
  });

  await prisma.workspace.create({
    data: {
      name: 'Rival Co',
      slug: 'rival-co',
      createdById: outsider!.id,
      members: { create: [{ userId: outsider!.id, role: 'ADMIN' }] },
    },
  });

  // Projects. onPrMergedStatus on DEV turns the "merged PR moves the task" rule ON.
  const dev = await prisma.project.create({
    data: {
      workspaceId: workspace.id,
      key: 'DEV',
      name: 'DevFlow Platform',
      description: 'Core product: auth, boards and GitHub integration.',
      onPrMergedStatus: 'DONE',
    },
  });
  const web = await prisma.project.create({
    data: {
      workspaceId: workspace.id,
      key: 'WEB',
      name: 'Marketing Site',
      description: 'Public website and docs.',
    },
  });

  // Project members (the composite FKs guarantee each is also a workspace member).
  await prisma.projectMember.createMany({
    data: [
      ...[priya!, marcus!, sofia!].map((u) => ({
        projectId: dev.id,
        workspaceId: workspace.id,
        userId: u.id,
      })),
      ...[priya!, marcus!].map((u) => ({
        projectId: web.id,
        workspaceId: workspace.id,
        userId: u.id,
      })),
    ],
  });

  const labels = await Promise.all(
    [
      { name: 'bug', color: '#ef4444' },
      { name: 'feature', color: '#3b82f6' },
      { name: 'security', color: '#f59e0b' },
      { name: 'tech-debt', color: '#8b5cf6' },
    ].map((l) => prisma.label.create({ data: { projectId: dev.id, ...l } })),
  );
  const label = (name: string) => labels.find((l) => l.name === name)!.id;

  /** Same allocation the real task service will use: atomic increment under a row lock. */
  async function createTask(
    projectId: string,
    data: {
      title: string;
      description?: string;
      status: TaskStatus;
      priority: TaskPriority;
      assigneeId?: string;
      creatorId: string;
      parentId?: string;
      dueDate?: Date;
      labelIds?: string[];
    },
  ) {
    return prisma.$transaction(async (tx) => {
      const { nextTaskNumber } = await tx.project.update({
        where: { id: projectId },
        data: { nextTaskNumber: { increment: 1 } },
        select: { nextTaskNumber: true },
      });
      const { labelIds, ...rest } = data;
      return tx.task.create({
        data: {
          ...rest,
          projectId,
          number: nextTaskNumber - 1, // value before the increment
          position: nextTaskNumber - 1,
          labels: labelIds ? { create: labelIds.map((labelId) => ({ labelId })) } : undefined,
        },
      });
    });
  }

  const daysFromNow = (d: number) => new Date(Date.now() + d * 86_400_000);

  const t1 = await createTask(dev.id, {
    title: 'Set up monorepo and CI',
    status: 'DONE',
    priority: 'HIGH',
    assigneeId: priya!.id,
    creatorId: priya!.id,
    labelIds: [label('tech-debt')],
  });
  const t2 = await createTask(dev.id, {
    title: 'Add auth middleware',
    description: 'Verify the access token and load workspace membership on every request.',
    status: 'IN_REVIEW',
    priority: 'URGENT',
    assigneeId: sofia!.id,
    creatorId: marcus!.id,
    dueDate: daysFromNow(2),
    labelIds: [label('feature'), label('security')],
  });
  const t3 = await createTask(dev.id, {
    title: 'Refresh token rotation with reuse detection',
    status: 'IN_PROGRESS',
    priority: 'HIGH',
    assigneeId: sofia!.id,
    creatorId: marcus!.id,
    dueDate: daysFromNow(5),
    labelIds: [label('security')],
  });
  await createTask(dev.id, {
    title: 'Write rotation unit tests',
    status: 'TODO',
    priority: 'MEDIUM',
    assigneeId: sofia!.id,
    creatorId: sofia!.id,
    parentId: t3.id,
  });
  await createTask(dev.id, {
    title: 'Kanban board drag and drop',
    status: 'TODO',
    priority: 'MEDIUM',
    assigneeId: marcus!.id,
    creatorId: marcus!.id,
    labelIds: [label('feature')],
  });
  await createTask(dev.id, {
    title: 'Webhook signature check rejects tampered bodies',
    status: 'BACKLOG',
    priority: 'HIGH',
    creatorId: priya!.id,
    labelIds: [label('bug'), label('security')],
  });
  await createTask(dev.id, {
    title: 'Fix overdue badge on task cards',
    status: 'TODO',
    priority: 'LOW',
    assigneeId: sofia!.id,
    creatorId: marcus!.id,
    dueDate: daysFromNow(-3), // overdue, so analytics has something to show
    labelIds: [label('bug')],
  });
  await createTask(web.id, {
    title: 'Landing page hero copy',
    status: 'IN_PROGRESS',
    priority: 'MEDIUM',
    assigneeId: marcus!.id,
    creatorId: priya!.id,
  });
  await createTask(web.id, {
    title: 'Publish docs site',
    status: 'BACKLOG',
    priority: 'LOW',
    creatorId: priya!.id,
  });

  await prisma.taskComment.createMany({
    data: [
      { taskId: t2.id, authorId: marcus!.id, body: 'Please also cover the expired-token case.' },
      { taskId: t2.id, authorId: sofia!.id, body: 'Done, added tests for expiry and tampering.' },
    ],
  });

  // GitHub data for the DEV project: a repo, commits and a merged PR, linked to tasks.
  const repo = await prisma.gitHubRepository.create({
    data: {
      projectId: dev.id,
      githubRepoId: BigInt(900_000_001),
      owner: 'acme',
      name: 'devflow-demo',
      url: 'https://github.com/acme/devflow-demo',
      defaultBranch: 'main',
    },
  });
  const commit = await prisma.gitHubCommit.create({
    data: {
      repositoryId: repo.id,
      sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      message: 'DEV-2 Add auth middleware',
      authorName: 'Sofia Rossi',
      authorLogin: 'sofia-rossi',
      branch: 'feature/auth',
      url: 'https://github.com/acme/devflow-demo/commit/a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      committedAt: daysFromNow(-1),
    },
  });
  const pr = await prisma.gitHubPullRequest.create({
    data: {
      repositoryId: repo.id,
      number: 7,
      title: 'Fixes DEV-1: monorepo and CI',
      state: 'MERGED',
      headBranch: 'feature/monorepo',
      baseBranch: 'main',
      authorLogin: 'priya-sharma',
      url: 'https://github.com/acme/devflow-demo/pull/7',
      reviewStatus: 'APPROVED',
      mergedAt: daysFromNow(-4),
      githubUpdatedAt: daysFromNow(-4),
    },
  });
  await prisma.taskGitHubLink.createMany({
    data: [
      { taskId: t2.id, commitId: commit.id },
      { taskId: t1.id, pullRequestId: pr.id },
    ],
  });
  await prisma.taskActivity.createMany({
    data: [
      { taskId: t2.id, type: 'COMMIT_LINKED', meta: { sha: commit.sha } as Prisma.InputJsonValue },
      { taskId: t1.id, type: 'PR_MERGED', meta: { number: 7 } as Prisma.InputJsonValue },
    ],
  });

  await prisma.notification.create({
    data: {
      workspaceId: workspace.id,
      userId: priya!.id,
      type: 'PR_MERGED',
      title: 'PR #7 merged and DEV-1 moved to Done',
      dedupeKey: 'seed:pr-merged:7',
    },
  });
  await prisma.activityLog.create({
    data: {
      workspaceId: workspace.id,
      actorId: priya!.id,
      action: 'WORKSPACE_CREATED',
      entityType: 'Workspace',
      entityId: workspace.id,
    },
  });

  console.log('Seeded workspace "Acme Engineering" (projects DEV, WEB).');
  console.log(
    'Demo logins: priya@acme.dev (ADMIN), marcus@acme.dev (MANAGER), sofia@acme.dev (DEVELOPER).',
  );
  console.log('Demo password: value of SEED_DEMO_PASSWORD (see docs/LOCAL_SETUP.md).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
