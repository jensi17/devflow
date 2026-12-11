import request from 'supertest';
import { createApp } from '../src/app';
import { encryptSecret } from '../src/common/token-crypto';
import { createPrismaClient } from '../src/db/client';
import { GitHubDataRepository } from '../src/modules/github/github.repository';
import type { JobQueue } from '../src/modules/webhooks/job-queue';
import { MAX_ATTEMPTS, WebhookProcessor } from '../src/modules/webhooks/webhook.processor';
import { WebhookRepository } from '../src/modules/webhooks/webhook.repository';
import { signBody } from '../src/modules/webhooks/webhook.signature';
import { sweepOnce } from '../src/modules/webhooks/webhook.sweeper';
import { testEnv } from './helpers/app';
import { app as unconfiguredApp, makeTask, makeTeam, prisma } from './helpers/world';
import { getTestDatabaseUrl } from './setup/test-env';

const KEY = 'e'.repeat(64);
const SECRET = 'a-per-repository-webhook-secret';
const env = testEnv({ TOKEN_ENCRYPTION_KEY: KEY });

// ───────────── test doubles ─────────────
class MemoryQueue implements JobQueue {
  ids: string[] = [];
  failNext = false;
  async enqueueWebhook(id: string) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('queue is down');
    }
    this.ids.push(id);
  }
}

const queue = new MemoryQueue();
const db = createPrismaClient(getTestDatabaseUrl());
const app = createApp(env, { prisma: db, queue });
const events = new WebhookRepository(db);
const data = new GitHubDataRepository(db);
const processor = new WebhookProcessor(events, data);

let counter = 0;
// GitHub review ids are globally unique, and the test database keeps rows between runs.
let reviewIdCounter = 9_000_000 + Math.floor(Math.random() * 1_000_000);
const rid = () => ++reviewIdCounter;

let githubRepoCounter = 7_000_000 + Math.floor(Math.random() * 1_000_000);

/** A project with a connected repository whose webhook secret is known to the test. */
async function setup(opts: { onPrMergedStatus?: 'DONE' | 'IN_REVIEW' | null } = {}) {
  const t = await makeTeam('DEV');
  const tasks = [];
  for (const title of ['one', 'two', 'three']) {
    tasks.push((await makeTask(t.base, t.manager, { title })).task);
  }
  if (opts.onPrMergedStatus !== undefined) {
    await prisma.project.update({
      where: { id: t.project.id },
      data: { onPrMergedStatus: opts.onPrMergedStatus },
    });
  }
  const githubRepoId = ++githubRepoCounter;
  const repo = await prisma.gitHubRepository.create({
    data: {
      projectId: t.project.id,
      githubRepoId: BigInt(githubRepoId),
      owner: 'acme',
      name: `repo-${githubRepoId}`,
      url: 'https://github.com/acme/x',
      defaultBranch: 'main',
      webhookSecretEnc: encryptSecret(SECRET, KEY),
    },
  });
  return { t, tasks, repo, githubRepoId };
}
type World = Awaited<ReturnType<typeof setup>>;

interface DeliverOptions {
  secret?: string;
  signature?: string | null;
  deliveryId?: string;
  raw?: string; // send these exact bytes instead of JSON.stringify(payload)
  contentType?: string;
  omit?: ('delivery' | 'event')[];
}

