import request from 'supertest';
import { createHash } from 'node:crypto';
import { signAccessToken } from '../src/modules/auth/token.service';
import { WorkspaceRepository } from '../src/modules/workspaces/workspace.repository';
import { slugify } from '../src/modules/workspaces/workspace.service';
import { buildTestApp } from './helpers/app';
import { resetDatabase } from './helpers/db';

const { app, prisma, env } = buildTestApp();

let counter = 0;

/** Users are created directly (no password hashing) because auth itself is tested elsewhere. */
async function makeUser(label = 'U') {
  const user = await prisma.user.create({
    data: {
      email: `ws${Date.now()}${++counter}@test.dev`,
      name: `${label}${counter}`,
      passwordHash: 'x',
    },
  });
  return { id: user.id, email: user.email, token: signAccessToken(user.id, env) };
}
type TestUser = Awaited<ReturnType<typeof makeUser>>;

const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, user?: TestUser) => {
  const req = request(app)[method](`/api/v1${path}`);
  return user ? req.set('Authorization', `Bearer ${user.token}`) : req;
};

/** Creates a workspace through the real API so the creator-becomes-admin path is exercised. */
async function createWorkspace(owner: TestUser, name = 'Acme') {
  const res = await call('post', '/workspaces', owner).send({ name });
  return res.body.data.workspace as { id: string; slug: string; name: string };
}

/** Adds a member directly in the DB (invitations are tested separately). */
async function addMember(
  workspaceId: string,
  user: TestUser,
  role: 'ADMIN' | 'MANAGER' | 'DEVELOPER',
) {
  await prisma.workspaceMember.create({ data: { workspaceId, userId: user.id, role } });
}

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('slugify', () => {
  it('lowercases, hyphenates and strips symbols', () => {
    expect(slugify('Acme Engineering!')).toBe('acme-engineering');
    expect(slugify('  --Café  Crew--  ')).toBe('cafe-crew');
  });
  it('falls back when nothing usable remains', () => {
    expect(slugify('!!!')).toBe('workspace');
  });
});

describe('create and list', () => {
  it('creates a workspace and makes the creator its ADMIN', async () => {
    const owner = await makeUser();
    const res = await call('post', '/workspaces', owner).send({ name: '  Acme Engineering ' });

    expect(res.status).toBe(201);
    expect(res.body.data.workspace).toMatchObject({ name: 'Acme Engineering', role: 'ADMIN' });
    expect(res.body.data.workspace.slug).toMatch(/^acme-engineering-[0-9a-f]+$/);

    const member = await prisma.workspaceMember.findFirstOrThrow({
      where: { workspaceId: res.body.data.workspace.id },
    });
    expect(member).toMatchObject({ userId: owner.id, role: 'ADMIN' });
  });

  it('rejects invalid names with field errors', async () => {
    const owner = await makeUser();
    const res = await call('post', '/workspaces', owner).send({ name: 'a' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fields.name).toBeDefined();
  });

  it('requires authentication', async () => {
    expect((await call('post', '/workspaces').send({ name: 'Acme' })).status).toBe(401);
    expect((await call('get', '/workspaces')).status).toBe(401);
  });

  it('two workspaces with the same name get different slugs', async () => {
    const owner = await makeUser();
    const a = await createWorkspace(owner, 'Same');
    const b = await createWorkspace(owner, 'Same');
    expect(a.slug).not.toBe(b.slug);
  });

  it('lists only the caller’s own workspaces, with their role', async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    const aliceWs = await createWorkspace(alice, 'Alice Co');
    await createWorkspace(bob, 'Bob Co');
    await addMember((await createWorkspace(bob, 'Shared')).id, alice, 'DEVELOPER');

    const res = await call('get', '/workspaces', alice);
    const names = res.body.data.workspaces.map((w: { name: string }) => w.name).sort();
    expect(names).toEqual(['Alice Co', 'Shared']);
    const mine = res.body.data.workspaces.find((w: { id: string }) => w.id === aliceWs.id);
    expect(mine.role).toBe('ADMIN');
  });
});

