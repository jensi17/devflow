import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/common/error-handler';
import { ok } from '../src/common/response';
import type { WorkspaceRole } from '../src/generated/prisma/enums';
import { authenticate } from '../src/modules/auth/auth.middleware';
import { signAccessToken } from '../src/modules/auth/token.service';
import { hasAtLeastRole } from '../src/modules/rbac/roles';
import { requireWorkspaceRole } from '../src/modules/rbac/workspace-role.middleware';
import { buildTestApp } from './helpers/app';
import { resetDatabase } from './helpers/db';

const { prisma, env } = buildTestApp();

// A throwaway app that mounts the real middleware on routes shaped like the future workspace API.
const app = express();
app.get(
  '/workspaces/:workspaceId/anything',
  authenticate(env),
  requireWorkspaceRole(prisma, 'DEVELOPER'),
  (req, res) => res.json(ok({ role: req.membership?.role })),
);
app.get(
  '/workspaces/:workspaceId/manage',
  authenticate(env),
  requireWorkspaceRole(prisma, 'MANAGER'),
  (_req, res) => res.json(ok(null)),
);
app.get(
  '/workspaces/:workspaceId/admin',
  authenticate(env),
  requireWorkspaceRole(prisma, 'ADMIN'),
  (_req, res) => res.json(ok(null)),
);
app.use(errorHandler);

let counter = 0;
async function makeUser() {
  const user = await prisma.user.create({
    data: { email: `rbac${Date.now()}${++counter}@test.dev`, name: 'U', passwordHash: 'x' },
  });
  return { id: user.id, token: signAccessToken(user.id, env) };
}

async function makeWorkspace(members: { userId: string; role: WorkspaceRole }[]) {
  const slug = `ws-${Date.now()}-${++counter}`;
  return prisma.workspace.create({
    data: {
      name: slug,
      slug,
      createdById: members[0]!.userId,
      members: { create: members },
    },
  });
}

const get = (path: string, token?: string) => {
  const req = request(app).get(path);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('role hierarchy', () => {
  it.each<[WorkspaceRole, WorkspaceRole, boolean]>([
    ['ADMIN', 'ADMIN', true],
    ['ADMIN', 'MANAGER', true],
    ['ADMIN', 'DEVELOPER', true],
    ['MANAGER', 'ADMIN', false],
    ['MANAGER', 'MANAGER', true],
    ['MANAGER', 'DEVELOPER', true],
    ['DEVELOPER', 'ADMIN', false],
    ['DEVELOPER', 'MANAGER', false],
    ['DEVELOPER', 'DEVELOPER', true],
  ])('%s vs required %s -> %s', (actual, required, expected) => {
    expect(hasAtLeastRole(actual, required)).toBe(expected);
  });
});

describe('requireWorkspaceRole', () => {
  it('rejects a request with no token before touching the database', async () => {
    const admin = await makeUser();
    const ws = await makeWorkspace([{ userId: admin.id, role: 'ADMIN' }]);
    const res = await get(`/workspaces/${ws.id}/anything`);
    expect(res.status).toBe(401);
  });

  it('lets each role reach routes at or below its level', async () => {
    const [admin, manager, dev] = [await makeUser(), await makeUser(), await makeUser()];
    const ws = await makeWorkspace([
      { userId: admin.id, role: 'ADMIN' },
      { userId: manager.id, role: 'MANAGER' },
      { userId: dev.id, role: 'DEVELOPER' },
    ]);
    const status = async (u: { token: string }, path: string) =>
      (await get(`/workspaces/${ws.id}/${path}`, u.token)).status;

    expect([
      await status(admin, 'anything'),
      await status(admin, 'manage'),
      await status(admin, 'admin'),
    ]).toEqual([200, 200, 200]);
    expect([
      await status(manager, 'anything'),
      await status(manager, 'manage'),
      await status(manager, 'admin'),
    ]).toEqual([200, 200, 403]);
    expect([
      await status(dev, 'anything'),
      await status(dev, 'manage'),
      await status(dev, 'admin'),
    ]).toEqual([200, 403, 403]);
  });

  it('returns 403 FORBIDDEN (not 404) to a member whose role is too low', async () => {
    const [admin, dev] = [await makeUser(), await makeUser()];
    const ws = await makeWorkspace([
      { userId: admin.id, role: 'ADMIN' },
      { userId: dev.id, role: 'DEVELOPER' },
    ]);
    const res = await get(`/workspaces/${ws.id}/admin`, dev.token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('hides workspaces from non-members: same 404 as a workspace that does not exist', async () => {
    const [owner, outsider] = [await makeUser(), await makeUser()];
    const ws = await makeWorkspace([{ userId: owner.id, role: 'ADMIN' }]);

    const real = await get(`/workspaces/${ws.id}/anything`, outsider.token);
    const missing = await get(
      `/workspaces/00000000-0000-4000-8000-000000000000/anything`,
      outsider.token,
    );
    expect(real.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(real.body).toEqual(missing.body); // no way to tell them apart
  });

  it('treats a malformed workspace id as not found', async () => {
    const user = await makeUser();
    const res = await get('/workspaces/not-a-uuid/anything', user.token);
    expect(res.status).toBe(404);
  });

  it('gives no privileges across workspaces: ADMIN in A is only DEVELOPER in B', async () => {
    const [user, other] = [await makeUser(), await makeUser()];
    const wsA = await makeWorkspace([{ userId: user.id, role: 'ADMIN' }]);
    const wsB = await makeWorkspace([
      { userId: other.id, role: 'ADMIN' },
      { userId: user.id, role: 'DEVELOPER' },
    ]);
    expect((await get(`/workspaces/${wsA.id}/admin`, user.token)).status).toBe(200);
    expect((await get(`/workspaces/${wsB.id}/admin`, user.token)).status).toBe(403);
  });

  it('takes the role from the database and ignores anything the client claims', async () => {
    const [admin, dev] = [await makeUser(), await makeUser()];
    const ws = await makeWorkspace([
      { userId: admin.id, role: 'ADMIN' },
      { userId: dev.id, role: 'DEVELOPER' },
    ]);
    const res = await request(app)
      .get(`/workspaces/${ws.id}/admin?role=ADMIN&workspaceId=${ws.id}`)
      .set('Authorization', `Bearer ${dev.token}`)
      .set('X-Role', 'ADMIN')
      .set('X-User-Id', admin.id);
    expect(res.status).toBe(403);
  });

  it('applies a role change immediately, even with an existing token', async () => {
    const [admin, dev] = [await makeUser(), await makeUser()];
    const ws = await makeWorkspace([
      { userId: admin.id, role: 'ADMIN' },
      { userId: dev.id, role: 'ADMIN' },
    ]);
    expect((await get(`/workspaces/${ws.id}/admin`, dev.token)).status).toBe(200);
    await prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: dev.id } },
      data: { role: 'DEVELOPER' },
    });
    expect((await get(`/workspaces/${ws.id}/admin`, dev.token)).status).toBe(403);
  });

  it('removes access as soon as the membership is removed', async () => {
    const [admin, dev] = [await makeUser(), await makeUser()];
    const ws = await makeWorkspace([
      { userId: admin.id, role: 'ADMIN' },
      { userId: dev.id, role: 'DEVELOPER' },
    ]);
    expect((await get(`/workspaces/${ws.id}/anything`, dev.token)).status).toBe(200);
    await prisma.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: dev.id } },
    });
    expect((await get(`/workspaces/${ws.id}/anything`, dev.token)).status).toBe(404);
  });
});