function uuid() {
  const hex = (n: number) =>
    Math.floor(Math.random() * 16 ** n)
      .toString(16)
      .padStart(n, '0');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

function deliver(repoId: string, event: string, payload: unknown, o: DeliverOptions = {}) {
  const body = o.raw ?? JSON.stringify(payload);
  const sig = o.signature === undefined ? signBody(body, o.secret ?? SECRET) : o.signature;
  let req = request(app)
    .post(`/api/v1/webhooks/github/${repoId}`)
    .set('Content-Type', o.contentType ?? 'application/json');
  if (sig !== null) req = req.set('X-Hub-Signature-256', sig);
  if (!o.omit?.includes('event')) req = req.set('X-GitHub-Event', event);
  if (!o.omit?.includes('delivery')) req = req.set('X-GitHub-Delivery', o.deliveryId ?? uuid());
  return req.send(body);
}

const pullObject = (n: number, extra: Record<string, unknown> = {}) => ({
  number: n,
  title: `PR ${n}`,
  body: null,
  state: 'open',
  merged: false,
  merged_at: null,
  html_url: `https://github.com/acme/x/pull/${n}`,
  updated_at: '2026-12-01T10:00:00Z',
  head: { ref: 'feature/x' },
  base: { ref: 'main' },
  user: { login: 'octo' },
  ...extra,
});
const prEvent = (w: World, n: number, action: string, extra: Record<string, unknown> = {}) => ({
  action,
  repository: { id: w.githubRepoId },
  pull_request: pullObject(n, extra),
});
const pushEvent = (w: World, messages: string[], ref = 'refs/heads/main') => ({
  ref,
  repository: { id: w.githubRepoId },
  commits: messages.map((message, i) => ({
    id: `sha${++counter}-${i}`,
    message,
    timestamp: '2026-12-01T10:00:00Z',
    url: 'https://github.com/acme/x/commit/abc',
    author: { name: 'Octo', username: 'octo' },
  })),
});
const reviewEvent = (
  w: World,
  n: number,
  review: { id: number; state: string; login: string; at: string },
  action = 'submitted',
  prExtra: Record<string, unknown> = {},
) => ({
  action,
  repository: { id: w.githubRepoId },
  pull_request: pullObject(n, prExtra),
  review: {
    id: review.id,
    state: review.state,
    user: { login: review.login },
    submitted_at: review.at,
  },
});

/** Deliver, then run the worker for the queued event, like pg-boss would. */
async function deliverAndProcess(
  w: World,
  event: string,
  payload: unknown,
  o: DeliverOptions = {},
) {
  const res = await deliver(w.repo.id, event, payload, o);
  expect(res.status).toBe(202);
  const id = queue.ids[queue.ids.length - 1]!;
  await processor.process(id);
  return db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id } });
}

const linkedTaskIds = async (w: World, prNumber?: number) =>
  (
    await db.taskGitHubLink.findMany({
      where:
        prNumber === undefined
          ? { task: { projectId: w.t.project.id } }
          : { pullRequest: { number: prNumber, repositoryId: w.repo.id } },
      select: { taskId: true },
    })
  ).map((l) => l.taskId);

beforeEach(() => {
  queue.ids = [];
  queue.failNext = false;
});
afterAll(async () => {
  await db.$disconnect();
  await prisma.$disconnect();
});