describe('workspace isolation (tenant boundary)', () => {
  it('a non-member gets the same 404 as for a workspace that does not exist, on every route', async () => {
    const owner = await makeUser();
    const outsider = await makeUser();
    const ws = await createWorkspace(owner);
    const ghostId = '00000000-0000-4000-8000-000000000000';

    const routes: ['get' | 'post' | 'patch' | 'delete', string, object?][] = [
      ['get', `/workspaces/${ws.id}`],
      ['patch', `/workspaces/${ws.id}`, { name: 'Hacked' }],
      ['get', `/workspaces/${ws.id}/members`],
      ['patch', `/workspaces/${ws.id}/members/${owner.id}`, { role: 'DEVELOPER' }],
      ['delete', `/workspaces/${ws.id}/members/${owner.id}`],
      ['post', `/workspaces/${ws.id}/invitations`, { role: 'ADMIN' }],
      ['get', `/workspaces/${ws.id}/invitations`],
      ['get', `/workspaces/${ws.id}/activity`],
    ];

    for (const [method, path, payload] of routes) {
      const real = await call(method, path, outsider).send(payload);
      const ghost = await call(method, path.replace(ws.id, ghostId), outsider).send(payload);
      expect([method, path, real.status]).toEqual([method, path, 404]);
      expect(real.body).toEqual(ghost.body); // indistinguishable: no existence leak
    }

    // Nothing changed.
    const after = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
    expect(after.name).toBe('Acme');
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id } })).toBe(1);
  });

  it('being admin of workspace A grants nothing in workspace B', async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    await createWorkspace(alice, 'Alpha');
    const wsB = await createWorkspace(bob, 'Bravo');

    const res = await call('patch', `/workspaces/${wsB.id}`, alice).send({ name: 'Taken over' });
    expect(res.status).toBe(404);
  });

  it('malformed workspace ids are a 404, not an error', async () => {
    const user = await makeUser();
    expect((await call('get', '/workspaces/not-a-uuid', user)).status).toBe(404);
  });

  it('an admin cannot revoke an invitation that belongs to another workspace', async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    const wsA = await createWorkspace(alice, 'Alpha');
    const wsB = await createWorkspace(bob, 'Bravo');
    const inv = await call('post', `/workspaces/${wsB.id}/invitations`, bob).send({
      role: 'DEVELOPER',
    });
    const id = inv.body.data.invitation.id;

    // Alice uses HER workspace in the path with Bob's invitation id.
    const res = await call('delete', `/workspaces/${wsA.id}/invitations/${id}`, alice);
    expect(res.status).toBe(404);
    expect(
      (await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id } })).revokedAt,
    ).toBeNull();
  });

  it('a member list never includes people from other workspaces or password hashes', async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    const wsA = await createWorkspace(alice, 'Alpha');
    await createWorkspace(bob, 'Bravo');

    const res = await call('get', `/workspaces/${wsA.id}/members`, alice);
    expect(res.body.data.members).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });
});

