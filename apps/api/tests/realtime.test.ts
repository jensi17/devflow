import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import { REALTIME_EVENTS } from '@devflow/shared';
import { createApp } from '../src/app';
import { createPrismaClient } from '../src/db/client';
import { signAccessToken } from '../src/modules/auth/token.service';
import { attachSocketServer, type SocketRuntime } from '../src/modules/realtime/socket.server';
import { testEnv } from './helpers/app';
import { makeTeam, makeUser, makeWorkspace, prisma, type TestUser } from './helpers/world';
import { getTestDatabaseUrl } from './setup/test-env';
import request from 'supertest';

const env = testEnv();
const db = createPrismaClient(getTestDatabaseUrl());
let server: http.Server;
let sockets: SocketRuntime;
let url: string;
let app: ReturnType<typeof createApp>;
const open: Socket[] = [];

beforeAll(async () => {
  server = http.createServer();
  sockets = attachSocketServer(server, { env, prisma: db });
  app = createApp(env, { prisma: db, bus: sockets.bus });
  server.on('request', app);
  await new Promise<void>((r) => server.listen(0, r));
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  for (const s of open.splice(0)) s.disconnect();
});
afterAll(async () => {
  await sockets.close();
  await db.$disconnect();
  await prisma.$disconnect();
});

const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, user: TestUser) =>
  request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${user.token}`);

/** Like the shared helper, but goes through THIS file's app, which has the realtime bus. */
async function makeTask(base: string, user: TestUser, body: Record<string, unknown> = {}) {
  const res = await api('post', `${base}/tasks`, user).send({ title: 'A task', ...body });
  return { res, task: res.body.data.task as { id: string; key: string } };
}

function connect(token: string | undefined): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connectClient(url, {
      auth: token === undefined ? {} : { token },
      reconnection: false,
      transports: ['websocket'],
    });
    open.push(s);
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}
const subscribe = (s: Socket, workspaceId: string, projectId: string) =>
  new Promise<boolean>((resolve) =>
    s.emit(REALTIME_EVENTS.subscribeProject, { workspaceId, projectId }, (r: { ok: boolean }) =>
      resolve(r.ok),
    ),
  );
const waitFor = <T>(s: Socket, event: string, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no ${event} within ${ms}ms`)), ms);
    s.once(event, (payload: T) => {
      clearTimeout(t);
      resolve(payload);
    });
  });
/** Resolves true if the event did NOT arrive within `ms`. */
const stayedQuiet = (s: Socket, event: string, ms = 400) =>
  new Promise<boolean>((resolve) => {
    const onEvent = () => resolve(false);
    s.once(event, onEvent);
    setTimeout(() => {
      s.off(event, onEvent);
      resolve(true);
    }, ms);
  });

describe('socket authentication', () => {
  it('refuses a connection without a valid access token', async () => {
    await expect(connect(undefined)).rejects.toThrow('UNAUTHENTICATED');
    await expect(connect('not-a-jwt')).rejects.toThrow('UNAUTHENTICATED');
    const u = await makeUser();
    const forged = signAccessToken(
      u.id,
      testEnv({ JWT_ACCESS_SECRET: 'another-secret-another-secret-another-secret' }),
    );
    await expect(connect(forged)).rejects.toThrow('UNAUTHENTICATED');
  });

  it('accepts a valid token', async () => {
    const u = await makeUser();
    expect((await connect(u.token)).connected).toBe(true);
  });

  it('cuts the connection when the access token expires, so rights are re-checked', async () => {
    const shortEnv = testEnv({ ACCESS_TOKEN_TTL_SECONDS: '3' });
    const u = await makeUser();
    const s = await connect(signAccessToken(u.id, shortEnv));
    await waitFor(s, 'disconnect', 6000);
    expect(s.connected).toBe(false);
  });
});

