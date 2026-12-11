import request from 'supertest';
import { createApp } from '../src/app';
import { encryptSecret } from '../src/common/token-crypto';
import { createPrismaClient } from '../src/db/client';
import { GitHubDataRepository } from '../src/modules/github/github.repository';
import { NotificationRepository } from '../src/modules/notifications/notification.repository';
import { NotificationService } from '../src/modules/notifications/notification.service';
import { noopBus } from '../src/modules/realtime/realtime.bus';
import { WebhookProcessor } from '../src/modules/webhooks/webhook.processor';
import { WebhookRepository } from '../src/modules/webhooks/webhook.repository';
import { testEnv } from './helpers/app';
import { makeTeam, makeUser, prisma, type TestUser } from './helpers/world';
import { getTestDatabaseUrl } from './setup/test-env';

const KEY = 'd'.repeat(64);
const env = testEnv({ TOKEN_ENCRYPTION_KEY: KEY });
const db = createPrismaClient(getTestDatabaseUrl());
const app = createApp(env, { prisma: db });
const data = new GitHubDataRepository(db);
const processor = new WebhookProcessor(
  new WebhookRepository(db),
  data,
  new NotificationService(new NotificationRepository(db), noopBus),
  noopBus,
);

const api = (method: 'get' | 'post' | 'patch', path: string, user: TestUser) =>
  request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${user.token}`);
const mk = async (base: string, user: TestUser, body: Record<string, unknown> = {}) =>
  (await api('post', `${base}/tasks`, user).send({ title: 'A task', ...body })).body.data.task as {
    id: string;
    key: string;
  };

let n = 0;
async function setup(withRepo = true) {
  const t = await makeTeam('DEV');
  let repo = null as Awaited<ReturnType<typeof prisma.gitHubRepository.create>> | null;
  const githubRepoId = 4_000_000 + Math.floor(Math.random() * 1_000_000) + ++n;
  if (withRepo) {
    repo = await prisma.gitHubRepository.create({
      data: {
        projectId: t.project.id,
        githubRepoId: BigInt(githubRepoId),
        owner: 'acme',
        name: `ci-${githubRepoId}`,
        url: 'https://github.com/acme/ci',
        defaultBranch: 'main',
        webhookSecretEnc: encryptSecret('s', KEY),
      },
    });
  }
  return { t, repo, githubRepoId };
}
type W = Awaited<ReturnType<typeof setup>>;

async function deliver(w: W, type: string, payload: unknown) {
  const ev = await db.gitHubWebhookEvent.create({
    data: {
      repositoryId: w.repo!.id,
      deliveryId: crypto.randomUUID(),
      eventType: type,
      payload: payload as object,
    },
  });
  await processor.process(ev.id);
  return db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id: ev.id } });
}
let runCounter = 0;
const run = (
  w: W,
  over: Record<string, unknown> = {},
  id = 900_000_000 + ++runCounter + Math.floor(Math.random() * 1e6),
) => ({
  action: 'completed',
  repository: { id: w.githubRepoId },
  workflow_run: {
    id,
    name: 'CI',
    status: 'completed',
    conclusion: 'success',
    head_branch: 'feature/x',
    head_sha: 'abc123',
    html_url: 'https://github.com/acme/ci/actions/runs/1',
    run_started_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:05:00Z',
    ...over,
  },
});
const pr = (w: W, number: number, title: string) => ({
  action: 'opened',
  repository: { id: w.githubRepoId },
  pull_request: {
    number,
    title,
    body: null,
    state: 'open',
    merged: false,
    merged_at: null,
    html_url: 'https://github.com/acme/ci/pull/1',
    updated_at: '2026-12-01T09:00:00Z',
    head: { ref: 'feature/x' },
    base: { ref: 'main' },
    user: { login: 'octo' },
  },
});
const taskGithub = async (w: W, taskId: string) =>
  (await api('get', `${w.t.base}/tasks/${taskId}/github`, w.t.manager)).body.data;

afterAll(async () => {
  await db.$disconnect();
  await prisma.$disconnect();
});

describe('workflow_run events', () => {
  it('stores the run and shows the latest CI result on the linked pull request', async () => {
    const w = await setup();
    const task = await mk(w.t.base, w.t.manager);
    await deliver(w, 'pull_request', pr(w, 1, `Work on ${task.key}`));
    expect((await taskGithub(w, task.id)).pullRequests[0].ci).toBeNull(); // no run yet

    const ev = await deliver(w, 'workflow_run', run(w));
    expect(ev.status).toBe('PROCESSED');
    const ci = (await taskGithub(w, task.id)).pullRequests[0].ci;
    expect(ci).toMatchObject({ name: 'CI', status: 'completed', conclusion: 'success' });
  });

  it('keeps the newest run per branch and ignores runs from other branches', async () => {
    const w = await setup();
    const task = await mk(w.t.base, w.t.manager);
    await deliver(w, 'pull_request', pr(w, 2, task.key));
    await deliver(
      w,
      'workflow_run',
      run(w, { conclusion: 'failure', updated_at: '2026-12-01T10:05:00Z' }),
    );
    await deliver(
      w,
      'workflow_run',
      run(w, { conclusion: 'success', updated_at: '2026-12-01T11:05:00Z' }),
    );
    await deliver(
      w,
      'workflow_run',
      run(w, { head_branch: 'other', conclusion: 'failure', updated_at: '2026-12-02T10:00:00Z' }),
    );
    expect((await taskGithub(w, task.id)).pullRequests[0].ci.conclusion).toBe('success');
  });

  it('does not let an older update move a run backwards', async () => {
    const w = await setup();
    const id = 777_000_000 + Math.floor(Math.random() * 1e6);
    await deliver(
      w,
      'workflow_run',
      run(
        w,
        { status: 'completed', conclusion: 'success', updated_at: '2026-12-01T10:05:00Z' },
        id,
      ),
    );
    await deliver(
      w,
      'workflow_run',
      run(w, { status: 'in_progress', conclusion: null, updated_at: '2026-12-01T10:01:00Z' }, id),
    );
    const row = await db.gitHubWorkflowRun.findUniqueOrThrow({
      where: { githubRunId: BigInt(id) },
    });
    expect(row).toMatchObject({ status: 'completed', conclusion: 'success' });
    expect(await db.gitHubWorkflowRun.count({ where: { githubRunId: BigInt(id) } })).toBe(1);
  });

  it('is idempotent and rejects payloads for another repository', async () => {
    const w = await setup();
    const payload = run(w);
    const ev = await deliver(w, 'workflow_run', payload);
    await db.gitHubWebhookEvent.update({ where: { id: ev.id }, data: { status: 'RECEIVED' } });
    await processor.process(ev.id);
    expect(await db.gitHubWorkflowRun.count({ where: { repositoryId: w.repo!.id } })).toBe(1);
    const wrong = await deliver(w, 'workflow_run', {
      ...run(w),
      repository: { id: w.githubRepoId + 1 },
    });
    expect(wrong.status).toBe('FAILED');
  });

  it('tells the assignee when CI fails on their open PR, once, and not for success or stale runs', async () => {
    const w = await setup();
    const task = await mk(w.t.base, w.t.manager, { assigneeId: w.t.dev.id });
    await deliver(w, 'pull_request', pr(w, 3, task.key));
    const mine = async () =>
      (await api('get', '/notifications', w.t.dev)).body.data.notifications.filter(
        (x: { type: string }) => x.type === 'CI_FAILED',
      );
    await deliver(w, 'workflow_run', run(w, { conclusion: 'success' }));
    expect(await mine()).toHaveLength(0);

    const id = 555_000_000 + Math.floor(Math.random() * 1e6);
    const failed = run(w, { conclusion: 'failure', updated_at: '2026-12-03T10:00:00Z' }, id);
    const ev = await deliver(w, 'workflow_run', failed);
    expect(await mine()).toHaveLength(1);
    expect((await mine())[0].title).toContain(task.key);

    await db.gitHubWebhookEvent.update({ where: { id: ev.id }, data: { status: 'RECEIVED' } });
    await processor.process(ev.id); // retry of the same event
    expect(await mine()).toHaveLength(1);

    // A late, older copy of the same run is stale: no second notice.
    await deliver(
      w,
      'workflow_run',
      run(w, { conclusion: 'failure', updated_at: '2026-12-03T09:00:00Z' }, id),
    );
    expect(await mine()).toHaveLength(1);
  });

  it('does not notify once the pull request is no longer open', async () => {
    const w = await setup();
    const task = await mk(w.t.base, w.t.manager, { assigneeId: w.t.dev.id });
    const opened = pr(w, 5, task.key);
    await deliver(w, 'pull_request', opened);
    await deliver(w, 'pull_request', {
      ...opened,
      action: 'closed',
      pull_request: {
        ...opened.pull_request,
        state: 'closed',
        merged: true,
        merged_at: '2026-12-02T10:00:00Z',
        updated_at: '2026-12-02T10:00:00Z',
      },
    });
    await deliver(
      w,
      'workflow_run',
      run(w, { conclusion: 'failure', updated_at: '2026-12-03T10:00:00Z' }),
    );
    const list = (await api('get', '/notifications', w.t.dev)).body.data.notifications;
    expect(list.filter((x: { type: string }) => x.type === 'CI_FAILED')).toHaveLength(0);
  });

  it('does not notify for failures on branches with no open linked PR', async () => {
    const w = await setup();
    const task = await mk(w.t.base, w.t.manager, { assigneeId: w.t.dev.id });
    await deliver(w, 'pull_request', pr(w, 4, task.key));
    await deliver(w, 'workflow_run', run(w, { head_branch: 'unrelated', conclusion: 'failure' }));
    expect(
      (await api('get', '/notifications', w.t.dev)).body.data.notifications.filter(
        (x: { type: string }) => x.type === 'CI_FAILED',
      ),
    ).toHaveLength(0);
  });
});

describe('project analytics', () => {
  const get = async (w: W, user: TestUser = w.t.manager) =>
    api('get', `${w.t.base}/analytics`, user);

  it('counts tasks by status, overdue and unassigned', async () => {
    const w = await setup(false);
    await mk(w.t.base, w.t.manager, { status: 'TODO', assigneeId: w.t.dev.id });
    const late = await mk(w.t.base, w.t.manager, { status: 'IN_PROGRESS' });
    const doneLate = await mk(w.t.base, w.t.manager, { status: 'DONE' });
    await prisma.task.update({
      where: { id: doneLate.id },
      data: { dueDate: new Date(Date.now() - 86_400_000) },
    });
    await prisma.task.update({
      where: { id: late.id },
      data: { dueDate: new Date(Date.now() - 86_400_000) },
    });
    const deleted = await mk(w.t.base, w.t.manager);
    await prisma.task.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });

    const { analytics } = (await get(w)).body.data;
    expect(analytics.tasks.byStatus).toEqual({
      BACKLOG: 0,
      TODO: 1,
      IN_PROGRESS: 1,
      IN_REVIEW: 0,
      DONE: 1,
    });
    expect(analytics.tasks.total).toBe(3); // deleted task excluded
    expect(analytics.tasks.overdue).toBe(1); // DONE tasks are never overdue
    expect(analytics.tasks.unassigned).toBe(1); // the late one; DONE ignored
    expect(analytics.pullRequests).toBeNull();
    expect(analytics.ci).toBeNull();
    expect(analytics.throughput).toHaveLength(8);
  });

  it('derives throughput and lead time from when tasks reached DONE', async () => {
    const w = await setup(false);
    const a = await mk(w.t.base, w.t.manager);
    const b = await mk(w.t.base, w.t.manager);
    const reopened = await mk(w.t.base, w.t.manager);
    for (const t of [a, b, reopened]) {
      await api('post', `${w.t.base}/tasks/${t.id}/move`, w.t.manager).send({ status: 'DONE' });
    }
    // a: created 4 days ago, b: created 2 days ago; reopened goes back to TODO (not done any more)
    await prisma.task.update({
      where: { id: a.id },
      data: { createdAt: new Date(Date.now() - 4 * 86_400_000) },
    });
    await prisma.task.update({
      where: { id: b.id },
      data: { createdAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    await api('post', `${w.t.base}/tasks/${reopened.id}/move`, w.t.manager).send({
      status: 'TODO',
    });

    const { analytics } = (await get(w)).body.data;
    expect(analytics.leadTime.completedCount).toBe(2);
    expect(analytics.leadTime.averageDays).toBeCloseTo(3, 0);
    expect(analytics.leadTime.medianDays).toBeCloseTo(3, 0);
    expect(analytics.throughput[7].completed).toBe(2); // this week
  });

  it('summarises pull requests and CI for a connected repository', async () => {
    const w = await setup();
    const task = await mk(w.t.base, w.t.manager);
    await deliver(w, 'pull_request', pr(w, 10, task.key));
    await deliver(
      w,
      'workflow_run',
      run(w, {
        conclusion: 'success',
        updated_at: new Date().toISOString(),
        run_started_at: new Date(Date.now() - 4 * 60_000).toISOString(),
      }),
    );
    await deliver(
      w,
      'workflow_run',
      run(w, {
        conclusion: 'failure',
        updated_at: new Date().toISOString(),
        run_started_at: new Date(Date.now() - 2 * 60_000).toISOString(),
      }),
    );
    await deliver(
      w,
      'workflow_run',
      run(w, { conclusion: 'cancelled', updated_at: new Date().toISOString() }),
    );
    await deliver(
      w,
      'workflow_run',
      run(w, { status: 'in_progress', conclusion: null, updated_at: new Date().toISOString() }),
    );

    const { analytics } = (await get(w)).body.data;
    expect(analytics.pullRequests).toEqual({ open: 1, mergedLast30Days: 0, changesRequested: 0 });
    expect(analytics.ci.runsLast30Days).toBe(4);
    expect(analytics.ci.passRate).toBe(0.5); // cancelled and in-progress ignored
    expect(analytics.ci.averageMinutes).toBeGreaterThan(0);
    expect(analytics.ci.lastRun).toMatchObject({ name: 'CI' });
  });

  it('is cached for a minute, so repeated reads do not recompute', async () => {
    const w = await setup(false);
    await mk(w.t.base, w.t.manager);
    const first = (await get(w)).body.data.analytics;
    await mk(w.t.base, w.t.manager); // would change the total...
    const second = (await get(w)).body.data.analytics;
    expect(second.tasks.total).toBe(first.tasks.total); // ...but the cached copy is served
    expect(second.generatedAt).toBe(first.generatedAt);
    // A different project is never served another project's numbers.
    const other = await setup(false);
    expect((await get(other)).body.data.analytics.tasks.total).toBe(0);
  });

  it('is visible to project members only', async () => {
    const w = await setup(false);
    expect((await get(w, w.t.dev)).status).toBe(200);
    expect((await get(w, w.t.outsider)).status).toBe(404);
    expect((await request(app).get(`/api/v1${w.t.base}/analytics`)).status).toBe(401);
    const stranger = await makeUser('S');
    await prisma.workspaceMember.create({
      data: { workspaceId: w.t.ws.id, userId: stranger.id, role: 'DEVELOPER' },
    });
    expect((await get(w, stranger)).status).toBe(404); // in the workspace, not in the project
  });
});