describe('role enforcement', () => {
  async function team() {
    const admin = await makeUser('Admin');
    const manager = await makeUser('Manager');
    const dev = await makeUser('Dev');
    const ws = await createWorkspace(admin);
    await addMember(ws.id, manager, 'MANAGER');
    await addMember(ws.id, dev, 'DEVELOPER');
    return { admin, manager, dev, ws };
  }

  it('developer can read but not manage', async () => {
    const { dev, ws } = await team();
    expect((await call('get', `/workspaces/${ws.id}`, dev)).status).toBe(200);
    expect((await call('get', `/workspaces/${ws.id}/members`, dev)).status).toBe(200);
    expect((await call('patch', `/workspaces/${ws.id}`, dev).send({ name: 'Nope' })).status).toBe(
      403,
    );
    expect((await call('get', `/workspaces/${ws.id}/invitations`, dev)).status).toBe(403);
    expect((await call('get', `/workspaces/${ws.id}/activity`, dev)).status).toBe(403);
    expect(
      (await call('post', `/workspaces/${ws.id}/invitations`, dev).send({ role: 'DEVELOPER' }))
        .status,
    ).toBe(403);
  });

  it('manager can invite but cannot rename or change roles', async () => {
    const { manager, dev, ws } = await team();
    expect(
      (await call('post', `/workspaces/${ws.id}/invitations`, manager).send({ role: 'DEVELOPER' }))
        .status,
    ).toBe(201);
    expect((await call('get', `/workspaces/${ws.id}/activity`, manager)).status).toBe(200);
    expect(
      (await call('patch', `/workspaces/${ws.id}`, manager).send({ name: 'Nope' })).status,
    ).toBe(403);
    expect(
      (
        await call('patch', `/workspaces/${ws.id}/members/${dev.id}`, manager).send({
          role: 'ADMIN',
        })
      ).status,
    ).toBe(403);
  });

  it('a manager cannot mint an admin invitation (no escalation)', async () => {
    const { manager, ws } = await team();
    const res = await call('post', `/workspaces/${ws.id}/invitations`, manager).send({
      role: 'ADMIN',
    });
    expect(res.status).toBe(403);
    expect(await prisma.workspaceInvitation.count()).toBe(0);
  });

  it('admin can rename', async () => {
    const { admin, ws } = await team();
    const res = await call('patch', `/workspaces/${ws.id}`, admin).send({ name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body.data.workspace.name).toBe('Renamed');
  });

  it('role changes apply immediately to an already-issued token', async () => {
    const { admin, manager, ws } = await team();
    expect((await call('get', `/workspaces/${ws.id}/invitations`, manager)).status).toBe(200);

    await call('patch', `/workspaces/${ws.id}/members/${manager.id}`, admin).send({
      role: 'DEVELOPER',
    });
    expect((await call('get', `/workspaces/${ws.id}/invitations`, manager)).status).toBe(403);

    await call('delete', `/workspaces/${ws.id}/members/${manager.id}`, admin);
    expect((await call('get', `/workspaces/${ws.id}`, manager)).status).toBe(404);
  });

  it('ignores a role claimed by the client', async () => {
    const { dev, ws } = await team();
    const res = await call('patch', `/workspaces/${ws.id}`, dev)
      .set('X-Role', 'ADMIN')
      .send({ name: 'Nope', role: 'ADMIN' });
    expect(res.status).toBe(403);
  });
});

describe('members', () => {
  it('admin changes a role and it is audited', async () => {
    const admin = await makeUser();
    const dev = await makeUser();
    const ws = await createWorkspace(admin);
    await addMember(ws.id, dev, 'DEVELOPER');

    const res = await call('patch', `/workspaces/${ws.id}/members/${dev.id}`, admin).send({
      role: 'MANAGER',
    });
    expect(res.status).toBe(200);

    const members = await call('get', `/workspaces/${ws.id}/members`, admin);
    expect(
      members.body.data.members.find((m: { userId: string }) => m.userId === dev.id).role,
    ).toBe('MANAGER');

    const log = await prisma.activityLog.findFirstOrThrow({
      where: { action: 'MEMBER_ROLE_CHANGED' },
    });
    expect(log).toMatchObject({ actorId: admin.id, entityId: dev.id });
    expect(log.meta).toEqual({ from: 'DEVELOPER', to: 'MANAGER' });
  });

  it('rejects an unknown role value and a non-member target', async () => {
    const admin = await makeUser();
    const stranger = await makeUser();
    const ws = await createWorkspace(admin);
    expect(
      (
        await call('patch', `/workspaces/${ws.id}/members/${admin.id}`, admin).send({
          role: 'OWNER',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('patch', `/workspaces/${ws.id}/members/${stranger.id}`, admin).send({
          role: 'MANAGER',
        })
      ).status,
    ).toBe(404);
  });

  it('refuses to demote or remove the last admin', async () => {
    const admin = await makeUser();
    const ws = await createWorkspace(admin);

    const demote = await call('patch', `/workspaces/${ws.id}/members/${admin.id}`, admin).send({
      role: 'DEVELOPER',
    });
    expect([demote.status, demote.body.error.code]).toEqual([409, 'LAST_ADMIN']);

    const leave = await call('delete', `/workspaces/${ws.id}/members/${admin.id}`, admin);
    expect([leave.status, leave.body.error.code]).toEqual([409, 'LAST_ADMIN']);
    expect(
      await prisma.workspaceMember.count({ where: { workspaceId: ws.id, role: 'ADMIN' } }),
    ).toBe(1);
  });

  it('an admin may demote themselves when another admin exists', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const ws = await createWorkspace(a);
    await addMember(ws.id, b, 'ADMIN');
    const res = await call('patch', `/workspaces/${ws.id}/members/${a.id}`, a).send({
      role: 'DEVELOPER',
    });
    expect(res.status).toBe(200);
  });

  it('two admins demoting each other at the same moment cannot leave zero admins', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const ws = await createWorkspace(a);
    await addMember(ws.id, b, 'ADMIN');

    const [r1, r2] = await Promise.all([
      call('patch', `/workspaces/${ws.id}/members/${b.id}`, a).send({ role: 'DEVELOPER' }),
      call('patch', `/workspaces/${ws.id}/members/${a.id}`, b).send({ role: 'DEVELOPER' }),
    ]);

    // The loser is refused either by the last-admin rule (409) or, if the winner already
    // committed, by the role check (403). Both are safe; what matters is one admin survives.
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    expect(
      await prisma.workspaceMember.count({ where: { workspaceId: ws.id, role: 'ADMIN' } }),
    ).toBe(1);
  });

  it('the row lock serialises concurrent demotions (repository level, no HTTP timing)', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const ws = await createWorkspace(a);
    await addMember(ws.id, b, 'ADMIN');
    const repo = new WorkspaceRepository(prisma);

    // Run many rounds so a missing lock would be caught reliably.
    for (let round = 0; round < 5; round++) {
      await prisma.workspaceMember.updateMany({
        where: { workspaceId: ws.id },
        data: { role: 'ADMIN' },
      });
      const results = await Promise.all([
        repo.changeMemberRole({
          workspaceId: ws.id,
          targetUserId: b.id,
          role: 'DEVELOPER',
          actorId: a.id,
        }),
        repo.changeMemberRole({
          workspaceId: ws.id,
          targetUserId: a.id,
          role: 'DEVELOPER',
          actorId: b.id,
        }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(['LAST_ADMIN', 'OK']);
      expect(
        await prisma.workspaceMember.count({ where: { workspaceId: ws.id, role: 'ADMIN' } }),
      ).toBe(1);
    }
  });

  it('a developer can leave but cannot remove someone else', async () => {
    const admin = await makeUser();
    const dev1 = await makeUser();
    const dev2 = await makeUser();
    const ws = await createWorkspace(admin);
    await addMember(ws.id, dev1, 'DEVELOPER');
    await addMember(ws.id, dev2, 'DEVELOPER');

    expect((await call('delete', `/workspaces/${ws.id}/members/${dev2.id}`, dev1)).status).toBe(
      403,
    );
    expect((await call('delete', `/workspaces/${ws.id}/members/${dev1.id}`, dev1)).status).toBe(
      200,
    );
    expect((await call('get', `/workspaces/${ws.id}`, dev1)).status).toBe(404);
    expect(
      (await prisma.activityLog.findFirstOrThrow({ where: { action: 'MEMBER_LEFT' } })).actorId,
    ).toBe(dev1.id);
  });

  it('removing a member also removes their project memberships (composite FK cascade)', async () => {
    const admin = await makeUser();
    const dev = await makeUser();
    const ws = await createWorkspace(admin);
    await addMember(ws.id, dev, 'DEVELOPER');
    const project = await prisma.project.create({
      data: { workspaceId: ws.id, name: 'P', key: 'PRJ' },
    });
    await prisma.projectMember.create({
      data: { projectId: project.id, workspaceId: ws.id, userId: dev.id },
    });

    await call('delete', `/workspaces/${ws.id}/members/${dev.id}`, admin);
    expect(await prisma.projectMember.count({ where: { userId: dev.id } })).toBe(0);
  });
});

describe('invitations', () => {
  const hash = (t: string) => createHash('sha256').update(t).digest('hex');

  async function invite(admin: TestUser, wsId: string, payload: object = { role: 'DEVELOPER' }) {
    const res = await call('post', `/workspaces/${wsId}/invitations`, admin).send(payload);
    return { res, token: res.body.data?.invitation?.token as string };
  }

  it('creates an invite, returns the token once and stores only its hash', async () => {
    const admin = await makeUser();
    const ws = await createWorkspace(admin);
    const { res, token } = await invite(admin, ws.id);

    expect(res.status).toBe(201);
    expect(token.length).toBeGreaterThanOrEqual(40);
    const row = await prisma.workspaceInvitation.findFirstOrThrow();
    expect(row.tokenHash).toBe(hash(token));
    expect(JSON.stringify(row)).not.toContain(token);

    const list = await call('get', `/workspaces/${ws.id}/invitations`, admin);
    expect(list.body.data.invitations).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(JSON.stringify(list.body)).not.toContain(hash(token));
  });

  it('expires after 7 days', async () => {
    const admin = await makeUser();
    const ws = await createWorkspace(admin);
    const { res } = await invite(admin, ws.id);
    const days = (new Date(res.body.data.invitation.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
  });

  it('lets a signed-in user join with the assigned role', async () => {
    const admin = await makeUser();
    const joiner = await makeUser();
    const ws = await createWorkspace(admin);
    const { token } = await invite(admin, ws.id, { role: 'MANAGER' });

    const res = await call('post', '/invitations/accept', joiner).send({ token });
    expect(res.status).toBe(200);
    expect(res.body.data.workspace).toMatchObject({ id: ws.id, role: 'MANAGER' });
    expect((await call('get', `/workspaces/${ws.id}`, joiner)).status).toBe(200);
    expect(await prisma.activityLog.count({ where: { action: 'INVITATION_ACCEPTED' } })).toBe(1);
  });

  it('is single use', async () => {
    const admin = await makeUser();
    const first = await makeUser();
    const second = await makeUser();
    const ws = await createWorkspace(admin);
    const { token } = await invite(admin, ws.id);

    expect((await call('post', '/invitations/accept', first).send({ token })).status).toBe(200);
    const again = await call('post', '/invitations/accept', second).send({ token });
    expect([again.status, again.body.error.code]).toEqual([400, 'INVALID_INVITATION']);
    expect((await call('get', `/workspaces/${ws.id}`, second)).status).toBe(404);
  });

  it('only one of two simultaneous accepts wins', async () => {
    const admin = await makeUser();
    const u1 = await makeUser();
    const u2 = await makeUser();
    const ws = await createWorkspace(admin);
    const { token } = await invite(admin, ws.id);

    const results = await Promise.all([
      call('post', '/invitations/accept', u1).send({ token }),
      call('post', '/invitations/accept', u2).send({ token }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id } })).toBe(2);
  });

  it('rejects expired, revoked, unknown and malformed tokens with one generic error', async () => {
    const admin = await makeUser();
    const joiner = await makeUser();
    const ws = await createWorkspace(admin);

    const expired = await invite(admin, ws.id);
    await prisma.workspaceInvitation.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const revoked = await invite(admin, ws.id);
    const revokedId = (
      await prisma.workspaceInvitation.findFirstOrThrow({
        where: { tokenHash: hash(revoked.token) },
      })
    ).id;
    expect(
      (await call('delete', `/workspaces/${ws.id}/invitations/${revokedId}`, admin)).status,
    ).toBe(200);

    const bodies = [];
    for (const token of [expired.token, revoked.token, 'x'.repeat(43)]) {
      const res = await call('post', '/invitations/accept', joiner).send({ token });
      expect([res.status, res.body.error.code]).toEqual([400, 'INVALID_INVITATION']);
      bodies.push(res.body);
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);

    const tooShort = await call('post', '/invitations/accept', joiner).send({ token: 'abc' });
    expect(tooShort.status).toBe(400);
    expect(await prisma.workspaceMember.count({ where: { userId: joiner.id } })).toBe(0);
  });

  it('an email-bound invite works only for that email', async () => {
    const admin = await makeUser();
    const wrong = await makeUser();
    const right = await makeUser();
    const ws = await createWorkspace(admin);
    const { token } = await invite(admin, ws.id, {
      role: 'DEVELOPER',
      email: right.email.toUpperCase(), // normalised to lowercase by validation
    });

    expect((await call('post', '/invitations/accept', wrong).send({ token })).status).toBe(400);
    // The failed attempt by the wrong account must not burn the link.
    expect((await call('post', '/invitations/accept', right).send({ token })).status).toBe(200);
  });

  it('an existing member gets ALREADY_MEMBER and the link is not consumed', async () => {
    const admin = await makeUser();
    const ws = await createWorkspace(admin);
    const { token } = await invite(admin, ws.id);

    const res = await call('post', '/invitations/accept', admin).send({ token });
    expect([res.status, res.body.error.code]).toEqual([409, 'ALREADY_MEMBER']);
    expect((await prisma.workspaceInvitation.findFirstOrThrow()).acceptedAt).toBeNull();

    const joiner = await makeUser();
    expect((await call('post', '/invitations/accept', joiner).send({ token })).status).toBe(200);
  });

  it('requires authentication to accept', async () => {
    expect((await call('post', '/invitations/accept').send({ token: 'x'.repeat(43) })).status).toBe(
      401,
    );
  });
});

describe('activity log', () => {
  it('records who did what, newest first, and never leaks other workspaces', async () => {
    const admin = await makeUser('Ada');
    const other = await makeUser();
    const ws = await createWorkspace(admin);
    await createWorkspace(other, 'Other');
    await call('patch', `/workspaces/${ws.id}`, admin).send({ name: 'Renamed' });

    const res = await call('get', `/workspaces/${ws.id}/activity`, admin);
    const actions = res.body.data.activity.map((a: { action: string }) => a.action);
    expect(actions).toEqual(['WORKSPACE_RENAMED', 'WORKSPACE_CREATED']);
    expect(res.body.data.activity[0]).toMatchObject({
      actor: { id: admin.id },
      meta: { from: 'Acme', to: 'Renamed' },
    });
  });
});
