import request from 'supertest';
import { createApp } from '../src/app';
import { encryptSecret } from '../src/common/token-crypto';
import { createPrismaClient } from '../src/db/client';
import { GitHubDataRepository } from '../src/modules/github/github.repository';
import { NotificationRepository } from '../src/modules/notifications/notification.repository';
import { NotificationService } from '../src/modules/notifications/notification.service';
import type { RealtimeBus } from '../src/modules/realtime/realtime.bus';
import { WebhookProcessor } from '../src/modules/webhooks/webhook.processor';
import { WebhookRepository } from '../src/modules/webhooks/webhook.repository';
import { testEnv } from './helpers/app';
import { makeTeam, makeUser, prisma, type TestUser } from './helpers/world';
import { getTestDatabaseUrl } from './setup/test-env';

const KEY = 'c'.repeat(64);
const env = testEnv({ TOKEN_ENCRYPTION_KEY: KEY });
const db = createPrismaClient(getTestDatabaseUrl());

/** Records what would be pushed to browsers. */
class RecordingBus implements RealtimeBus {
  tasks: { projectId: string; taskId: string; change: string; actorId: string | null }[] = [];
  notified: { userId: string; id: string }[] = [];
  taskChanged(e: RecordingBus['tasks'][number]) {
    this.tasks.push(e);
  }
  notificationCreated(userId: string, id: string) {
    this.notified.push({ userId, id });
  }
}
const bus = new RecordingBus();
const app = createApp(env, { prisma: db, bus });
const notifications = new NotificationService(new NotificationRepository(db), bus);
const processor = new WebhookProcessor(
  new WebhookRepository(db),
  new GitHubDataRepository(db),
  notifications,
  bus,
);

