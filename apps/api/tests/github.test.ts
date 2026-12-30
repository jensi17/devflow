import request from 'supertest';
import { createApp } from '../src/app';
import { decryptSecret } from '../src/common/token-crypto';
import { signBody } from '../src/modules/webhooks/webhook.signature';
import { createPrismaClient } from '../src/db/client';
import { signState } from '../src/common/signed-state';
import {
  prisma,
  call as callUnconfigured,
  makeTask,
  makeTeam,
  makeUser,
  type TestUser,
} from './helpers/world';
import { testEnv } from './helpers/app';
import { getTestDatabaseUrl } from './setup/test-env';

const KEY = 'c'.repeat(64);
const env = testEnv({
  TOKEN_ENCRYPTION_KEY: KEY,
  GITHUB_CLIENT_ID: 'client-id-123',
  GITHUB_CLIENT_SECRET: 'client-secret-xyz',
});

// ───────────── a fake GitHub ─────────────
interface HookBody {
  events: string[];
  config: { url: string; secret: string; content_type: string };
}

interface Fake {
  viewers: Map<string, { id: number; login: string }>; // token -> viewer
  repos: Record<string, { id: number; owner: string; name: string }>;
  commits: { sha: string; message: string }[];
  pulls: { number: number; title: string; head: string; updated: string; merged?: boolean }[];
  calls: { url: string; auth: string | null }[];
  hooks: { id: number; owner: string; name: string; body: HookBody }[];
  deletedHooks: number[];
  hookMode: 'ok' | 'forbidden';
}
let fake: Fake;
let tokenCounter = 0;
let idCounter = 5_000_000 + Math.floor(Math.random() * 1_000_000);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const auth = new Headers(init?.headers).get('authorization');
  fake.calls.push({ url, auth });

  if (url === 'https://github.com/login/oauth/access_token') {
    const { code } = JSON.parse(String(init?.body)) as { code: string };
    return json(
      code.startsWith('good-')
        ? { access_token: `tok-${code}`, scope: 'repo,read:user' }
        : { error: 'bad_verification_code' },
    );
  }
  const token = auth?.replace('Bearer ', '') ?? '';
  const path = url.replace('https://api.github.com', '');
  const hook = /^\/repos\/([^/]+)\/([^/]+)\/hooks(?:\/(\d+))?$/.exec(path);
  if (hook && init?.method === 'POST') {
    if (fake.hookMode === 'forbidden') return json({ message: 'Must have admin rights' }, 403);
    const id = ++idCounter;
    fake.hooks.push({ id, owner: hook[1]!, name: hook[2]!, body: JSON.parse(String(init.body)) });
    return json({ id }, 201);
  }
  if (hook && init?.method === 'DELETE') {
    fake.deletedHooks.push(Number(hook[3]));
    return new Response(null, { status: 204 });
  }
  if (path === '/user') {
    const v = fake.viewers.get(token.replace('tok-good-', ''));
    return v ? json(v) : json({ message: 'Bad credentials' }, 401);
  }
  if (path.startsWith('/user/repos')) {
    return json(Object.values(fake.repos).map((r) => rawRepo(r)));
  }
  const m = /^\/repos\/([^/]+)\/([^/?]+)(\/commits|\/pulls)?/.exec(path);
  if (m) {
    const repo = fake.repos[`${m[1]}/${m[2]}`.toLowerCase()];
    if (!repo) return json({ message: 'Not Found' }, 404);
    if (m[3] === '/commits') {
      return json(
        fake.commits.map((c) => ({
          sha: c.sha,
          html_url: `https://github.com/x/y/commit/${c.sha}`,
          author: { login: 'octo' },
          commit: {
            message: c.message,
            author: { name: 'Octo', date: '2026-12-01T10:00:00Z' },
            committer: null,
          },
        })),
      );
    }
    if (m[3] === '/pulls') {
      return json(
        fake.pulls.map((p) => ({
          number: p.number,
          title: p.title,
          state: p.merged ? 'closed' : 'open',
          html_url: `https://github.com/x/y/pull/${p.number}`,
          merged_at: p.merged ? p.updated : null,
          updated_at: p.updated,
          head: { ref: p.head },
          base: { ref: 'main' },
          user: { login: 'octo' },
        })),
      );
    }
    return json(rawRepo(repo));
  }
  return json({}, 404);
};

