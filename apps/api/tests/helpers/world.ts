import request from 'supertest';
import type { WorkspaceRole } from '../../src/generated/prisma/enums';
import { signAccessToken } from '../../src/modules/auth/token.service';
import { buildTestApp } from './app';

export const ctx = buildTestApp();
export const { app, prisma, env } = ctx;

let counter = 0;

/** Users are created directly (no password hashing); auth itself is tested elsewhere. */
export async function makeUser(label = 'U') {
  const user = await prisma.user.create({
    data: {
      email: `w${Date.now()}${++counter}@test.dev`,
      name: `${label}${counter}`,
      passwordHash: 'x',
    },
  });
  return { id: user.id, name: user.name, email: user.email, token: signAccessToken(user.id, env) };
}
export type TestUser = Awaited<ReturnType<typeof makeUser>>;

type Method = 'get' | 'post' | 'patch' | 'delete';
export const call = (method: Method, path: string, user?: TestUser) => {
  const req = request(app)[method](`/api/v1${path}`);
  return user ? req.set('Authorization', `Bearer ${user.token}`) : req;
};

/** A workspace with the given members (first one is the creator). Built directly in the DB. */
export async function makeWorkspace(members: { user: TestUser; role: WorkspaceRole }[]) {
  const slug = `ws-${Date.now()}-${++counter}`;
  const workspace = await prisma.workspace.create({
    data: {
      name: slug,
      slug,
      createdById: members[0]!.user.id,
      members: { create: members.map((m) => ({ userId: m.user.id, role: m.role })) },
    },
  });
  return workspace;
}

/** Creates a project through the API as `manager` (the creator also becomes a project member). */
export async function makeProject(workspaceId: string, manager: TestUser, key = 'DEV') {
  const res = await call('post', `/workspaces/${workspaceId}/projects`, manager).send({
    key,
    name: `Project ${key}`,
  });
  return res.body.data.project as { id: string; key: string };
}

export const addProjectMember = (projectId: string, workspaceId: string, user: TestUser) =>
  prisma.projectMember.create({ data: { projectId, workspaceId, userId: user.id } });

/** The standard cast: admin + manager + two developers, one project, devs both on the project. */
export async function makeTeam(key = 'DEV') {
  const admin = await makeUser('Admin');
  const manager = await makeUser('Manager');
  const dev = await makeUser('Dev');
  const dev2 = await makeUser('Dev');
  const outsider = await makeUser('Outsider');
  const ws = await makeWorkspace([
    { user: admin, role: 'ADMIN' },
    { user: manager, role: 'MANAGER' },
    { user: dev, role: 'DEVELOPER' },
    { user: dev2, role: 'DEVELOPER' },
  ]);
  const project = await makeProject(ws.id, manager, key);
  await addProjectMember(project.id, ws.id, dev);
  await addProjectMember(project.id, ws.id, dev2);
  const base = `/workspaces/${ws.id}/projects/${project.id}`;
  return { admin, manager, dev, dev2, outsider, ws, project, base };
}

export async function makeTask(base: string, user: TestUser, body: Record<string, unknown> = {}) {
  const res = await call('post', `${base}/tasks`, user).send({ title: 'A task', ...body });
  return {
    res,
    task: res.body.data?.task as { id: string; key: string; number: number; position: number },
  };
}