// ───────────── receiving ─────────────
describe('receiving a webhook', () => {
  it('accepts a correctly signed delivery, saves it first, then queues it', async () => {
    const w = await setup();
    // Odd whitespace and key order on purpose: the signature covers these exact bytes.
    const raw = `{ "zen":"Keep it logically awesome",\n   "repository": { "id": ${w.githubRepoId} } }`;
    const res = await deliver(w.repo.id, 'ping', null, { raw });
    expect(res.status).toBe(202);

    const row = await db.gitHubWebhookEvent.findFirstOrThrow({
      where: { repositoryId: w.repo.id },
    });
    expect(row).toMatchObject({ eventType: 'ping', status: 'RECEIVED', attempts: 0 });
    expect(row.enqueuedAt).not.toBeNull();
    expect(queue.ids).toEqual([row.id]);
  });

  it('rejects every kind of bad signature with the same answer and stores nothing', async () => {
    const w = await setup();
    const payload = pushEvent(w, ['DEV-1 hello']);
    const body = JSON.stringify(payload);
    const attempts: Promise<request.Response>[] = [
      deliver(w.repo.id, 'push', payload, { signature: null }), // header missing
      deliver(w.repo.id, 'push', payload, { signature: 'sha256=' }), // empty
      deliver(w.repo.id, 'push', payload, { signature: 'sha256=nothex' }),
      deliver(w.repo.id, 'push', payload, { signature: signBody(body, 'wrong-secret') }),
      deliver(w.repo.id, 'push', payload, { signature: signBody(body + ' ', SECRET) }), // other bytes
      deliver(w.repo.id, 'push', payload, {
        signature: signBody(body, SECRET).replace('sha256=', 'sha1='),
      }),
      deliver(uuid(), 'push', payload), // unknown repository
      deliver('not-a-uuid', 'push', payload), // malformed id
    ];
    const results = await Promise.all(attempts);
    for (const r of results) {
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('INVALID_SIGNATURE');
    }
    expect(new Set(results.map((r) => r.body.message)).size).toBe(1); // cannot tell which check failed
    expect(await db.gitHubWebhookEvent.count({ where: { repositoryId: w.repo.id } })).toBe(0);
    expect(queue.ids).toHaveLength(0);
  });

  it('rejects a repository that has no webhook secret', async () => {
    const w = await setup();
    await prisma.gitHubRepository.update({
      where: { id: w.repo.id },
      data: { webhookSecretEnc: null },
    });
    expect((await deliver(w.repo.id, 'ping', { zen: 'x' })).status).toBe(401);
  });

  it('treats a redelivery as already received: one row, one job', async () => {
    const w = await setup();
    const deliveryId = uuid();
    const payload = pushEvent(w, ['DEV-1 once']);
    expect((await deliver(w.repo.id, 'push', payload, { deliveryId })).status).toBe(202);
    const again = await deliver(w.repo.id, 'push', payload, { deliveryId });
    expect(again.status).toBe(200);
    expect(again.body.message).toBe('Already received');
    expect(await db.gitHubWebhookEvent.count({ where: { deliveryId } })).toBe(1);
    expect(queue.ids).toHaveLength(1);
  });

  it('validates content type, delivery headers and JSON (after the signature)', async () => {
    const w = await setup();
    const payload = { zen: 'x' };
    const wrongType = await deliver(w.repo.id, 'ping', payload, {
      contentType: 'application/x-www-form-urlencoded',
    });
    expect(wrongType.status).toBe(415);
    expect((await deliver(w.repo.id, 'ping', payload, { omit: ['delivery'] })).status).toBe(400);
    expect((await deliver(w.repo.id, 'ping', payload, { omit: ['event'] })).status).toBe(400);
    expect((await deliver(w.repo.id, 'ping', payload, { deliveryId: 'not-a-uuid' })).status).toBe(
      400,
    );
    // Correctly signed but not JSON: 400, and nothing is stored.
    const notJson = await deliver(w.repo.id, 'ping', null, { raw: 'definitely not json' });
    expect(notJson.status).toBe(400);
    expect(await db.gitHubWebhookEvent.count({ where: { repositoryId: w.repo.id } })).toBe(0);
  });

  it('answers 503 when the server has no encryption key (AWAITING CONFIG)', async () => {
    const res = await request(unconfiguredApp)
      .post(`/api/v1/webhooks/github/${uuid()}`)
      .set('Content-Type', 'application/json')
      .send('{}');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('GITHUB_NOT_CONFIGURED');
  });
});