const rawRepo = (r: { id: number; owner: string; name: string }) => ({
  id: r.id,
  name: r.name,
  full_name: `${r.owner}/${r.name}`,
  html_url: `https://github.com/${r.owner}/${r.name}`,
  default_branch: 'main',
  private: false,
  owner: { login: r.owner },
});

const ghPrisma = createPrismaClient(getTestDatabaseUrl());
const app = createApp(env, { prisma: ghPrisma, fetchFn: fakeFetch });
const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, user?: TestUser) => {
  const req = request(app)[method](`/api/v1${path}`);
  return user ? req.set('Authorization', `Bearer ${user.token}`) : req;
};

function addRepo(owner: string, name: string) {
  const repo = { id: ++idCounter, owner, name };
  fake.repos[`${owner}/${name}`.toLowerCase()] = repo;
  return repo;
}

/** Runs the real connect + callback flow for a user. Returns the callback response. */
async function connectGitHub(user: TestUser, login = `gh-${user.id.slice(0, 8)}`) {
  const code = `good-${++tokenCounter}`;
  fake.viewers.set(String(tokenCounter), { id: ++idCounter, login });
  const start = await call('post', '/github/connect', user);
  const url = new URL(start.body.data.url as string);
  const cookie = (start.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  const cb = await request(app)
    .get('/api/v1/github/callback')
    .query({ code, state: url.searchParams.get('state') })
    .set('Cookie', cookie);
  return { start, url, cookie, cb, code };
}

beforeEach(() => {
  fake = {
    viewers: new Map(),
    repos: {},
    commits: [],
    pulls: [],
    calls: [],
    hooks: [],
    deletedHooks: [],
    hookMode: 'ok',
  };
});
afterAll(async () => {
  await ghPrisma.$disconnect();
  await prisma.$disconnect();
});

describe('not configured (AWAITING CONFIG)', () => {
  it('reports it and refuses to start OAuth, but the app still works', async () => {
    const u = await makeUser();
    const status = await callUnconfigured('get', '/github/status', u);
    expect(status.body.data).toEqual({
      configured: false,
      oauthAvailable: false,
      connected: false,
      method: null,
      login: null,
    });
    const start = await callUnconfigured('post', '/github/connect', u);
    expect(start.status).toBe(503);
    expect(start.body.error.code).toBe('GITHUB_NOT_CONFIGURED');
  });
});

describe('connecting a GitHub account', () => {
  it('stores the token encrypted and never returns it', async () => {
    const u = await makeUser();
    const { url, cb } = await connectGitHub(u, 'octocat');

    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-id-123');
    expect(url.searchParams.get('scope')).toBe('repo read:user');
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe('http://localhost:3000/dashboard?github=connected');

    const row = await prisma.gitHubAccount.findUniqueOrThrow({ where: { userId: u.id } });
    expect(row.encryptedToken).not.toContain('tok-');
    expect(decryptSecret(row.encryptedToken, KEY)).toMatch(/^tok-good-/);

    const status = await call('get', '/github/status', u);
    expect(status.body.data).toEqual({
      configured: true,
      oauthAvailable: true,
      connected: true,
      method: 'oauth',
      login: 'octocat',
    });
    expect(JSON.stringify(status.body)).not.toContain(row.encryptedToken);
  });

  it('rejects a callback with no state cookie (cross-browser / forged link)', async () => {
    const u = await makeUser();
    const { url, code } = await connectGitHub(u); // a valid flow exists, but we replay it without the cookie
    await prisma.gitHubAccount.deleteMany({ where: { userId: u.id } });
    const res = await request(app)
      .get('/api/v1/github/callback')
      .query({ code, state: url.searchParams.get('state') });
    expect(res.headers.location).toContain('github=invalid');
    expect(await prisma.gitHubAccount.count({ where: { userId: u.id } })).toBe(0);
  });

  it('rejects a wrong cookie nonce, a tampered state and an expired state', async () => {
    const u = await makeUser();
    const start = await call('post', '/github/connect', u);
    const state = new URL(start.body.data.url).searchParams.get('state')!;

    const wrongCookie = await request(app)
      .get('/api/v1/github/callback')
      .query({ code: 'good-1', state })
      .set('Cookie', 'devflow_gh_state=not-the-nonce');
    expect(wrongCookie.headers.location).toContain('github=invalid');

    const tampered = await request(app)
      .get('/api/v1/github/callback')
      .query({ code: 'good-1', state: state.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) })
      .set('Cookie', (start.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!);
    expect(tampered.headers.location).toContain('github=invalid');

    const expired = signState({ u: u.id, n: 'n1', e: Date.now() - 1000 }, env.JWT_ACCESS_SECRET);
    const old = await request(app)
      .get('/api/v1/github/callback')
      .query({ code: 'good-1', state: expired })
      .set('Cookie', 'devflow_gh_state=n1');
    expect(old.headers.location).toContain('github=invalid');
    expect(await prisma.gitHubAccount.count({ where: { userId: u.id } })).toBe(0);
  });

  it('handles the user denying access and a bad code', async () => {
    const u = await makeUser();
    const denied = await request(app)
      .get('/api/v1/github/callback')
      .query({ error: 'access_denied' });
    expect(denied.headers.location).toContain('github=denied');

    const start = await call('post', '/github/connect', u);
    const res = await request(app)
      .get('/api/v1/github/callback')
      .query({ code: 'bad-code', state: new URL(start.body.data.url).searchParams.get('state') })
      .set('Cookie', (start.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!);
    expect(res.headers.location).toContain('github=error');
  });

  it('refuses a GitHub account that is already linked to another user', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const ghId = ++idCounter;
    for (const [user, ok] of [
      [a, true],
      [b, false],
    ] as const) {
      const code = `good-${++tokenCounter}`;
      fake.viewers.set(String(tokenCounter), { id: ghId, login: 'shared' });
      const start = await call('post', '/github/connect', user);
      const res = await request(app)
        .get('/api/v1/github/callback')
        .query({ code, state: new URL(start.body.data.url).searchParams.get('state') })
        .set('Cookie', (start.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!);
      expect(res.headers.location).toContain(ok ? 'github=connected' : 'github=taken');
    }
  });

  it('disconnect deletes the stored token', async () => {
    const u = await makeUser();
    await connectGitHub(u);
    expect((await call('delete', '/github/connection', u)).status).toBe(200);
    expect(await prisma.gitHubAccount.count({ where: { userId: u.id } })).toBe(0);
  });

  it('lists repositories using the stored token, sent only in the header', async () => {
    const u = await makeUser();
    await connectGitHub(u);
    addRepo('acme', 'api');
    const res = await call('get', '/github/repos', u);
    expect(res.status).toBe(200);
    expect(res.body.data.repositories).toEqual([
      expect.objectContaining({ owner: 'acme', name: 'api', fullName: 'acme/api' }),
    ]);
    const reposCall = fake.calls.find((c) => c.url.includes('/user/repos'))!;
    expect(reposCall.auth).toMatch(/^Bearer tok-good-/);
    expect(reposCall.url).not.toContain('tok-');
  });

  it('asks the user to reconnect when the stored token cannot be decrypted', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    await ghPrisma.gitHubAccount.update({
      where: { userId: t.manager.id },
      data: { encryptedToken: 'v1.broken.value.here' },
    });
    const put = await call('put', `${t.base}/github`, t.manager).send({ owner: 'a', name: 'b' });
    expect(put.status).toBe(409);
    expect(put.body.error.code).toBe('GITHUB_TOKEN_INVALID');
  });

  it('asks the user to reconnect when GitHub says the token was revoked', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    const revoked = createApp(env, {
      prisma: ghPrisma,
      fetchFn: async () => new Response('{}', { status: 401 }),
    });
    const res = await request(revoked)
      .put(`/api/v1${t.base}/github`)
      .set('Authorization', `Bearer ${t.manager.token}`)
      .send({ owner: 'acme', name: 'one' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('GITHUB_TOKEN_INVALID');
  });
});

describe('connecting with a personal access token', () => {
  const PAT = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
  const putToken = (user: TestUser, token: string, target = call) =>
    target('put', '/github/token', user).send({ token });

  it('checks the token with GitHub, stores it encrypted and never returns it', async () => {
    const u = await makeUser();
    fake.viewers.set(PAT, { id: ++idCounter, login: 'patuser' });
    const res = await putToken(u, PAT);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      configured: true,
      oauthAvailable: true,
      connected: true,
      method: 'token',
      login: 'patuser',
    });
    expect(JSON.stringify(res.body)).not.toContain(PAT);

    const row = await prisma.gitHubAccount.findUniqueOrThrow({ where: { userId: u.id } });
    expect(row.encryptedToken).not.toContain(PAT);
    expect(decryptSecret(row.encryptedToken, KEY)).toBe(PAT);

    const status = await call('get', '/github/status', u);
    expect(JSON.stringify(status.body)).not.toContain(PAT);
    expect(status.body.data.method).toBe('token');
  });

  it('refuses a token GitHub does not accept and stores nothing', async () => {
    const u = await makeUser();
    const res = await putToken(u, 'ghp_thisTokenIsNotKnownToGitHub12345');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('GITHUB_TOKEN_REJECTED');
    expect(await prisma.gitHubAccount.count({ where: { userId: u.id } })).toBe(0);
  });

  it('validates the shape before calling GitHub, and needs sign-in', async () => {
    const u = await makeUser();
    const before = fake.calls.length;
    for (const bad of [
      '',
      'short',
      'has spaces in it but is long enough to pass length',
      'x'.repeat(300),
    ]) {
      const res = await putToken(u, bad);
      expect(res.status).toBe(400);
    }
    expect(fake.calls.length).toBe(before);
    const anon = await request(app).put('/api/v1/github/token').send({ token: PAT });
    expect(anon.status).toBe(401);
  });

  it("keeps every user's token private: syncing and listing use only the caller's own", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const patB = 'ghp_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    fake.viewers.set(PAT, { id: ++idCounter, login: 'user-a' });
    fake.viewers.set(patB, { id: ++idCounter, login: 'user-b' });
    addRepo('org', 'shared');
    await putToken(a, PAT);

    // B has not connected: A's token is not used for B.
    const statusB = await call('get', '/github/status', b);
    expect(statusB.body.data.connected).toBe(false);
    const listB = await call('get', '/github/repos', b);
    expect(listB.status).toBe(409);
    expect(listB.body.error.code).toBe('GITHUB_NOT_CONNECTED');

    await putToken(b, patB);
    fake.calls.length = 0;
    await call('get', '/github/repos', a);
    await call('get', '/github/repos', b);
    const auths = fake.calls.map((c) => c.auth);
    expect(auths).toEqual([`Bearer ${PAT}`, `Bearer ${patB}`]);
  });

  it('refuses a GitHub account that is already linked to another user', async () => {
    const a = await makeUser();
    const b = await makeUser();
    fake.viewers.set(PAT, { id: ++idCounter, login: 'same-person' });
    expect((await putToken(a, PAT)).status).toBe(200);
    const res = await putToken(b, PAT);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('GITHUB_ACCOUNT_TAKEN');
  });

  it('disconnect deletes the token, and connecting again replaces it', async () => {
    const u = await makeUser();
    fake.viewers.set(PAT, { id: ++idCounter, login: 'patuser' });
    await putToken(u, PAT);
    expect((await call('delete', '/github/connection', u)).status).toBe(200);
    expect(await prisma.gitHubAccount.count({ where: { userId: u.id } })).toBe(0);
    expect((await putToken(u, PAT)).status).toBe(200);
    expect(await prisma.gitHubAccount.count({ where: { userId: u.id } })).toBe(1);
  });

  it('switches an OAuth connection to a token in one step', async () => {
    const u = await makeUser();
    await connectGitHub(u, 'switcher');
    const before = await prisma.gitHubAccount.findUniqueOrThrow({ where: { userId: u.id } });
    fake.viewers.set(PAT, { id: Number(before.githubUserId), login: 'switcher' });

    const res = await putToken(u, PAT);

    expect(res.status).toBe(200);
    expect(res.body.data.method).toBe('token');
    const after = await prisma.gitHubAccount.findUniqueOrThrow({ where: { userId: u.id } });
    expect(decryptSecret(after.encryptedToken, KEY)).toBe(PAT);
  });

  it('works with only the encryption key (no OAuth app) and says so', async () => {
    const keyOnly = testEnv({ TOKEN_ENCRYPTION_KEY: KEY });
    const app2 = createApp(keyOnly, { prisma: ghPrisma, fetchFn: fakeFetch });
    const u = await makeUser();
    fake.viewers.set(PAT, { id: ++idCounter, login: 'patuser' });
    const res = await request(app2)
      .put('/api/v1/github/token')
      .set('Authorization', `Bearer ${u.token}`)
      .send({ token: PAT });
    expect(res.status).toBe(200);
    expect(res.body.data.oauthAvailable).toBe(false);
    expect(res.body.data.configured).toBe(true);
    const oauth = await request(app2)
      .post('/api/v1/github/connect')
      .set('Authorization', `Bearer ${u.token}`);
    expect(oauth.status).toBe(503);
  });

  it('is unavailable (503) when the server has no encryption key', async () => {
    const u = await makeUser();
    const res = await putToken(u, PAT, callUnconfigured as unknown as typeof call);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('GITHUB_NOT_CONFIGURED');
  });

  it('lets a connected token pick a repository and sync, like OAuth', async () => {
    const t = await makeTeam();
    fake.viewers.set(PAT, { id: ++idCounter, login: 'patuser' });
    addRepo('org', 'app');
    await putToken(t.manager, PAT);
    const res = await call('put', `${t.base}/github`, t.manager).send({
      owner: 'org',
      name: 'app',
    });
    expect(res.status).toBe(201);
    expect((await call('post', `${t.base}/github/sync`, t.manager)).status).toBe(200);
  });
});