const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, user: TestUser) =>
  request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${user.token}`);
const mk = async (base: string, user: TestUser, body: Record<string, unknown> = {}) =>
  (await api('post', `${base}/tasks`, user).send({ title: 'A task', ...body })).body.data.task as {
    id: string;
    key: string;
  };
const mine = async (user: TestUser) => (await api('get', '/notifications', user)).body.data;

beforeEach(() => {
  bus.tasks = [];
  bus.notified = [];
});
afterAll(async () => {
  await db.$disconnect();
  await prisma.$disconnect();
});

describe('task notifications', () => {
  it('notifies a new assignee, but never about your own action', async () => {
    const t = await makeTeam();
    await mk(t.base, t.manager, { assigneeId: t.manager.id }); // self-assigned
    expect((await mine(t.manager)).unreadCount).toBe(0);

    await mk(t.base, t.manager, { title: 'Review me', assigneeId: t.dev.id });
    const data = await mine(t.dev);
    expect(data.unreadCount).toBe(1);
    expect(data.notifications[0]).toMatchObject({
      type: 'TASK_ASSIGNED',
      body: 'Review me',
      read: false,
    });
    expect(bus.notified.map((n) => n.userId)).toEqual([t.dev.id]);
  });

  it('notifies on reassignment only when the assignee really changes', async () => {
    const t = await makeTeam();
    const task = await mk(t.base, t.manager);
    await api('patch', `${t.base}/tasks/${task.id}`, t.manager).send({ assigneeId: t.dev.id });
    await api('patch', `${t.base}/tasks/${task.id}`, t.manager).send({
      assigneeId: t.dev.id,
      title: 'renamed',
    });
    await api('patch', `${t.base}/tasks/${task.id}`, t.manager).send({ priority: 'HIGH' });
    expect((await mine(t.dev)).unreadCount).toBe(1);
    await api('patch', `${t.base}/tasks/${task.id}`, t.manager).send({ assigneeId: t.dev2.id });
    expect((await mine(t.dev2)).unreadCount).toBe(1);
  });

  it('notifies the assignee and creator about a comment, never its author', async () => {
    const t = await makeTeam();
    const task = await mk(t.base, t.manager, { assigneeId: t.dev2.id }); // manager created, dev2 assigned
    await api('post', `${t.base}/tasks/${task.id}/comments`, t.dev2).send({ body: 'On it' });
    const toCreator = await mine(t.manager);
    expect(toCreator.notifications.some((n: { type: string }) => n.type === 'TASK_COMMENTED')).toBe(
      true,
    );
    expect(
      (await mine(t.dev2)).notifications.some((n: { type: string }) => n.type === 'TASK_COMMENTED'),
    ).toBe(false);
  });

  it('a failing push or notification never fails the request that caused it', async () => {
    const t = await makeTeam();
    const broken = new NotificationService(
      {
        createMany: async () => {
          throw new Error('db down');
        },
      } as unknown as NotificationRepository,
      bus,
    );
    await expect(
      broken.notify([
        { workspaceId: t.ws.id, userId: t.dev.id, type: 'X', title: 't', dedupeKey: 'k' },
      ]),
    ).resolves.toBeUndefined();
  });
});

describe('reading notifications', () => {
  it('marks one or all as read, and only for their owner', async () => {
    const t = await makeTeam();
    await mk(t.base, t.manager, { assigneeId: t.dev.id });
    await mk(t.base, t.manager, { assigneeId: t.dev.id });
    const [first] = (await mine(t.dev)).notifications;

    expect((await api('post', `/notifications/${first.id}/read`, t.dev2)).status).toBe(404); // not yours
    expect((await mine(t.dev)).unreadCount).toBe(2);
    expect((await api('post', `/notifications/${first.id}/read`, t.dev)).status).toBe(200);
    expect((await mine(t.dev)).unreadCount).toBe(1);
    await api('post', '/notifications/read-all', t.dev2); // someone else's read-all changes nothing here
    expect((await mine(t.dev)).unreadCount).toBe(1);
    await api('post', '/notifications/read-all', t.dev);
    expect((await mine(t.dev)).unreadCount).toBe(0);
  });

  it('requires sign-in and valid ids, and shows only your own', async () => {
    const t = await makeTeam();
    await mk(t.base, t.manager, { assigneeId: t.dev.id });
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
    expect((await api('post', '/notifications/not-a-uuid/read', t.dev)).status).toBe(404);
    expect((await mine(t.dev2)).notifications).toHaveLength(0);
  });

  it('skips a duplicate dedupe key instead of notifying twice', async () => {
    const t = await makeTeam();
    const item = {
      workspaceId: t.ws.id,
      userId: t.dev.id,
      type: 'X',
      title: 't',
      dedupeKey: `same-${Date.now()}`,
    };
    await notifications.notify([item]);
    await notifications.notify([item]);
    expect((await mine(t.dev)).unreadCount).toBe(1);
    expect(bus.notified).toHaveLength(1);
  });
});

it('still creates the new ones when another item in the batch is a duplicate', async () => {
  const t = await makeTeam();
  const old = {
    workspaceId: t.ws.id,
    userId: t.dev.id,
    type: 'X',
    title: 'old',
    dedupeKey: `batch-${Date.now()}`,
  };
  await notifications.notify([old]);
  await notifications.notify([old, { ...old, userId: t.dev2.id, title: 'new for dev2' }]);
  expect((await mine(t.dev)).unreadCount).toBe(1);
  expect((await mine(t.dev2)).unreadCount).toBe(1);
});

describe('notifications from GitHub events', () => {
  let n = 0;
  const gid = () => 5_000_000 + Math.floor(Math.random() * 1_000_000) + ++n;

  async function setup() {
    const t = await makeTeam('DEV');
    const task = await mk(t.base, t.manager, { assigneeId: t.dev.id });
    await prisma.project.update({
      where: { id: t.project.id },
      data: { onPrMergedStatus: 'DONE' },
    });
    const githubRepoId = gid();
    const repo = await prisma.gitHubRepository.create({
      data: {
        projectId: t.project.id,
        githubRepoId: BigInt(githubRepoId),
        owner: 'acme',
        name: `n-${githubRepoId}`,
        url: 'https://github.com/acme/n',
        defaultBranch: 'main',
        webhookSecretEnc: encryptSecret('s', KEY),
      },
    });
    bus.tasks = []; // forget the assignment noise from setting up the scenario
    bus.notified = [];
    return { t, task, repo, githubRepoId };
  }
  type W = Awaited<ReturnType<typeof setup>>;

  const pull = (w: W, number: number, extra: Record<string, unknown> = {}) => ({
    number,
    title: `Fix ${w.task.key}`,
    body: null,
    state: 'open',
    merged: false,
    merged_at: null,
    html_url: 'https://github.com/acme/n/pull/1',
    updated_at: '2026-12-01T10:00:00Z',
    head: { ref: 'f' },
    base: { ref: 'main' },
    user: { login: 'octo' },
    ...extra,
  });
  async function deliver(w: W, type: string, payload: unknown) {
    const ev = await db.gitHubWebhookEvent.create({
      data: {
        repositoryId: w.repo.id,
        deliveryId: crypto.randomUUID(),
        eventType: type,
        payload: payload as object,
      },
    });
    await processor.process(ev.id);
    return ev.id;
  }

  it('tells the assignee when a merged PR moves their task, once, and refreshes the board', async () => {
    const w = await setup();
    const merged = {
      action: 'closed',
      repository: { id: w.githubRepoId },
      pull_request: pull(w, 1, {
        state: 'closed',
        merged: true,
        merged_at: '2026-12-02T10:00:00Z',
        updated_at: '2026-12-02T10:00:00Z',
      }),
    };
    const id = await deliver(w, 'pull_request', merged);
    const list = await mine(w.t.dev);
    const prMerged = list.notifications.filter((x: { type: string }) => x.type === 'PR_MERGED');
    expect(prMerged).toHaveLength(1);
    expect(prMerged[0].data.taskKey).toBe(w.task.key);
    expect(bus.tasks).toContainEqual({
      projectId: w.t.project.id,
      taskId: w.task.id,
      change: 'moved',
      actorId: null,
    });

    // The same event processed again (retry or sweeper) adds nothing.
    await db.gitHubWebhookEvent.update({ where: { id }, data: { status: 'RECEIVED' } });
    await processor.process(id);
    const again = (await mine(w.t.dev)).notifications.filter(
      (x: { type: string }) => x.type === 'PR_MERGED',
    );
    expect(again).toHaveLength(1);
  });

  it('a replayed review event does not notify twice', async () => {
    const w = await setup();
    const payload = {
      action: 'submitted',
      repository: { id: w.githubRepoId },
      pull_request: pull(w, 4),
      review: {
        id: 77,
        state: 'approved',
        user: { login: 'ann' },
        submitted_at: '2026-12-01T11:00:00Z',
      },
    };
    const id = await deliver(w, 'pull_request_review', payload);
    await db.gitHubWebhookEvent.update({ where: { id }, data: { status: 'RECEIVED' } }); // retry / sweeper
    await processor.process(id);
    const reviews = (await mine(w.t.dev)).notifications.filter(
      (x: { type: string }) => x.type === 'PR_REVIEW',
    );
    expect(reviews).toHaveLength(1);
  });

  it('does not notify when the task has no assignee', async () => {
    const w = await setup();
    await prisma.task.update({ where: { id: w.task.id }, data: { assigneeId: null } });
    await deliver(w, 'pull_request', {
      action: 'closed',
      repository: { id: w.githubRepoId },
      pull_request: pull(w, 2, {
        state: 'closed',
        merged: true,
        merged_at: '2026-12-02T10:00:00Z',
        updated_at: '2026-12-02T10:00:00Z',
      }),
    });
    expect(bus.notified).toHaveLength(0);
    expect(bus.tasks).toHaveLength(1); // the board still refreshes
  });

  it('notifies on approval and requested changes, not on plain comments or dismissals', async () => {
    const w = await setup();
    const review = (rid: number, state: string, action = 'submitted') => ({
      action,
      repository: { id: w.githubRepoId },
      pull_request: pull(w, 3),
      review: { id: rid, state, user: { login: 'ann' }, submitted_at: '2026-12-01T11:00:00Z' },
    });
    await deliver(w, 'pull_request', {
      action: 'opened',
      repository: { id: w.githubRepoId },
      pull_request: pull(w, 3),
    });
    await deliver(w, 'pull_request_review', review(1, 'commented'));
    await deliver(w, 'pull_request_review', review(2, 'changes_requested'));
    await deliver(w, 'pull_request_review', review(2, 'dismissed', 'dismissed'));
    await deliver(w, 'pull_request_review', review(3, 'approved'));
    const titles = (await mine(w.t.dev)).notifications
      .filter((x: { type: string }) => x.type === 'PR_REVIEW')
      .map((x: { title: string }) => x.title);
    expect(titles).toHaveLength(2);
    expect(titles.some((x: string) => x.includes('Changes requested'))).toBe(true);
    expect(titles.some((x: string) => x.includes('approved'))).toBe(true);
  });
});

it('keeps notifications from leaking across users', async () => {
  const stranger = await makeUser();
  expect((await mine(stranger)).notifications).toEqual([]);
});