// ───────────── the outbox ─────────────
describe('outbox and sweeper', () => {
  it('keeps the event when the queue is down, and the sweeper queues it later', async () => {
    const w = await setup();
    queue.failNext = true;
    const res = await deliver(
      w.repo.id,
      'push',
      pushEvent(w, ['DEV-1 saved even though the queue failed']),
    );
    expect(res.status).toBe(202); // GitHub must not retry: we have the event

    const row = await db.gitHubWebhookEvent.findFirstOrThrow({
      where: { repositoryId: w.repo.id },
    });
    expect(row.enqueuedAt).toBeNull();
    expect(queue.ids).toHaveLength(0);

    // Too fresh: the original request may still be about to enqueue it.
    await sweepOnce(events, queue, new Date());
    expect(queue.ids).not.toContain(row.id);

    await sweepOnce(events, queue, new Date(Date.now() + 60_000));
    expect(queue.ids).toContain(row.id);
    const after = await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.enqueuedAt).not.toBeNull();

    await processor.process(row.id); // and the worker then handles it normally
    expect((await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'PROCESSED',
    );
  });

  it('re-queues a job that was queued long ago but never finished, and skips finished ones', async () => {
    const w = await setup();
    await deliver(w.repo.id, 'push', pushEvent(w, ['DEV-1 lost job']));
    const lost = queue.ids[0]!;
    await deliver(w.repo.id, 'push', pushEvent(w, ['DEV-2 done job']));
    const done = queue.ids[1]!;
    await processor.process(done);
    queue.ids = [];

    await sweepOnce(events, queue, new Date(Date.now() + 5 * 60_000)); // queued 5 min ago: still fine
    expect(queue.ids).toHaveLength(0);

    await sweepOnce(events, queue, new Date(Date.now() + 20 * 60_000));
    expect(queue.ids).toContain(lost);
    expect(queue.ids).not.toContain(done); // PROCESSED events are never swept
  });

  it('does not sweep events that failed for good', async () => {
    const w = await setup();
    await deliver(w.repo.id, 'push', { ref: 'refs/heads/x', repository: { id: w.githubRepoId } }); // no commits array
    const id = queue.ids[0]!;
    await processor.process(id);
    queue.ids = [];
    await sweepOnce(events, queue, new Date(Date.now() + 60 * 60_000));
    // (Other tests leave unprocessed events behind, so check only this one.)
    expect(queue.ids).not.toContain(id);
  });
});

// ───────────── processing ─────────────
describe('processing push events', () => {
  it("stores commits with their branch and links them to this project's tasks", async () => {
    const w = await setup();
    const ev = await deliverAndProcess(
      w,
      'push',
      pushEvent(w, ['DEV-1: first', 'no key', 'OTHER-2 and DEV-3'], 'refs/heads/feature/a'),
    );
    expect(ev).toMatchObject({ status: 'PROCESSED', attempts: 1, lastError: null });
    const commits = await db.gitHubCommit.findMany({ where: { repositoryId: w.repo.id } });
    expect(commits).toHaveLength(3);
    expect(commits.every((c) => c.branch === 'feature/a')).toBe(true);
    expect((await linkedTaskIds(w)).sort()).toEqual([w.tasks[0]!.id, w.tasks[2]!.id].sort());
  });

  it('ignores branch deletions and empty pushes', async () => {
    const w = await setup();
    const ev = await deliverAndProcess(w, 'push', { ...pushEvent(w, []), deleted: true });
    expect(ev.status).toBe('PROCESSED');
    expect(await db.gitHubCommit.count({ where: { repositoryId: w.repo.id } })).toBe(0);
  });

  it('is idempotent: processing the same event again changes nothing', async () => {
    const w = await setup();
    const ev = await deliverAndProcess(w, 'push', pushEvent(w, ['DEV-1 again']));
    await processor.process(ev.id);
    await processor.process(ev.id);
    expect(await db.gitHubCommit.count({ where: { repositoryId: w.repo.id } })).toBe(1);
    expect(await db.taskGitHubLink.count({ where: { taskId: w.tasks[0]!.id } })).toBe(1);
    expect((await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id: ev.id } })).attempts).toBe(
      1,
    );
  });

  it('survives the same commit arriving in two different deliveries', async () => {
    const w = await setup();
    const payload = pushEvent(w, ['DEV-2 shared commit']);
    await deliverAndProcess(w, 'push', payload);
    await deliverAndProcess(w, 'push', payload); // new delivery id, same commit sha
    expect(await db.gitHubCommit.count({ where: { repositoryId: w.repo.id } })).toBe(1);
    expect(await db.taskGitHubLink.count({ where: { taskId: w.tasks[1]!.id } })).toBe(1);
  });
});