describe('project rooms', () => {
  it('lets project members join, and denies everyone else with the same answer', async () => {
    const t = await makeTeam();
    const hidden = await makeUser('Hidden');
    const other = await makeWorkspace([{ user: hidden, role: 'ADMIN' }]);

    const dev = await connect(t.dev.token);
    expect(await subscribe(dev, t.ws.id, t.project.id)).toBe(true);

    const outsider = await connect(t.outsider.token);
    expect(await subscribe(outsider, t.ws.id, t.project.id)).toBe(false); // not in the workspace

    const foreign = await connect(hidden.token);
    expect(await subscribe(foreign, t.ws.id, t.project.id)).toBe(false); // other workspace
    expect(await subscribe(foreign, other.id, t.project.id)).toBe(false); // project id from elsewhere

    expect(await subscribe(dev, 'nope', t.project.id)).toBe(false); // malformed
  });

  it('keeps a developer out of a project they are not a member of', async () => {
    const t = await makeTeam();
    const dev3 = await makeUser('Dev3');
    await prisma.workspaceMember.create({
      data: { workspaceId: t.ws.id, userId: dev3.id, role: 'DEVELOPER' },
    });
    const s = await connect(dev3.token);
    expect(await subscribe(s, t.ws.id, t.project.id)).toBe(false);
    // ...but managers see every project in the workspace, like REST.
    const m = await connect(t.manager.token);
    expect(await subscribe(m, t.ws.id, t.project.id)).toBe(true);
  });

  it('broadcasts task changes to subscribers only, as ids with no task content', async () => {
    const t = await makeTeam();
    const other = await makeTeam('OTH');
    const watcher = await connect(t.dev.token);
    await subscribe(watcher, t.ws.id, t.project.id);
    const elsewhere = await connect(other.dev.token);
    await subscribe(elsewhere, other.ws.id, other.project.id);

    const heard = waitFor<Record<string, unknown>>(watcher, REALTIME_EVENTS.taskChanged);
    const { task } = await makeTask(t.base, t.manager, { title: 'Top secret title' });
    const event = await heard;
    expect(event).toEqual({
      projectId: t.project.id,
      taskId: task.id,
      change: 'created',
      actorId: t.manager.id,
    });
    expect(JSON.stringify(event)).not.toContain('Top secret');
    expect(await stayedQuiet(elsewhere, REALTIME_EVENTS.taskChanged)).toBe(true);
  });

  it('reports update, move and delete, and stops after unsubscribing', async () => {
    const t = await makeTeam();
    const { task } = await makeTask(t.base, t.manager);
    const s = await connect(t.manager.token);
    await subscribe(s, t.ws.id, t.project.id);

    let p = waitFor<{ change: string }>(s, REALTIME_EVENTS.taskChanged);
    await api('patch', `${t.base}/tasks/${task.id}`, t.manager).send({ title: 'x' });
    expect((await p).change).toBe('updated');
    p = waitFor(s, REALTIME_EVENTS.taskChanged);
    await api('post', `${t.base}/tasks/${task.id}/move`, t.manager).send({ status: 'IN_PROGRESS' });
    expect((await p).change).toBe('moved');
    p = waitFor(s, REALTIME_EVENTS.taskChanged);
    await api('delete', `${t.base}/tasks/${task.id}`, t.manager);
    expect((await p).change).toBe('deleted');

    s.emit(REALTIME_EVENTS.unsubscribeProject, { workspaceId: t.ws.id, projectId: t.project.id });
    await new Promise((r) => setTimeout(r, 100));
    const quiet = stayedQuiet(s, REALTIME_EVENTS.taskChanged);
    await makeTask(t.base, t.manager);
    expect(await quiet).toBe(true);
  });

  it('does not announce a change that was rejected', async () => {
    const t = await makeTeam();
    const s = await connect(t.manager.token);
    await subscribe(s, t.ws.id, t.project.id);
    const quiet = stayedQuiet(s, REALTIME_EVENTS.taskChanged);
    const res = await api('post', `${t.base}/tasks`, t.manager).send({ title: '' });
    expect(res.status).toBe(400);
    expect(await quiet).toBe(true);
  });
});

describe('live notifications', () => {
  it('pushes a nudge to the assignee only, and the REST list has the details', async () => {
    const t = await makeTeam();
    const assignee = await connect(t.dev.token);
    const bystander = await connect(t.dev2.token);
    const nudge = waitFor<{ id: string }>(assignee, REALTIME_EVENTS.notificationCreated);

    const { task } = await makeTask(t.base, t.manager, {
      title: 'Fix login',
      assigneeId: t.dev.id,
    });
    const { id } = await nudge;
    expect(await stayedQuiet(bystander, REALTIME_EVENTS.notificationCreated)).toBe(true);

    const list = await api('get', '/notifications', t.dev);
    expect(list.body.data.unreadCount).toBe(1);
    expect(list.body.data.notifications[0]).toMatchObject({
      id,
      type: 'TASK_ASSIGNED',
      body: 'Fix login',
      read: false,
      data: { taskId: task.id, taskKey: task.key, projectId: t.project.id },
    });
  });
});