describe('connecting a repository to a project', () => {
  it('lets a manager connect; GitHub, not the client, decides what is stored', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('Acme', 'Platform');
    // The client uses different casing; the stored values come from GitHub.
    const res = await call('put', `${t.base}/github`, t.manager).send({
      owner: 'acme',
      name: 'platform',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.repository).toMatchObject({
      owner: 'Acme',
      name: 'Platform',
      url: 'https://github.com/Acme/Platform',
    });
    const got = await call('get', `${t.base}/github`, t.dev);
    expect(got.body.data.repository.name).toBe('Platform');
  });

  it('is manager-only, and invisible to people outside the project', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    await connectGitHub(t.dev);
    addRepo('acme', 'one');
    const body = { owner: 'acme', name: 'one' };
    expect((await call('put', `${t.base}/github`, t.dev).send(body)).status).toBe(403);
    expect((await call('post', `${t.base}/github/sync`, t.dev)).status).toBe(403);
    expect((await call('delete', `${t.base}/github`, t.dev)).status).toBe(403);

    // A workspace developer who is not on the project, and a stranger, see a 404.
    const loner = await makeUser();
    await prisma.workspaceMember.create({
      data: { workspaceId: t.ws.id, userId: loner.id, role: 'DEVELOPER' },
    });
    expect((await call('get', `${t.base}/github`, loner)).status).toBe(404);
    expect((await call('get', `${t.base}/github`, t.outsider)).status).toBe(404);
    expect((await call('put', `${t.base}/github`, t.outsider).send(body)).status).toBe(404);
  });

  it('needs the caller to have connected GitHub', async () => {
    const t = await makeTeam();
    addRepo('acme', 'one');
    const res = await call('put', `${t.base}/github`, t.manager).send({
      owner: 'acme',
      name: 'one',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('GITHUB_NOT_CONNECTED');
  });

  it('cannot attach a repository the caller cannot see', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    const res = await call('put', `${t.base}/github`, t.manager).send({
      owner: 'someone',
      name: 'secret',
    });
    expect(res.status).toBe(404);
    expect(await prisma.gitHubRepository.count({ where: { projectId: t.project.id } })).toBe(0);
  });

  it('validates owner and name', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    const res = await call('put', `${t.base}/github`, t.manager).send({
      owner: '../x',
      name: 'a b',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('allows one repository per project and one project per repository', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'one');
    addRepo('acme', 'two');
    expect(
      (await call('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'one' }))
        .status,
    ).toBe(201);

    const again = await call('put', `${t.base}/github`, t.manager).send({
      owner: 'acme',
      name: 'two',
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REPOSITORY_ALREADY_CONNECTED');

    // Another project (even in another workspace) cannot claim the same GitHub repository.
    const t2 = await makeTeam('OTH');
    await connectGitHub(t2.manager);
    const taken = await call('put', `${t2.base}/github`, t2.manager).send({
      owner: 'acme',
      name: 'one',
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('REPOSITORY_IN_USE');
  });
});

describe('concurrent connects', () => {
  it('lets exactly one of two simultaneous requests win', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'race-a');
    addRepo('acme', 'race-b');
    const [a, b] = await Promise.all([
      call('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'race-a' }),
      call('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'race-b' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await ghPrisma.gitHubRepository.count({ where: { projectId: t.project.id } })).toBe(1);
  });
});

describe('syncing commits and pull requests into task links', () => {
  async function setup() {
    const t = await makeTeam('DEV');
    await connectGitHub(t.manager);
    addRepo('acme', 'app');
    const tasks = [];
    for (const title of ['one', 'two', 'three'])
      tasks.push((await makeTask(t.base, t.manager, { title })).task);
    return { t, tasks };
  }
  const connect = (t: Awaited<ReturnType<typeof makeTeam>>) =>
    call('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'app' });
  const linksOf = async (
    t: Awaited<ReturnType<typeof makeTeam>>,
    taskId: string,
    as: TestUser = t.dev,
  ) =>
    (await call('get', `${t.base}/tasks/${taskId}/github`, as)).body.data as {
      commits: { sha: string }[];
      pullRequests: { number: number; title: string; state: string }[];
    };

  it("links commits and PRs that mention this project's task keys", async () => {
    const { t, tasks } = await setup();
    fake.commits = [
      { sha: 'a1', message: 'DEV-1: add thing' },
      { sha: 'a2', message: 'no key here' },
      { sha: 'a3', message: 'fix DEV-1 and DEV-2' },
    ];
    fake.pulls = [
      {
        number: 7,
        title: 'Implement DEV-3',
        head: 'feature/DEV-3-x',
        updated: '2026-12-02T00:00:00Z',
      },
    ];
    const res = await connect(t);
    expect(res.status).toBe(201);
    expect(res.body.data.sync).toEqual({ commits: 3, pullRequests: 1, linksCreated: 4 });

    expect((await linksOf(t, tasks[0]!.id)).commits.map((c) => c.sha).sort()).toEqual(['a1', 'a3']);
    expect((await linksOf(t, tasks[1]!.id)).commits.map((c) => c.sha)).toEqual(['a3']);
    const third = await linksOf(t, tasks[2]!.id);
    expect(third.pullRequests).toEqual([expect.objectContaining({ number: 7, state: 'OPEN' })]);
  });

  it("ignores other projects' keys, look-alikes, unknown numbers and deleted tasks", async () => {
    const { t, tasks } = await setup();
    // Same key and number in ANOTHER workspace, plus another project here with key WEB.
    const other = await makeTeam('DEV');
    const foreign = (await makeTask(other.base, other.manager, { title: 'foreign' })).task;
    const web = await call('post', `/workspaces/${t.ws.id}/projects`, t.manager).send({
      key: 'WEB',
      name: 'Web',
    });
    const webTask = (
      await makeTask(`/workspaces/${t.ws.id}/projects/${web.body.data.project.id}`, t.manager)
    ).task;
    await call('delete', `${t.base}/tasks/${tasks[1]!.id}`, t.manager); // DEV-2 deleted

    fake.commits = [
      { sha: 'b1', message: 'WEB-1 belongs to another project' },
      { sha: 'b2', message: 'UTF-8 and dev-1 and DEV-99 and DEV-2' },
      { sha: 'b3', message: 'real DEV-3' },
    ];
    const res = await connect(t);
    expect(res.body.data.sync.linksCreated).toBe(1);
    expect(await ghPrisma.taskGitHubLink.count({ where: { taskId: foreign.id } })).toBe(0);
    expect(await ghPrisma.taskGitHubLink.count({ where: { taskId: webTask.id } })).toBe(0);
    expect(await ghPrisma.taskGitHubLink.count({ where: { taskId: tasks[1]!.id } })).toBe(0);
    expect((await linksOf(t, tasks[2]!.id)).commits.map((c) => c.sha)).toEqual(['b3']);
  });

  it('is idempotent: syncing again adds nothing', async () => {
    const { t, tasks } = await setup();
    fake.commits = [{ sha: 'c1', message: 'DEV-1 work' }];
    fake.pulls = [{ number: 1, title: 'DEV-1', head: 'x', updated: '2026-12-02T00:00:00Z' }];
    await connect(t);
    const again = await call('post', `${t.base}/github/sync`, t.manager);
    expect(again.body.data).toEqual({ commits: 1, pullRequests: 1, linksCreated: 0 });
    const links = await linksOf(t, tasks[0]!.id);
    expect(links.commits).toHaveLength(1);
    expect(links.pullRequests).toHaveLength(1);
  });

  it('picks up new activity on a later sync and applies newer PR data only', async () => {
    const { t, tasks } = await setup();
    fake.pulls = [
      { number: 5, title: 'DEV-1 first title', head: 'x', updated: '2026-12-02T00:00:00Z' },
    ];
    await connect(t);

    fake.pulls = [
      {
        number: 5,
        title: 'DEV-1 newer title',
        head: 'x',
        updated: '2026-12-05T00:00:00Z',
        merged: true,
      },
    ];
    await call('post', `${t.base}/github/sync`, t.manager);
    let pr = (await linksOf(t, tasks[0]!.id)).pullRequests[0]!;
    expect(pr).toMatchObject({ title: 'DEV-1 newer title', state: 'MERGED' });

    // An older snapshot arriving later must not roll the PR back.
    fake.pulls = [
      { number: 5, title: 'DEV-1 stale title', head: 'x', updated: '2026-12-03T00:00:00Z' },
    ];
    await call('post', `${t.base}/github/sync`, t.manager);
    pr = (await linksOf(t, tasks[0]!.id)).pullRequests[0]!;
    expect(pr).toMatchObject({ title: 'DEV-1 newer title', state: 'MERGED' });
  });

  it("does not expose another project's task links through this project's URL", async () => {
    const { t } = await setup();
    const other = await makeTeam('DEV');
    const foreign = (await makeTask(other.base, other.manager)).task;
    const res = await call('get', `${t.base}/tasks/${foreign.id}/github`, t.manager);
    expect(res.status).toBe(404);
    expect((await call('get', `${t.base}/tasks/not-a-uuid/github`, t.manager)).status).toBe(404);
  });

  it('disconnecting removes the repository, its commits and its links', async () => {
    const { t, tasks } = await setup();
    fake.commits = [{ sha: 'd1', message: 'DEV-1' }];
    await connect(t);
    expect((await call('delete', `${t.base}/github`, t.manager)).status).toBe(200);
    expect((await call('get', `${t.base}/github`, t.manager)).body.data.repository).toBeNull();
    expect((await linksOf(t, tasks[0]!.id)).commits).toHaveLength(0);
    expect(
      await ghPrisma.gitHubCommit.count({
        where: { sha: 'd1', repository: { projectId: t.project.id } },
      }),
    ).toBe(0);
    expect((await call('delete', `${t.base}/github`, t.manager)).status).toBe(404);
    expect((await call('post', `${t.base}/github/sync`, t.manager)).status).toBe(404);
  });
});

describe('webhook registration', () => {
  const publicEnv = testEnv({
    TOKEN_ENCRYPTION_KEY: KEY,
    GITHUB_CLIENT_ID: 'client-id-123',
    GITHUB_CLIENT_SECRET: 'client-secret-xyz',
    API_PUBLIC_URL: 'https://devflow.example.com',
  });
  const queued: string[] = [];
  const publicApp = createApp(publicEnv, {
    prisma: ghPrisma,
    fetchFn: fakeFetch,
    queue: { enqueueWebhook: async (id) => void queued.push(id) },
  });
  const pcall = (method: 'get' | 'post' | 'put' | 'delete', path: string, user: TestUser) =>
    request(publicApp)[method](`/api/v1${path}`).set('Authorization', `Bearer ${user.token}`);

  it('gives every repository its own encrypted secret, even without a public URL', async () => {
    const a = await makeTeam();
    const b = await makeTeam('OTH');
    await connectGitHub(a.manager);
    await connectGitHub(b.manager);
    addRepo('acme', 'secret-a');
    addRepo('acme', 'secret-b');
    const ra = await call('put', `${a.base}/github`, a.manager).send({
      owner: 'acme',
      name: 'secret-a',
    });
    await call('put', `${b.base}/github`, b.manager).send({ owner: 'acme', name: 'secret-b' });

    // Local development: GitHub cannot reach localhost, so no hook is registered.
    expect(ra.body.data.repository.webhook).toMatchObject({
      registered: false,
      publicUrlConfigured: false,
    });
    expect(fake.hooks).toHaveLength(0);

    const rows = await prisma.gitHubRepository.findMany({
      where: { projectId: { in: [a.project.id, b.project.id] } },
    });
    const secrets = rows.map((r) => decryptSecret(r.webhookSecretEnc!, KEY));
    expect(new Set(secrets).size).toBe(2);
    expect(secrets.every((x) => x.length === 64)).toBe(true);
    expect(JSON.stringify(ra.body)).not.toContain(secrets[0]!);
  });

  it('refuses to register while the server URL is not public', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'local');
    await call('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'local' });
    const res = await call('post', `${t.base}/github/webhook`, t.manager);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('WEBHOOK_URL_NOT_PUBLIC');
    expect(fake.hooks).toHaveLength(0);
  });

  it('registers the hook at connect time and the secret GitHub got really verifies deliveries', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'live');
    const res = await pcall('put', `${t.base}/github`, t.manager).send({
      owner: 'acme',
      name: 'live',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.repository.webhook).toMatchObject({
      registered: true,
      publicUrlConfigured: true,
    });

    const row = await prisma.gitHubRepository.findFirstOrThrow({
      where: { projectId: t.project.id },
    });
    expect(fake.hooks).toHaveLength(1);
    const hook = fake.hooks[0]!;
    expect(hook.body.config.url).toBe(
      `https://devflow.example.com/api/v1/webhooks/github/${row.id}`,
    );
    expect(hook.body.config.content_type).toBe('json');
    expect(hook.body.events).toEqual([
      'push',
      'pull_request',
      'pull_request_review',
      'workflow_run',
    ]);
    expect(row.webhookId).toBe(BigInt(hook.id));
    // The plaintext secret sent to GitHub is exactly what we stored (encrypted).
    expect(decryptSecret(row.webhookSecretEnc!, KEY)).toBe(hook.body.config.secret);

    // And a delivery signed with it is accepted by the receiver.
    const body = JSON.stringify({ zen: 'hello', repository: { id: Number(row.githubRepoId) } });
    const delivered = await request(publicApp)
      .post(new URL(hook.body.config.url).pathname)
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', signBody(body, hook.body.config.secret))
      .set('X-GitHub-Event', 'ping')
      .set('X-GitHub-Delivery', crypto.randomUUID())
      .send(body);
    expect(delivered.status).toBe(202);
    expect(queued).toHaveLength(1);
  });

  it('still connects when GitHub refuses the hook, and says why on an explicit retry', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'no-admin');
    fake.hookMode = 'forbidden';
    const res = await pcall('put', `${t.base}/github`, t.manager).send({
      owner: 'acme',
      name: 'no-admin',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.repository.webhook.registered).toBe(false);

    const retry = await pcall('post', `${t.base}/github/webhook`, t.manager);
    expect(retry.status).toBe(403);
    expect(retry.body.error.code).toBe('GITHUB_FORBIDDEN');

    fake.hookMode = 'ok';
    const ok = await pcall('post', `${t.base}/github/webhook`, t.manager);
    expect(ok.status).toBe(200);
    expect(ok.body.data.repository.webhook.registered).toBe(true);
  });

  it('replaces the old hook when registering again, and only managers may', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'again');
    await pcall('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'again' });
    const first = fake.hooks[0]!;
    expect((await pcall('post', `${t.base}/github/webhook`, t.dev)).status).toBe(403);
    await pcall('post', `${t.base}/github/webhook`, t.manager);
    expect(fake.deletedHooks).toEqual([first.id]);
    expect(fake.hooks).toHaveLength(2);
    expect(fake.hooks[1]!.body.config.secret).not.toBe(first.body.config.secret);
  });

  it('removes the hook from GitHub when the repository is unlinked', async () => {
    const t = await makeTeam();
    await connectGitHub(t.manager);
    addRepo('acme', 'unlink');
    await pcall('put', `${t.base}/github`, t.manager).send({ owner: 'acme', name: 'unlink' });
    const hookId = fake.hooks[0]!.id;
    expect((await pcall('delete', `${t.base}/github`, t.manager)).status).toBe(200);
    expect(fake.deletedHooks).toEqual([hookId]);
  });
});