describe('processing pull request events', () => {
  it('links by title, branch and body', async () => {
    const w = await setup();
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 5, 'opened', {
        title: 'Add DEV-1',
        body: 'Closes DEV-3',
        head: { ref: 'feature/DEV-2-x' },
      }),
    );
    expect((await linkedTaskIds(w, 5)).sort()).toEqual(w.tasks.map((x) => x.id).sort());
    const pr = await db.gitHubPullRequest.findFirstOrThrow({
      where: { repositoryId: w.repo.id, number: 5 },
    });
    expect(pr).toMatchObject({ state: 'OPEN', headBranch: 'feature/DEV-2-x' });
  });

  it('does not let an older update undo a newer one (out-of-order delivery)', async () => {
    const w = await setup();
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 6, 'closed', {
        state: 'closed',
        merged: true,
        merged_at: '2026-12-02T10:00:00Z',
        updated_at: '2026-12-02T10:00:00Z',
        title: 'DEV-1 final',
      }),
    );
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 6, 'synchronize', {
        updated_at: '2026-12-01T09:00:00Z',
        title: 'DEV-1 old title',
      }),
    );
    const pr = await db.gitHubPullRequest.findFirstOrThrow({
      where: { repositoryId: w.repo.id, number: 6 },
    });
    expect(pr).toMatchObject({ state: 'MERGED', title: 'DEV-1 final' });
  });

  it('never links across projects', async () => {
    const w = await setup();
    const other = await setup(); // same key DEV, different workspace and task ids
    await deliverAndProcess(w, 'pull_request', prEvent(w, 7, 'opened', { title: 'DEV-1' }));
    expect(
      await db.taskGitHubLink.count({ where: { taskId: { in: other.tasks.map((x) => x.id) } } }),
    ).toBe(0);
  });
});

describe('the "when a PR is merged" rule', () => {
  const merged = (n: number, at: string, extra: Record<string, unknown> = {}) => ({
    state: 'closed',
    merged: true,
    merged_at: at,
    updated_at: at,
    title: 'Finish DEV-1',
    ...extra,
  });
  const statusOf = async (id: string) =>
    (await db.task.findUniqueOrThrow({ where: { id } })).status;

  it('moves linked tasks once, as a system action, when the PR becomes merged', async () => {
    const w = await setup({ onPrMergedStatus: 'DONE' });
    await deliverAndProcess(w, 'pull_request', prEvent(w, 10, 'opened', { title: 'Finish DEV-1' }));
    expect(await statusOf(w.tasks[0]!.id)).toBe('BACKLOG');

    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 10, 'closed', merged(10, '2026-12-03T10:00:00Z')),
    );
    expect(await statusOf(w.tasks[0]!.id)).toBe('DONE');
    expect(await statusOf(w.tasks[1]!.id)).toBe('BACKLOG'); // unrelated task untouched

    const activity = await db.taskActivity.findFirstOrThrow({
      where: { taskId: w.tasks[0]!.id, type: 'STATUS_CHANGED' },
    });
    expect(activity.actorId).toBeNull();
    expect(activity.meta).toMatchObject({
      from: 'BACKLOG',
      to: 'DONE',
      via: 'github_pull_request',
      pullRequest: 10,
    });
  });

  it('fires only on the transition: a later event for the same merged PR does not move the task again', async () => {
    const w = await setup({ onPrMergedStatus: 'DONE' });
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 11, 'closed', merged(11, '2026-12-03T10:00:00Z')),
    );
    // A person reopens the work...
    await db.task.update({ where: { id: w.tasks[0]!.id }, data: { status: 'IN_PROGRESS' } });
    // ...then GitHub sends another event about the already-merged PR (newer updated_at).
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(
        w,
        11,
        'edited',
        merged(11, '2026-12-03T10:00:00Z', {
          updated_at: '2026-12-04T10:00:00Z',
          title: 'Finish DEV-1 (renamed)',
        }),
      ),
    );
    expect(await statusOf(w.tasks[0]!.id)).toBe('IN_PROGRESS');
  });

  it('does nothing when the rule is off, and never reopens finished or deleted tasks', async () => {
    const off = await setup({ onPrMergedStatus: null });
    await deliverAndProcess(
      off,
      'pull_request',
      prEvent(off, 12, 'closed', merged(12, '2026-12-03T10:00:00Z')),
    );
    expect(await statusOf(off.tasks[0]!.id)).toBe('BACKLOG');

    const w = await setup({ onPrMergedStatus: 'IN_REVIEW' });
    await db.task.update({ where: { id: w.tasks[0]!.id }, data: { status: 'DONE' } });
    await db.task.update({ where: { id: w.tasks[1]!.id }, data: { deletedAt: new Date() } });
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 13, 'closed', merged(13, '2026-12-03T10:00:00Z', { title: 'DEV-1 DEV-2 DEV-3' })),
    );
    expect(await statusOf(w.tasks[0]!.id)).toBe('DONE'); // not dragged back
    expect(await statusOf(w.tasks[1]!.id)).toBe('BACKLOG'); // deleted: untouched
    expect(await statusOf(w.tasks[2]!.id)).toBe('IN_REVIEW');
  });

  it('places the moved card at the bottom of the target column', async () => {
    const w = await setup({ onPrMergedStatus: 'DONE' });
    await db.task.update({
      where: { id: w.tasks[1]!.id },
      data: { status: 'DONE', position: 5000 },
    });
    await deliverAndProcess(
      w,
      'pull_request',
      prEvent(w, 14, 'closed', merged(14, '2026-12-03T10:00:00Z')),
    );
    const moved = await db.task.findUniqueOrThrow({ where: { id: w.tasks[0]!.id } });
    expect(moved.position).toBeGreaterThan(5000);
  });

  it('does not apply the rule when history is imported by a manual sync', async () => {
    const w = await setup({ onPrMergedStatus: 'DONE' });
    const res = await data.saveSync({
      repositoryId: w.repo.id,
      projectId: w.t.project.id,
      commits: [],
      pulls: [
        {
          number: 20,
          title: 'DEV-1',
          state: 'MERGED',
          headBranch: 'x',
          baseBranch: 'main',
          authorLogin: 'o',
          url: 'u',
          mergedAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      refsFor: (t) => (t.includes('DEV-1') ? [1] : []),
    });
    expect(res.newlyMerged).toEqual([20]); // reported...
    expect(await statusOf(w.tasks[0]!.id)).toBe('BACKLOG'); // ...but only the webhook worker acts on it
  });
});

describe('processing review events', () => {
  const prOf = (w: World, n: number) =>
    db.gitHubPullRequest.findFirstOrThrow({ where: { repositoryId: w.repo.id, number: n } });

  it('tracks approvals, change requests and dismissals', async () => {
    let b = 0;
    const w = await setup();
    await deliverAndProcess(w, 'pull_request', prEvent(w, 30, 'opened', { title: 'DEV-1' }));
    expect((await prOf(w, 30)).reviewStatus).toBe('NONE');

    await deliverAndProcess(
      w,
      'pull_request_review',
      reviewEvent(w, 30, {
        id: rid(),
        state: 'approved',
        login: 'ann',
        at: '2026-12-01T11:00:00Z',
      }),
    );
    expect((await prOf(w, 30)).reviewStatus).toBe('APPROVED');

    await deliverAndProcess(
      w,
      'pull_request_review',
      reviewEvent(w, 30, {
        id: (b = rid()),
        state: 'changes_requested',
        login: 'bob',
        at: '2026-12-01T12:00:00Z',
      }),
    );
    expect((await prOf(w, 30)).reviewStatus).toBe('CHANGES_REQUESTED');

    await deliverAndProcess(
      w,
      'pull_request_review',
      reviewEvent(
        w,
        30,
        { id: b, state: 'dismissed', login: 'bob', at: '2026-12-01T12:00:00Z' },
        'dismissed',
      ),
    );
    expect((await prOf(w, 30)).reviewStatus).toBe('APPROVED');
  });

  it('creates the PR when its review arrives first', async () => {
    const w = await setup();
    await deliverAndProcess(
      w,
      'pull_request_review',
      reviewEvent(
        w,
        31,
        { id: rid(), state: 'commented', login: 'cy', at: '2026-12-01T11:00:00Z' },
        'submitted',
        { title: 'DEV-2 early review' },
      ),
    );
    const pr = await prOf(w, 31);
    expect(pr.reviewStatus).toBe('COMMENTED');
    expect(await linkedTaskIds(w, 31)).toEqual([w.tasks[1]!.id]);
  });

  it('ignores draft (pending) reviews', async () => {
    const w = await setup();
    await deliverAndProcess(
      w,
      'pull_request_review',
      reviewEvent(w, 32, { id: rid(), state: 'pending', login: 'dee', at: '2026-12-01T11:00:00Z' }),
    );
    expect((await prOf(w, 32)).reviewStatus).toBe('NONE');
    expect(
      await db.gitHubPullRequestReview.count({
        where: { pullRequest: { repositoryId: w.repo.id } },
      }),
    ).toBe(0);
  });
});

describe('failures', () => {
  it('marks an event for another repository as FAILED without retrying', async () => {
    const w = await setup();
    const wrong = { ...pushEvent(w, ['DEV-1 x']), repository: { id: w.githubRepoId + 999 } };
    const ev = await deliverAndProcess(w, 'push', wrong);
    expect(ev.status).toBe('FAILED');
    expect(ev.lastError).toMatch(/different repository/);
    expect(await db.gitHubCommit.count({ where: { repositoryId: w.repo.id } })).toBe(0);
  });

  it('marks a malformed payload FAILED without retrying, and does not throw', async () => {
    const w = await setup();
    const ev = await deliverAndProcess(w, 'pull_request', {
      action: 'opened',
      repository: { id: w.githubRepoId },
    });
    expect(ev).toMatchObject({ status: 'FAILED', attempts: 1 });
  });

  it('acknowledges ping and unsubscribed events without changing anything', async () => {
    const w = await setup();
    const ping = await deliverAndProcess(w, 'ping', {
      zen: 'x',
      repository: { id: w.githubRepoId },
    });
    const star = await deliverAndProcess(w, 'star', { action: 'created' });
    expect(ping.status).toBe('PROCESSED');
    expect(star.status).toBe('PROCESSED');
  });

  it('retries transient errors: the event stays RECEIVED, then succeeds', async () => {
    const w = await setup();
    const spy = jest.spyOn(data, 'saveSync').mockRejectedValueOnce(new Error('database blip'));
    const res = await deliver(w.repo.id, 'push', pushEvent(w, ['DEV-1 flaky']));
    expect(res.status).toBe(202);
    const id = queue.ids[0]!;

    await expect(processor.process(id)).rejects.toThrow('database blip'); // pg-boss would retry
    let row = await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'RECEIVED', attempts: 1, lastError: 'database blip' });

    await processor.process(id); // the retry
    row = await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'PROCESSED', attempts: 2, lastError: null });
    expect(await db.gitHubCommit.count({ where: { repositoryId: w.repo.id } })).toBe(1);
    spy.mockRestore();
  });

  it('gives up after the maximum number of attempts', async () => {
    const w = await setup();
    const spy = jest.spyOn(data, 'saveSync').mockRejectedValue(new Error('still down'));
    await deliver(w.repo.id, 'push', pushEvent(w, ['DEV-1 doomed']));
    const id = queue.ids[0]!;
    for (let i = 0; i < MAX_ATTEMPTS; i++) await expect(processor.process(id)).rejects.toThrow();
    const row = await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS });
    await processor.process(id); // FAILED events are left alone
    expect((await db.gitHubWebhookEvent.findUniqueOrThrow({ where: { id } })).attempts).toBe(
      MAX_ATTEMPTS,
    );
    spy.mockRestore();
  });
});
